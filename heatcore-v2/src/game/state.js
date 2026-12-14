/**
 * 项目状态与操作。项目 = 一次存档：站点设置（箱变容量）、地图上放了哪些设备、连了哪些楼、串联顺序、是否环网、预算与单价。
 * A–E 五个站点固定（catalog.js 的 siteDefs），不能移动、不能删除；玩家还可以自己建站（F、G…），可以拆。
 * 所有操作返回新对象（方便撤销）；不合规时返回 { ok: false, reason }。
 */
import { itemTypes, defaultParams, defaultPrices, gpuById, siteDefs, allSites, kvaOptions, radiusOptions, CUSTOM_SITE_IDS } from './catalog.js';
import { evaluate, siteOfPoint } from './engine.js';
import { dist } from './network.js';

const uid = () => Math.random().toString(36).slice(2, 10);
const clone = (x) => JSON.parse(JSON.stringify(x));

/** 设备占地的近似半径（米，用来判断压楼、压水、和别的设备重叠）。 */
export const itemRadius = { pod: 10, pv: 12, bess: 5, tank: 6, heatpump: 7, cooler: 6, greenhouse: 10, btes: 35 };
const STATION_ROLES = new Set(['source', 'power', 'station']);

export function newProject({ name = '我的校园方案', budget = 3000 } = {}) {
  const now = Date.now();
  return {
    v: 3, id: uid(), name, budget, createdAt: now, updatedAt: now,
    sites: Object.fromEntries(siteDefs.filter(s => s.kind === 'new').map(s => [s.id, { kva: kvaOptions[0], radius: radiusOptions[0].r }])),
    customSites: [], items: [], sinks: [], order: [], links: {}, ring: false, prices: {},
  };
}

const fail = (reason) => ({ ok: false, reason });

/**
 * 位置是否可放：
 * - 算力舱、干冷器、蓄热罐、热泵、光伏、储能要放进 A/B/C 站点的虚线圈里；
 * - 不压楼、不压水、不出校界，不压站点自带的箱变和换热站，不和别的设备重叠。
 * 返回 { ok, reason, site }。
 */
export function placeCheck(project, type, x, y, { site, ignoreId = null } = {}) {
  const r = itemRadius[type] || 8;
  const role = itemTypes[type]?.role;
  const sites = allSites(project);
  const sid = siteOfPoint(project, x, y, sites);
  if (STATION_ROLES.has(role) && !sid) return { ok: false, reason: '要放进站点的虚线圈里（也可以先用「新建站点」自己建一座）' };
  if (site) { const c = site.check(x, y, r * 0.8); if (!c.ok) return c; }
  for (const s of sites) for (const [fx, fy, fr] of s.fixed || []) {
    if (dist([x, y], [fx, fy]) < r + fr) return { ok: false, reason: `压到${s.short}自带的箱变 / 换热站` };
  }
  for (const it of project.items) {
    if (it.id === ignoreId) continue;
    const gap = dist([x, y], [it.x, it.y]) - (r + (itemRadius[it.type] || 8));
    if (gap < 0) return { ok: false, reason: `和${itemTypes[it.type].name}重叠` };
  }
  return { ok: true, site: sid };
}

/** 新建站点的位置：校界内、不压楼不压水，离别的站点中心至少 60 m。 */
export function siteCheck(project, x, y, { site } = {}) {
  if (site) { const c = site.check(x, y, 14); if (!c.ok) return c; }
  for (const s of allSites(project)) if (Math.hypot(x - s.center[0], y - s.center[1]) < 60) return { ok: false, reason: `离${s.short}太近` };
  for (const it of project.items) if (Math.hypot(x - it.x, y - it.y) < 16 + (itemRadius[it.type] || 8)) return { ok: false, reason: `和${itemTypes[it.type].name}重叠` };
  return { ok: true };
}

/**
 * 统一入口：apply(project, action, { net, site })。
 * action.type：addItem {itemType,x,y} · moveItem {id,x,y} · removeItem {id} · rotateItem {id} · setParam {id,key,value}
 *   · addSite {x,y} · removeSite {site} · setSiteRadius {site, r} · setSiteKva {site, kva} · toggleSink {id, via?}（via = 指定站点）· moveSink {id, to} · autoOrder · setRing {on}
 *   · rename {name} · setPrice {key,value} · setBudget {value}
 */
export function apply(project, action, { net, site } = {}) {
  const p = clone(project);
  p.sites = p.sites || newProject().sites;
  p.customSites = p.customSites || [];
  const item = action.id ? p.items.find(i => i.id === action.id) : null;
  switch (action.type) {
    case 'addItem': {
      if (!itemTypes[action.itemType]) return fail('没有这种设备。');
      const c = placeCheck(p, action.itemType, action.x, action.y, { site });
      if (!c.ok) return fail(`这里放不下：${c.reason}。`);
      const it = { id: uid(), type: action.itemType, x: action.x, y: action.y, rot: action.rot || 0, params: defaultParams(action.itemType) };
      if (it.type === 'greenhouse') p.order = [...evaluate(p, net).order, `i:${it.id}`];   // 新热用户接在串联链末尾
      p.items.push(it);
      action.created = it.id;
      break;
    }
    case 'moveItem': {
      if (!item) return fail('找不到这个设备。');
      const c = placeCheck(p, item.type, action.x, action.y, { site, ignoreId: item.id });
      if (!c.ok) return fail(`这里放不下：${c.reason}。`);
      item.x = action.x; item.y = action.y;
      break;
    }
    case 'removeItem':
      if (!item) return fail('找不到这个设备。');
      p.items = p.items.filter(i => i.id !== item.id);
      p.order = p.order.filter(id => id !== `i:${item.id}`);
      break;
    case 'rotateItem':
      if (!item) return fail('找不到这个设备。');
      item.rot = ((item.rot || 0) + Math.PI / 2) % (Math.PI * 2);
      break;
    case 'setParam': {
      if (!item) return fail('找不到这个设备。');
      const def = itemTypes[item.type].params[action.key];
      if (!def) return fail('没有这个参数。');
      const v = typeof def.default === 'number' ? Number(action.value) : action.value;
      if (action.key === 'gpu' ? !gpuById(v) : !def.options.includes(v)) return fail('没有这个选项。');
      item.params[action.key] = v;
      break;
    }
    case 'addSite': {
      const c = siteCheck(p, action.x, action.y, { site });
      if (!c.ok) return fail(`这里建不了站：${c.reason}。`);
      p.customSites = p.customSites || [];
      const id = CUSTOM_SITE_IDS.find(x => !p.customSites.some(s => s.id === x));
      if (!id) return fail('自建站已经够多了。');
      p.customSites.push({ id, x: action.x, y: action.y, kva: kvaOptions[0], radius: radiusOptions[0].r });
      action.created = id;
      break;
    }
    case 'removeSite': {
      const cs = (p.customSites || []).find(s => s.id === action.site);
      if (!cs) return fail('A–E 是固定站点，不能拆。');
      p.customSites = p.customSites.filter(s => s.id !== cs.id);
      // 站里的设备一起拆掉（落在别的站圈里的保留）
      p.items = p.items.filter(it => !STATION_ROLES.has(itemTypes[it.type]?.role) || siteOfPoint(p, it.x, it.y));
      for (const [k, v] of Object.entries(p.links || {})) if (v === cs.id) delete p.links[k];
      break;
    }
    case 'setSiteRadius':
    case 'setSiteKva': {
      const s = allSites(p).find(x => x.id === action.site);
      if (!s || s.kind !== 'new') return fail('现有机房不用设置这个。');
      const patch = action.type === 'setSiteKva' ? { kva: Number(action.kva) } : { radius: Number(action.r) };
      if (patch.kva !== undefined && !kvaOptions.includes(patch.kva)) return fail('没有这个容量档位。');
      if (patch.radius !== undefined && !radiusOptions.some(o => o.r === patch.radius)) return fail('没有这个范围档位。');
      if (s.custom) Object.assign(p.customSites.find(c => c.id === s.id), patch);
      else p.sites[s.id] = { ...(p.sites[s.id] || {}), ...patch };
      if (patch.radius !== undefined) {   // 缩小范围后落到圈外的设备一起拆掉
        const before = p.items.length;
        p.items = p.items.filter(it => !STATION_ROLES.has(itemTypes[it.type]?.role) || siteOfPoint(p, it.x, it.y));
        action.removed = before - p.items.length;
      }
      break;
    }
    case 'toggleSink': {
      const user = net.userById.get(action.id);
      if (!user) return fail('这栋楼不是热用户。');
      const sid = `b:${action.id}`;
      p.links = p.links || {};
      if (action.via && !allSites(p).some(x => x.id === action.via)) return fail('没有这个站点。');
      if (p.sinks.includes(action.id)) {
        if (action.via && p.links[sid] !== action.via) {   // 从另一座站重新连：改归属、接到链尾
          p.links[sid] = action.via;
          p.order = [...evaluate(p, net).order.filter(x => x !== sid), sid];
          break;
        }
        p.sinks = p.sinks.filter(x => x !== action.id); p.order = p.order.filter(x => x !== sid); delete p.links[sid];
        break;
      }
      p.order = [...evaluate(p, net).order, sid];   // 连接顺序 = 串联顺序：新连的楼接在链尾
      if (action.via) p.links[sid] = action.via;
      p.sinks.push(action.id);
      break;
    }
    case 'moveSink': {
      const r = evaluate(p, net);
      const order = [...r.order];
      const from = order.indexOf(action.id);
      if (from < 0) return fail('这个热用户不在串联里。');
      order.splice(from, 1);
      order.splice(Math.max(0, Math.min(order.length, action.to)), 0, action.id);
      p.order = order;
      break;
    }
    case 'setOrder':
      p.order = [...action.order];
      break;
    case 'autoOrder': {
      const r = evaluate(p, net);
      const key = { sports: 0, teaching: 1, canteen: 2, greenhouse: 3, dorm: 4 };
      p.order = [...r.sinks].sort((a, b) => (key[a.kind] ?? 5) - (key[b.kind] ?? 5) || a.pipeLen - b.pipeLen).map(s => s.id);
      break;
    }
    case 'setRing':
      p.ring = !!action.on;
      break;
    case 'rename':
      p.name = String(action.name || '').trim().slice(0, 40) || p.name;
      break;
    case 'setPrice':
      if (!(action.key in defaultPrices)) return fail('没有这个单价。');
      p.prices = { ...p.prices, [action.key]: Math.max(0, Number(action.value) || 0) };
      break;
    case 'setBudget':
      p.budget = Math.max(0, Math.round(Number(action.value) || 0));
      break;
    default:
      return fail(`未知操作 ${action.type}`);
  }
  p.updatedAt = Date.now();
  return { ok: true, project: p };
}

/** 示例方案：工博A 放一个算力舱、一台干冷器、一个蓄热罐，旁边一座温室，连附近 8 栋楼。 */
export function exampleProject(net) {
  let p = newProject({ name: '示例 · 工博A 生活区站' });
  const place = [['pod', 10, -24], ['cooler', 24, -44], ['tank', 18, 12], ['greenhouse', 8, 30]];
  for (const [type, x, y] of place) {
    const r = apply(p, { type: 'addItem', itemType: type, x, y }, { net });
    if (r.ok) p = r.project;
  }
  const near = net.users.filter(u => u.station === 'A' && ['dorm', 'canteen', 'teaching'].includes(u.kind)).sort((a, b) => a.roadDistance - b.roadDistance).slice(0, 8);
  for (const u of near) { const r = apply(p, { type: 'toggleSink', id: u.id, via: 'A' }, { net }); if (r.ok) p = r.project; }
  return p;
}
