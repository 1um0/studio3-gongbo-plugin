/**
 * 工博热芯 · 校园能源沙盘：数据驱动的搭建玩法。
 * 左：组件库，拖到地图任意位置建造；中：嘉定校区 3D；右：串联链（拖动排序，看水温一级级降下来）+ 全部数据。
 * 计算在 engine.js / state.js（有单元测试），这里只管显示和交互。
 */
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/600.css';
import { buildNetwork, buildSite } from './network.js';
import { evaluate, itemLabel } from './engine.js';
import { newProject, apply, placeCheck, exampleProject } from './state.js';
import { siteOfPoint } from './engine.js';
import { store } from './store.js';
import { createMap } from './map3d.js';
import { categories, itemTypes, defaultPrices, itemPrice, gpuCatalog, gpuById, podItKW, sinkRules, gameAssumptions as G, kvaOptions, radiusOptions, allSites } from './catalog.js';
import { siteCheck } from './state.js';
import { startTutorial, tutorialSeen } from './tutorial.js';
const siteLookup = (id) => allSites(S.project).find(s => s.id === id);
const typeName = (t) => (t === 'site' ? '新建站点' : itemTypes[t].name);

// ---------------- 小工具 ----------------
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const n0 = (x) => (Number.isFinite(x) ? Math.round(x).toLocaleString('zh-CN') : '—');
const n1 = (x) => (Number.isFinite(x) ? (Math.round(x * 10) / 10).toLocaleString('zh-CN', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : '—');
const cat = Object.fromEntries(categories.map(c => [c.id, c]));
const KIND = {
  dorm: { label: '宿舍', use: '热水预热' }, canteen: { label: '食堂', use: '热水 + 地暖' }, sports: { label: '体育中心', use: '淋浴 + 泳池' },
  teaching: { label: '教学楼', use: '低温采暖' }, greenhouse: { label: '温室', use: '温室保温' },
};
// 水温颜色：45℃ 热橙 → 30℃ 桃色 → 20℃ 灰蓝 → 10℃ 天蓝（不经过绿色）
const TEMP_STOPS = [[10, [95, 185, 230]], [20, [169, 195, 211]], [30, [255, 173, 128]], [40, [255, 122, 61]], [45, [255, 106, 43]]];
const tempColor = (t) => {
  const s = TEMP_STOPS;
  if (t <= s[0][0]) return `rgb(${s[0][1]})`;
  for (let i = 1; i < s.length; i++) if (t <= s[i][0]) {
    const k = (t - s[i - 1][0]) / (s[i][0] - s[i - 1][0]);
    return `rgb(${s[i][1].map((v, j) => Math.round(s[i - 1][1][j] + (v - s[i - 1][1][j]) * k)).join(',')})`;
  }
  return `rgb(${s[s.length - 1][1]})`;
};
const ICON = {
  pod: '<rect x="3" y="7" width="18" height="10" rx="1.5"/><path d="M7 7v10M11 7v10M15 7v10"/>',
  transformer: '<rect x="5" y="6" width="14" height="13" rx="1.5"/><path d="M12 2v4M10 10l-2 4h4l-2 4"/>',
  pv: '<path d="M3 17l3-10h12l3 10z"/><path d="M4.5 12h15M9 7l-1.5 10M15 7l1.5 10"/>',
  bess: '<rect x="6" y="4" width="12" height="17" rx="1.5"/><path d="M10 2h4M9 9h6M9 13h6M9 17h6"/>',
  exchanger: '<rect x="4" y="5" width="16" height="14" rx="1.5"/><path d="M8 9h8M8 12h8M8 15h8"/>',
  tank: '<ellipse cx="12" cy="6" rx="6" ry="2.5"/><path d="M6 6v12c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5V6"/>',
  heatpump: '<rect x="3" y="6" width="18" height="12" rx="1.5"/><circle cx="9" cy="12" r="3"/><path d="M15 9v6M18 9v6"/>',
  cooler: '<rect x="3" y="8" width="18" height="8" rx="1.5"/><circle cx="8" cy="12" r="2.4"/><circle cx="16" cy="12" r="2.4"/>',
  greenhouse: '<path d="M3 20V11l9-6 9 6v9z"/><path d="M12 5v15M7.5 8v12M16.5 8v12"/>',
  btes: '<path d="M4 6h16"/><path d="M7 6v14M12 6v14M17 6v14"/><circle cx="7" cy="20" r="1"/><circle cx="12" cy="20" r="1"/><circle cx="17" cy="20" r="1"/>',
};
const icon = (t) => `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${ICON[t] || ''}</svg>`;
/** 设备的 3D 模型缩略图（地图载入后由 map3d 渲染）；还没渲染出来时用线条图标占位。 */
const thumb = (t, cls = 'th-sm') => (S.thumbs[t]
  ? `<span class="${cls}"><img src="${S.thumbs[t]}" alt="" draggable="false" /></span>`
  : `<span class="${cls} th-fallback">${icon(t)}</span>`);

// ---------------- 状态 ----------------
const S = {
  layout: null, net: null, site: null, map: null,
  project: null, result: null, selected: null, day: 0, netId: null, history: [],
  drag: null, placing: null, playing: false, thumbs: {},
  link: null,   // 连管模式：{ station, last:[x,y], count }
  siteSel: null, // 打开了哪个站点的面板
};
const prices = () => ({ ...defaultPrices, ...(S.project.prices || {}) });

function compute() { S.result = evaluate(S.project, S.net); }
function persist() { store.save(S.project); }

function dispatch(action, { history = true, quiet = false } = {}) {
  const r = apply(S.project, action, { net: S.net, site: S.site });
  if (!r.ok) { if (!quiet) toast(r.reason, true); return false; }
  if (history) { S.history.push(S.project); if (S.history.length > 80) S.history.shift(); }
  S.project = r.project;
  if (action.type === 'addItem') S.selected = action.created;
  if (action.type === 'addSite') { S.selected = null; S.siteSel = action.created; }
  if (action.type === 'removeSite') S.siteSel = null;
  if (action.removed) toast(`范围缩小后，圈外的 ${action.removed} 台设备已拆除。`);
  if (action.type === 'removeItem' && S.selected === action.id) S.selected = null;
  persist();
  update();
  return true;
}
function undo() {
  const prev = S.history.pop();
  if (!prev) { toast('没有可以撤销的操作'); return; }
  S.project = prev;
  if (S.selected && !prev.items.some(i => i.id === S.selected)) S.selected = null;
  persist(); update();
}

// ---------------- 顶栏 ----------------
function renderTop() {
  const p = S.project, used = S.result.metrics.capexWan;
  $('#project-name').innerHTML = `<input id="name-input" value="${esc(p.name)}" aria-label="项目名称" maxlength="40" />`;
  $('#budget').innerHTML = `<div class="meter-row"><span>预算 · 情景值</span><span><b>${n0(used)}</b> / ${n0(p.budget)} 万</span></div>
    <div class="meter ${used > p.budget ? 'over' : ''}" style="--c:var(--ink);--w:${Math.min(100, used / Math.max(1, p.budget) * 100)}%"><i></i></div>`;
  $('#undo').disabled = !S.history.length;
  $('#run').disabled = S.playing;
}

// ---------------- 左：组件库 ----------------
function itemSpec(type) {
  const t = itemTypes[type], P = prices();
  const probe = { type, params: Object.fromEntries(Object.entries(t.params).map(([k, v]) => [k, v.default])) };
  const price = `${n0(itemPrice(probe, P))} 万`;
  switch (type) {
    case 'pod': return `${n0(podItKW(probe.params.gpu, probe.params.cards))} kW · ${price}`;
    case 'transformer': return `${probe.params.kva} kVA · ${price}`;
    case 'pv': return `${probe.params.kwp} kWp · ${price}`;
    case 'bess': return `${probe.params.kwh} kWh · ${price}`;
    case 'tank': return `${probe.params.m3} m³ · ${price}`;
    case 'heatpump': return `${probe.params.kw} kW · ${price}`;
    case 'cooler': return `${probe.params.kw} kW · ${price}`;
    case 'greenhouse': return `${probe.params.m2} m² · ${price}`;
    case 'btes': return `${probe.params.holes} 孔 · ${price}`;
    default: return price;
  }
}

function renderLeft() {
  const P = prices();
  const siteCard = `<div class="pal-group"><div class="section-title"><span class="dot" style="--c:var(--heat)"></span>站点</div>
    <div class="pal-grid"><button type="button" class="pal ${S.placing === 'site' ? 'on' : ''}" style="--c:var(--heat)" data-type="site" title="在空地上自己建一座液冷站：自带箱变和换热站，有自己的虚线圈">
      ${thumb('site', 'pal-thumb')}<b>新建站点</b><small>箱变 + 换热站 · ${n0(kvaOptions[0] * P.transformerPerKva + P.exchanger)} 万</small></button></div></div>`;
  const groups = siteCard + categories.map(c => {
    const types = Object.keys(itemTypes).filter(t => itemTypes[t].cat === c.id);
    return `<div class="pal-group"><div class="section-title"><span class="dot" style="--c:${c.color}"></span>${c.name}</div>
      <div class="pal-grid">${types.map(t => `<button type="button" class="pal ${S.placing === t ? 'on' : ''}" style="--c:${c.color}" data-type="${t}" title="${esc(itemTypes[t].sub)}">
        ${thumb(t, 'pal-thumb')}<b>${itemTypes[t].name}</b><small>${itemSpec(t)}</small></button>`).join('')}</div></div>`;
  }).join('');
  const r = S.result;
  const placed = r.stations.filter(st => st.items.length).map(st => `<div class="placed-st"><div class="placed-head" data-focus-station="${st.id}"><i data-state="${st.overload ? 'bad' : st.itEffKW > 0 ? 'on' : 'build'}"></i><b>${esc(st.name)}</b><span>${st.itKW > 0 ? `${n0(st.itEffKW)} kW` : '未放算力'}</span></div>
      ${st.items.map(it => placedRow(it)).join('')}</div>`).join('');
  const loose = S.project.items.filter(it => !r.stations.some(st => st.items.some(x => x.id === it.id)));
  const looseHtml = loose.length ? `<div class="placed-st"><div class="placed-head"><i></i><b>站外</b><span>温室 / 跨季储热</span></div>${loose.map(placedRow).join('')}</div>` : '';
  const el = $('#build'), top = el.scrollTop;
  el.innerHTML = `<div class="panel-head"><h2>组件库 <span class="scenario">情景值</span></h2>
      <p class="note">算力舱、干冷器等拖进站点的虚线圈；想在别处建，先拖一个「新建站点」。点站名牌可以扩大虚线圈。温室和跨季储热可以放在空地上。</p></div>
    <div class="panel-body">${groups}
      <div class="section-title">地图上的设备 <small>${S.project.items.length} 台</small></div>
      ${placed + looseHtml || '<p class="note">还没有放设备。</p>'}
      <p class="fine">外观沿用首页模型；GPU 采购不计入预算。单价可在右侧「假设与单价」里改。</p></div>`;
  el.scrollTop = top;
}
const placedRow = (it) => `<button type="button" class="placed ${S.selected === it.id ? 'on' : ''}" style="--c:${cat[itemTypes[it.type].cat].color}" data-select-item="${it.id}">
  ${thumb(it.type)}<span>${esc(itemLabel(it))}</span><em>${n0(itemPrice(it, prices()))} 万</em></button>`;

// ---------------- 地图上的浮层：选中设备 / 新手引导 ----------------
function renderInspector() {
  const el = $('#inspector');
  const it = S.project.items.find(i => i.id === S.selected);
  if (!it && S.siteSel) { renderSiteInspector(el); return; }
  if (!it) {
    if (!S.project.items.length && !S.project.sinks.length && !S.hideGuide) {
      el.hidden = false;
      el.style.setProperty('--c', 'var(--heat)');
      el.innerHTML = `<div class="head"><span class="no">→</span><h2>怎么玩<small>所有数字都是情景值</small></h2></div>
        <ol class="steps-mini"><li>地图上已经有 5 个站点：<b>A / B / C</b> 是规划好的新建液冷站（自带箱变和换热站，现在是空的）；<b>D / E</b> 是现有机房，自带算力。</li>
        <li>从左边把<b>液冷算力舱</b>和<b>干冷器</b>拖进 A、B 或 C 的虚线圈。想在别处建：先拖一个<b>新建站点</b>到空地；圈不够大：点站名牌扩大。</li>
        <li>点地图上的宿舍、食堂、教学楼就能连上。想自己排热水流过的顺序：点站名牌上的<b class="port-inline supply">＋ 连楼</b>，再依次点楼。</li>
        <li>右边看热分给了谁、省了多少电。</li></ol>
        <div class="row-actions"><button type="button" class="btn btn-primary btn-sm" data-example>载入示例方案</button><button type="button" class="btn btn-ghost btn-sm" data-hide-guide>知道了</button></div>`;
    } else el.hidden = true;
    return;
  }
  const t = itemTypes[it.type], P = prices();
  const st = S.result.stations.find(s => s.items.some(x => x.id === it.id));
  const where = st ? `在${st.name}` : t.role === 'sink' ? '热用户：接到最近的站' : t.role === 'storage' ? '跨季储热：接到最近在用的站' : '';
  const params = Object.entries(t.params).map(([k, def]) => {
    if (k === 'gpu') return `<label class="lbl">${def.label}</label><select class="select" data-param="gpu">${gpuCatalog.map(g => `<option value="${g.id}" ${g.id === it.params.gpu ? 'selected' : ''}>${esc(g.shortName)} · ${g.tdpW} W / 卡</option>`).join('')}</select>`;
    return `<span class="lbl">${def.label}</span><div class="opts" style="--n:${def.options.length}">${def.options.map(v => `<button type="button" class="opt" data-param="${k}" data-value="${v}" aria-pressed="${it.params[k] === v}">${v}<small>${def.unit || ''}</small></button>`).join('')}</div>`;
  }).join('');
  const extra = it.type === 'pod' ? `<p class="note">IT ${n1(podItKW(it.params.gpu, it.params.cards))} kW · FP32 峰值 ${n1(it.params.cards * gpuById(it.params.gpu).fp32Tflops / 1000)} PFLOPS</p>` : '';
  el.hidden = false;
  el.style.setProperty('--c', cat[t.cat].color);
  el.innerHTML = `<div class="insp-thumb">${thumb(it.type, 'th-lg')}</div><div class="head"><h2>${esc(itemLabel(it))}<small>${esc(where)} · ${n0(itemPrice(it, P))} 万</small></h2>
      <button type="button" class="icon-btn sm" data-close-sel aria-label="取消选中">✕</button></div>
    <p class="note" style="margin:8px 0 0">${esc(t.sub)}</p>
    <div class="insp-body">${params}${extra}</div>
    <div class="row-actions"><button type="button" class="btn btn-ghost btn-sm" data-rotate>旋转 90°</button>
      <button type="button" class="btn btn-ghost btn-sm danger" data-remove>删除</button>
      <span class="note" style="margin-left:auto">拖动地图上的设备可以挪位置</span></div>`;
}

/** 站点面板：点站名牌或站点自带的设备打开。 */
function renderSiteInspector(el) {
  const st = S.result.stations.find(s => s.id === S.siteSel);
  if (!st) { S.siteSel = null; el.hidden = true; return; }
  const P = prices(), day = S.result.days[S.day];
  const n = S.result.networks.find(x => x.stationIds.includes(st.id));
  const nd = n ? day.nets[n.id] : null;
  const sinks = S.result.sinks.filter(s => s.station === st.id).length;
  let body;
  if (st.kind === 'new') {
    const pct = st.capKW > 0 ? Math.min(100, st.loadKW / st.capKW * 100) : 0;
    body = `<p class="note" style="margin:8px 0 0">${esc(st.def.desc)}。站点自带<b>箱变</b>和<b>换热站</b>；把算力舱、干冷器等拖进它的虚线圈。</p>
      <div class="insp-body"><span class="lbl">箱变容量（决定能带多少算力）</span>
        <div class="opts" style="--n:4">${kvaOptions.map(k => `<button type="button" class="opt" data-kva="${k}" aria-pressed="${st.kva === k}">${k}<small>kVA · ${n0(k * P.transformerPerKva)} 万</small></button>`).join('')}</div>
        <span class="lbl">站区范围（虚线圈有多大）</span>
        <div class="opts" style="--n:3">${radiusOptions.map(o => `<button type="button" class="opt" data-radius="${o.r}" aria-pressed="${st.radius === o.r}">${o.label} ${o.r} m<small>${o.wan ? `+${o.wan} 万` : '不加钱'}</small></button>`).join('')}</div>
        <div><div class="meter-row"><span>算力舱用电 / 箱变能供</span><span><b>${n0(st.loadKW)}</b> / ${n0(st.capKW)} kW</span></div>
          <div class="meter ${st.overload ? 'over' : ''}" style="--c:var(--elec);--w:${pct}%"><i></i></div></div>
        <div class="kv" style="margin-top:4px"><div><span>算力舱</span><b class="num">${st.pods} 个 · ${n0(st.itKW)} kW</b></div><div><span>干冷器</span><b class="num">${n0(st.coolerKW)} kW</b></div>
          <div><span>连的楼</span><b class="num">${sinks} 栋</b></div><div><span>当天用掉</span><b class="num">${nd && nd.Q > 0 ? n0(nd.direct / nd.Q * 100) + '%' : '—'}</b></div></div></div>`;
  } else {
    body = `<p class="note" style="margin:8px 0 0">${esc(st.def.desc)}。现有风冷机房，自带约 <b>${st.legacyKW} kW</b> 算力（假设，待核实），不用放任何东西。连上楼以后，用热泵把机房余热提到 45℃ 送出去（热泵要耗电），接入费 ${n0(P.existingAccess)} 万。用不完的热留在机房自己的冷却里，不会降频。</p>
      <div class="kv" style="margin-top:10px"><div><span>连的楼</span><b class="num">${sinks} 栋</b></div><div><span>当天供出</span><b class="num">${nd ? n0(nd.exDrawn / 24) : 0} kW</b></div></div>`;
  }
  el.hidden = false;
  el.style.setProperty('--c', st.kind === 'new' ? 'var(--heat)' : 'var(--violet)');
  el.innerHTML = `<div class="head"><span class="no">${st.id}</span><h2>${esc(st.name)}<small>${st.custom ? '自建液冷站 · 可以拆' : st.kind === 'new' ? '新建液冷站 · 固定站点' : '现有机房 · 固定站点'}</small></h2>
      <button type="button" class="icon-btn sm" data-close-sel aria-label="关闭">✕</button></div>
    ${body}
    <div class="row-actions"><button type="button" class="btn btn-heat btn-sm" data-link-from="${st.id}">＋ 从这座站连楼</button>
      ${st.custom ? '<button type="button" class="btn btn-ghost btn-sm danger" data-remove-site>拆除这座站</button>' : ''}
      <span class="note">依次点楼，点的顺序就是热水流过的顺序</span></div>`;
}

// ---------------- 右：串联与数据 ----------------
function renderRight() {
  const r = S.result, m = r.metrics, p = S.project, P = prices();
  const day = r.days[S.day];
  if (!r.networks.some(n => n.id === S.netId)) S.netId = r.networks[0]?.id || null;
  const net = r.networks.find(n => n.id === S.netId);
  const nd = net ? day.nets[net.id] : null;
  const daySeg = `<div class="seg seg-days" role="group" aria-label="典型日">${r.days.map((d, i) => `<button type="button" data-day="${i}" aria-pressed="${i === S.day}">${d.short}</button>`).join('')}</div>`;
  const netTabs = r.networks.length > 1 ? `<div class="chips" style="margin-top:8px">${r.networks.map(n => `<button type="button" class="chip" style="--c:var(--heat)" data-net="${n.id}" aria-pressed="${n.id === S.netId}">${n.label}</button>`).join('')}</div>` : '';
  const ringBtn = r.stations.filter(s => s.active).length > 1 ? `<button type="button" class="switch" style="--c:var(--steel)" data-ring aria-pressed="${p.ring}"><i></i>环网互联${p.ring ? ` · ${n0(r.capex.ringM)} m` : ''}</button>` : '';

  let chain;
  if (!nd) {
    chain = '<div class="chain-empty">还没有用到任何站点。把<b>算力舱</b>拖进 A / B / C 的虚线圈，或者直接点地图上的楼（会先接到现有机房 D / E）。</div>';
  } else {
    const st0 = nd.stages;
    const rows = st0.map((s, i) => {
      const sink = r.sinkById.get(s.id);
      const pct = s.demand > 0 ? s.used / s.demand * 100 : 0;
      const stt = sinkStatus(s);
      const rules = [...new Set(s.parts.map(x => sinkRules[x.rule].label))].join(' + ');
      return `<li class="lk" draggable="true" data-sink="${esc(s.id)}" title="${esc(stt.tip)}">
        <span class="grip" aria-hidden="true">⋮⋮</span>
        <span class="lk-no num" style="--c:${tempColor(s.tin)}">${i + 1}</span>
        <div class="lk-main"><div class="lk-top"><b>${esc(s.name)}</b><span class="temps num">${n0(s.tin)}→${n0(s.tout)}°C</span></div>
          <div class="lk-sub">${esc(KIND[sink?.kind]?.label || '')} · ${esc(rules)} · ${n0(s.used)} / ${n0(s.demand)} kWh</div>
          <div class="usebar"><i class="u" style="width:${pct}%;background:${stt.bar}"></i></div></div>
        <span class="st-chip ${stt.cls}">${stt.text}</span>
        <span class="lk-move"><button type="button" data-up="${esc(s.id)}" aria-label="上移" ${i === 0 ? 'disabled' : ''}>▲</button><button type="button" data-down="${esc(s.id)}" aria-label="下移" ${i === st0.length - 1 ? 'disabled' : ''}>▼</button></span></li>`;
    }).join('');
    // 温度阶梯：45℃ → 回水，按每栋楼用掉的热分段；剩下的是排掉 / 存起来的
    const Q = Math.max(1, nd.Q);
    const segs = st0.filter(s => s.used > 0.5).map((s, i) => `<i style="flex:${s.used / Q};background:linear-gradient(90deg, ${tempColor(s.tin)}, ${tempColor(s.tout)})" title="${st0.indexOf(s) + 1}. ${esc(s.name)} · ${n0(s.used)} kWh · ${n0(s.tin)}→${n0(s.tout)}°C"><span>${st0.indexOf(s) + 1}</span></i>`).join('');
    const restShare = Math.max(0, 1 - st0.reduce((x, s) => x + s.used + s.loss, 0) / Q);
    const lossShare = st0.reduce((x, s) => x + s.loss, 0) / Q;
    const ladder = `<div class="ladder">${segs}${lossShare > 0.005 ? `<i class="loss" style="flex:${lossShare}" title="管损 ${n0(lossShare * Q)} kWh"></i>` : ''}${restShare > 0.005 ? `<i class="rest" style="flex:${restShare}" title="没人用，排掉或存起来 ${n0(restShare * Q)} kWh"><span>剩 ${n0(restShare * 100)}%</span></i>` : ''}</div>
      <div class="ladder-scale"><span>供水 ${G.supplyC}℃</span><span>每栋楼占的宽度 = 它用掉的热</span><span>回水 ${n0(nd.tret)}℃</span></div>`;
    const tail = [
      nd.tankLoss > 1 ? ['tank', '没有足够蓄热', `早晚高峰跟不上，${n0(nd.tankLoss)} kWh 只能排掉`, 'warn'] : nd.tankKWh > 0 ? ['tank', '蓄热罐', `可挪 ${n0(nd.tankKWh)} kWh 到早晚高峰`, ''] : null,
      nd.hp.kw > 0 ? ['heatpump', '热泵提温', `从回水抽热补热水 ${n0(nd.hp.delivered)} kWh，耗电 ${n0(nd.hp.elec)} kWh`, ''] : null,
      nd.btes.chargeKW > 0 ? ['btes', '跨季储热', day.season === 'winter' ? `放出 ${n0(nd.btes.fromStore)} kWh 补缺口` : `存进地下 ${n0(nd.btes.toStore)} kWh`, ''] : null,
      ['cooler', '干冷器', `排掉 ${n0(nd.rejected)} kWh · 峰值要 ${n0(nd.cooler.needKW)} / 有 ${n0(nd.cooler.kw)} kW`, nd.cooler.throttle > 0.005 ? 'bad' : ''],
      nd.cooler.throttle > 0.005 ? ['pod', '算力降频', `散热不够，少开 ${n0(nd.cooler.throttle * 100)}% 的算力`, 'bad'] : null,
    ].filter(Boolean).map(([t, a, b, cls]) => `<li class="tail ${cls}">${thumb(t)}<div><b>${a}</b><span>${b}</span></div></li>`).join('');
    chain = `<div class="chain">
      <p class="chain-intro">${net.label}每天回收 <b>${n0(nd.Q)} kWh</b> 的热（约 ${n0(nd.Q / 24)} kW）。${G.supplyC}℃ 的热水按下面的顺序流过每栋楼：<b>排在前面的先用</b>，后面只能用剩下、更凉的水。当天用掉 <b>${n0(nd.Q > 0 ? nd.direct / nd.Q * 100 : 0)}%</b>。</p>
      ${st0.length ? ladder : ''}
      <ol class="lks" id="links">${rows || '<li class="chain-empty">还没有热用户：点地图上的楼连上，或拖一个温室进来。</li>'}</ol>
      ${st0.length > 1 ? '<p class="fine" style="margin:0">拖动左边的 ⋮⋮ 调整顺序。</p>' : ''}
      <ul class="tails">${tail}</ul>
      <div class="row-actions"><button type="button" class="btn btn-ghost btn-sm" data-auto>按水温要求自动排序</button>${ringBtn}</div></div>`;
  }

  const stat = (label, value, unit, c = '') => `<div class="stat" ${c ? `style="--c:${c}"` : ''}><span>${label}</span><b>${value}<small>${unit}</small></b></div>`;
  const stats = `<div class="stat-grid">
    ${stat('IT 功率', n0(m.itKW), 'kW', 'var(--violet)')}${stat('全年算力', n1(m.gpuHours / 1e4), '万卡时')}
    ${stat('余热利用率', n0(m.utilization), '%', 'var(--heat-ink)')}${stat('用热覆盖率', n0(m.coverage), '%', 'var(--heat-ink)')}
    ${stat('全年省电', n1(m.saveWan), '万元', 'var(--good)')}${stat('投资回收期', Number.isFinite(m.paybackYears) ? n1(m.paybackYears) : '—', '年')}</div>`;
  const power = `<div class="kv">
    <div><span>本方案年用电</span><b class="num">${n0(m.projectMWh)} MWh</b></div><div><span>传统做法年用电</span><b class="num">${n0(m.legacyMWh)} MWh</b></div>
    <div><span>光伏发电</span><b class="num">${n0(m.pvMWh)} MWh</b></div><div><span>储能峰谷套利</span><b class="num">${n1(m.bessWan)} 万元</b></div>
    <div><span>热泵耗电</span><b class="num">${n0(m.hpElecMWh)} MWh</b></div><div><span>减碳</span><b class="num">${n0(m.co2t)} t</b></div></div>`;
  const maxRec = Math.max(1, ...r.days.map(d => d.recovered));
  const rows = r.days.map((d, i) => {
    const own = Math.max(0, d.direct), bad = d.throttle > 0.5;
    return `<button type="button" class="r ${bad ? 'bad' : ''} ${i === S.day ? 'now' : ''}" data-day="${i}"><span>${d.label}</span>
      <span class="bar"><i class="u" style="width:${own / maxRec * 100}%"></i><i class="st" style="width:${d.toStore / maxRec * 100}%"></i><i class="x" style="width:${d.rejected / maxRec * 100}%"></i></span>
      <em>${bad ? `降${n0(d.throttle)}%` : `${n0(d.utilization)}%`}</em></button>`;
  }).join('');
  const issues = r.issues.length ? `<div class="issues">${r.issues.map(i => `<div class="issue ${i.level}">${esc(i.text)}</div>`).join('')}</div>`
    : (m.itKW > 0 ? '<p class="ok-line">✓ 没有明显问题。</p>' : '<p class="note">还什么都没建。</p>');
  const capex = `<details class="box"><summary>投资明细 <span class="num">${n0(m.capexWan)} 万</span></summary><div class="in">
    ${r.capex.items.map(i => `<div class="capex-row" style="--c:${cat[i.cat]?.color || 'var(--ink-3)'}"><i></i><span>${esc(i.label)}</span><b>${n1(i.wan)}</b></div>`).join('') || '<p class="note">还没有投资。</p>'}
    <div class="capex-total"><span>合计 / 预算</span><span class="num">${n0(m.capexWan)} / ${n0(p.budget)} 万</span></div></div></details>`;
  const priceKeys = [['pod', '液冷算力舱（每舱）', '万'], ['transformerPerKva', '箱变（每 kVA）', '万'], ['pvPerKwp', '光伏（每 kWp）', '万'], ['bessPerKwh', '储能（每 kWh）', '万'],
    ['exchanger', '换热站（每座）', '万'], ['tankPerM3', '蓄热罐（每 m³）', '万'], ['heatpumpPerKw', '热泵（每 kW）', '万'], ['coolerPerKw', '干冷器（每 kW）', '万'],
    ['greenhousePerM2', '温室（每 m²）', '万'], ['btesPerHole', '钻孔（每孔）', '万'], ['pipePerM', '管道（每米）', '万'], ['connection', '楼内接口（每栋）', '万'],
    ['electricity', '平均电价', '元/kWh'], ['peak', '峰时电价', '元/kWh'], ['valley', '谷时电价', '元/kWh']];
  const priceBox = `<details class="box"><summary>假设与单价</summary><div class="in">
    <label class="price-row"><span>项目预算 · 万元</span><input class="input" type="number" min="0" step="100" data-budget value="${p.budget}" /></label>
    ${priceKeys.map(([k, l, u]) => `<label class="price-row"><span>${l} · ${u}</span><input class="input" type="number" min="0" step="any" data-price="${k}" value="${P[k]}" /></label>`).join('')}
    <p class="fine">平均负载 ${G.loadFactor * 100}%、液冷回收 ${G.recovery * 100}%、辅助耗电 ${G.auxFraction * 100}%；供水 ${G.supplyC}℃、设计回水 ${G.returnDesignC}℃。热用户水温要求：采暖 ≥ ${sinkRules.space.tFull}℃ 满额、低于 ${sinkRules.space.tMin}℃ 用不上；泳池 ${sinkRules.pool.tMin}–${sinkRules.pool.tFull}℃；温室 ${sinkRules.greenhouse.tMin}–${sinkRules.greenhouse.tFull}℃；热水预热目标 35℃。对照的传统做法：风冷机房 PUE ${G.baselinePue} + 楼里热泵单独供热 COP ${G.heatCop}。</p></div></details>`;

  const el = $('#result'), top = el.scrollTop;
  el.innerHTML = `<div class="panel-head"><h2>串联与数据 <span class="scenario">情景值</span></h2>${daySeg}${netTabs}</div>
    <div class="panel-body">
      <div class="section-title">${esc(day.label)} · 串联链 <small>拖动排序，水温按顺序往下降</small></div>${chain}
      <div class="section-title">全年</div>${stats}${power}
      <div class="section-title">五个典型日 <small>每天回收的热去了哪</small></div>
      <div class="daychart">${rows}</div>
      <div class="legend"><span><i style="background:var(--heat)"></i>用掉</span><span><i style="background:var(--green)"></i>存进地下</span><span><i style="background:var(--sky)"></i>排掉</span><span>右侧 = 当天利用率</span></div>
      <div class="section-title">提示</div>${issues}
      ${capex}${priceBox}
      <p class="fine">数字是情景测算，不是实测，也不代表已建成。用热需求按楼栋面积、类型与季节估算（src/cascade.js），需要后勤数据校准。</p></div>`;
  el.scrollTop = top;
}

/** 一栋楼在串联链里的状态（右侧列表和地图共用）。 */
function sinkStatus(s) {
  const pct = s.demand > 0 ? s.used / s.demand * 100 : 0;
  const reachPct = s.demand > 0 ? s.reach / s.demand * 100 : 0;
  if (s.demand <= 0.5) return { cls: 'idle', text: '这季不用热', short: '—', bar: 'var(--line-2)', tip: '这个典型日没有用热需求' };
  if (pct >= 99) return { cls: 'ok', text: '用满', short: '满', bar: 'var(--good)', tip: `需要 ${n0(s.demand)} kWh，全部用余热解决` };
  if (s.used < 0.5 && s.tin <= G.returnDesignC + 0.5) return { cls: 'none', text: '热用完了', short: '0%', bar: 'var(--line-2)', tip: '前面的楼已经把热用完，流到这里已是回水温度。试试把它往前挪，或者多放算力。' };
  if (reachPct < 99 && s.used >= s.reach - 1) return { cls: 'cold', text: `水温低 · ${n0(pct)}%`, short: `${n0(pct)}%`, bar: 'var(--warn)', tip: `流到这里只有 ${n0(s.tin)}°C，水温不够，最多用上 ${n0(reachPct)}%。试试把它往前挪。` };
  return { cls: 'part', text: `用了 ${n0(pct)}%`, short: `${n0(pct)}%`, bar: 'var(--heat)', tip: `热不够分：用上 ${n0(s.used)} / ${n0(s.demand)} kWh` };
}

/** 楼上的串联序号（颜色 = 当前典型日流到这栋楼的水温）。 */
function badges() {
  const out = [], day = S.result.days[S.day];
  for (const n of S.result.networks) {
    const nd = day.nets[n.id];
    (nd?.stages || []).forEach((s, i) => {
      const sink = S.result.sinkById.get(s.id);
      if (!sink) return;
      const [x, y] = sink.user ? [sink.user.cx ?? sink.user.x, sink.user.cy ?? sink.user.y] : sink.pos;
      const stt = sinkStatus(s);
      out.push({ x, y, n: i + 1, color: tempColor(s.tin), text: stt.short, cls: stt.cls, title: `${s.name} · 串联第 ${i + 1} 位 · 进水 ${n0(s.tin)}°C · ${stt.text}`, h: sink.user ? 30 : 12 });
    });
  }
  return out;
}

/** 站名牌上的当天数据。 */
function stationText() {
  const out = {}, day = S.result.days[S.day];
  for (const st of S.result.stations) {
    const n = S.result.networks.find(x => x.stationIds.includes(st.id));
    const nd = n ? day.nets[n.id] : null;
    if (st.kind === 'existing') out[st.id] = nd ? `现有机房 · 供出 ${n0(nd.exDrawn / 24)} kW` : `现有机房 · ${st.legacyKW} kW 算力`;
    else if (st.itKW <= 0) out[st.id] = nd ? '连了楼，还没放算力舱' : '空站点 · 拖算力舱进来';
    else if (!nd) out[st.id] = `${n0(st.itEffKW)} kW`;
    else out[st.id] = `回收 ${n0(nd.Q / 24)} kW · 用掉 ${n0(nd.Q > 0 ? nd.direct / nd.Q * 100 : 0)}%${st.overload ? ' · 供电不够' : nd.cooler.throttle > 0.005 ? ' · 降频' : ''}`;
  }
  return out;
}

function renderMapDays() {
  const el = $('#map-days');
  if (!el) return;
  el.innerHTML = S.result.days.map((d, i) => `<button type="button" data-day="${i}" aria-pressed="${i === S.day}">${d.short}</button>`).join('');
}

function syncMap() {
  renderMapDays();
  if (!S.map) return;
  S.map.sync({ project: S.project, result: S.result, selected: S.selected, previewRoute, badges: badges(), linking: S.link, stationText: stationText() });
  const d = S.result.days[S.day];
  S.map.setFlow(Math.min(1, (d?.utilization || 0) / 100));
}

function previewRoute(userId) {
  const u = S.net.userById.get(userId);
  let best = null;
  const cands = S.link ? S.result.stations.filter(s => s.id === S.link.station) : S.result.stations.filter(s => s.hasHeat);
  for (const st of cands) {
    const r = S.net.routeToUser(st.tap, u);
    if (!best || r.length + st.connector < best.length) best = { edges: r.edges, straight: [st.anchor, st.tapPos], length: r.length + st.connector, station: st };
  }
  return best;
}

function update() {
  $('#tooltip').hidden = true;
  compute();
  renderTop(); renderLeft(); renderInspector(); renderRight(); syncMap(); renderLinkBar();
}

// ---------------- 连管：供水口 → 依次点楼 → 回水口 ----------------
function startLink(stationId) {
  const st = S.result.stations.find(s => s.id === stationId);
  if (!st) return;
  const from = S.map?.portPos(stationId) || st.anchor;
  S.placing = null; S.selected = null; S.siteSel = null;
  S.link = { station: stationId, last: from, count: 0 };
  S.map?.setLink(from);
  update();
}
function endLink(silent = false) {
  if (!S.link) return;
  const { count, station } = S.link;
  S.link = null;
  S.map?.setLink(null);
  if (!silent) { toast(count ? `连好了：${count} 栋楼接进${S.result.stations.find(s => s.id === station)?.label || ''}的串联链。` : '已退出连管。'); update(); }
}
function renderLinkBar() {
  const el = $('#link-bar');
  if (!S.link) { el.hidden = true; return; }
  const st = S.result.stations.find(s => s.id === S.link.station);
  el.hidden = false;
  el.innerHTML = `<span class="port-inline supply">＋</span><span><b>给${esc(st?.label || '')}连楼</b>依次点楼，点的顺序就是热水流过的顺序${S.link.count ? ` · 已连 ${S.link.count} 栋` : ''}</span>
    <button type="button" class="btn btn-primary btn-sm" data-end-link>完成</button>`;
}
function linkBuilding(id) {
  const u = S.net.userById.get(id);
  const sid = `b:${id}`;
  if (S.project.sinks.includes(id) && S.project.links?.[sid] === S.link.station) {
    const i = S.result.order.indexOf(sid);
    toast(`${u.name} 已经接在串联链里了（第 ${i + 1} 位）。要断开请先完成连管，再点这栋楼。`);
    return;
  }
  if (dispatch({ type: 'toggleSink', id, via: S.link.station })) {
    S.link.count++;
    S.link.last = [u.cx ?? u.x, u.cy ?? u.y];
    S.map?.setLink(S.link.last);
    renderLinkBar();
  }
}

// ---------------- 提示 ----------------
let toastTimer = 0;
function toast(text, bad = false) {
  const el = $('#toast');
  el.textContent = text;
  el.classList.toggle('bad', bad);
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2800);
}
function hint(text, bad = false) {
  const el = $('#drag-hint');
  if (!text) { el.hidden = true; return; }
  el.hidden = false; el.textContent = text; el.classList.toggle('bad', bad);
}

// ---------------- 拖放建造 / 挪位置 ----------------
function startPaletteDrag(type, ev) {
  S.drag = { kind: 'new', type, x0: ev.clientX, y0: ev.clientY, moved: false };
}
function startItemDrag(id, ev) {
  const it = S.project.items.find(i => i.id === id);
  const g = S.map.groundAt(ev.clientX, ev.clientY);
  if (!it || !g) return;
  S.drag = { kind: 'move', id, type: it.type, rot: it.rot || 0, dx: it.x - g.x, dy: it.y - g.y, x0: ev.clientX, y0: ev.clientY, moved: false };
}
function dragMove(ev) {
  const d = S.drag || (S.placing ? { kind: 'place', type: S.placing, moved: true } : null);
  if (!d || !S.map) return;
  if (S.drag && !d.moved && Math.hypot(ev.clientX - d.x0, ev.clientY - d.y0) > 4) {
    d.moved = true;
    if (d.kind === 'move') S.map.setDragging(d.id);
    document.body.classList.add('dragging');
  }
  if (!d.moved) return;
  const g = S.map.groundAt(ev.clientX, ev.clientY);
  if (!g) { S.map.hideGhost(); hint(d.kind === 'move' ? '' : `把「${typeName(d.type)}」拖到地图上`); return; }
  const x = g.x + (d.dx || 0), y = g.y + (d.dy || 0);
  const c = d.type === 'site' ? siteCheck(S.project, x, y, { site: S.site }) : placeCheck(S.project, d.type, x, y, { site: S.site, ignoreId: d.id || null });
  S.map.showGhost(d.type, x, y, c.ok, d.rot || 0);
  d.at = { x, y, ok: c.ok, reason: c.reason };
  const near = c.ok ? nearStationText(x, y, d.id) : '';
  hint(c.ok ? (d.type === 'site' ? '松开在这里建一座新站（自带箱变和换热站）' : `松开放下${near}`) : `${d.type === 'site' ? '这里建不了站' : '这里放不下'}：${c.reason}`, !c.ok);
}
function nearStationText(x, y, ignoreId) {
  if (!['source', 'power', 'station'].includes(itemTypes[S.drag?.type || S.placing]?.role)) return '';
  const sid = siteOfPoint(S.project, x, y);
  return sid ? ` · 放进${siteLookup(sid).name}` : '';
}
function dragEnd(ev) {
  const d = S.drag;
  S.drag = null;
  document.body.classList.remove('dragging');
  if (!d) return;
  S.map?.hideGhost();
  hint('');
  if (d.kind === 'move') {
    S.map.setDragging(null);
    if (!d.moved) { S.selected = d.id; update(); return; }
    if (d.at?.ok) dispatch({ type: 'moveItem', id: d.id, x: d.at.x, y: d.at.y });
    else { if (d.at) toast(`这里放不下：${d.at.reason}`, true); syncMap(); }
    return;
  }
  if (!d.moved) { S.placing = S.placing === d.type ? null : d.type; renderLeft(); if (S.placing) hint(`点地图放下「${typeName(d.type)}」，Esc 取消`); return; }
  if (d.at?.ok) dispatch(d.type === 'site' ? { type: 'addSite', x: d.at.x, y: d.at.y } : { type: 'addItem', itemType: d.type, x: d.at.x, y: d.at.y });
  else if (d.at) toast(`${d.type === 'site' ? '这里建不了站' : '这里放不下'}：${d.at.reason}`, true);
}

// ---------------- 播放一年 ----------------
async function playYear() {
  if (S.playing) return;
  S.playing = true; renderTop();
  for (let i = 0; i < S.result.days.length; i++) {
    S.day = i; renderRight(); syncMap();
    await new Promise(r => setTimeout(r, matchMedia('(prefers-reduced-motion: reduce)').matches ? 300 : 1500));
  }
  S.playing = false; renderTop();
  const m = S.result.metrics;
  toast(`一年下来：余热用掉 ${n0(m.utilization)}%，省电 ${n1(m.saveWan)} 万元，回收期 ${Number.isFinite(m.paybackYears) ? n1(m.paybackYears) + ' 年' : '—'}`);
}

// ---------------- 项目 ----------------
function openSheet(html) { const el = $('#sheet'); el.innerHTML = html; el.hidden = false; el.querySelector('button')?.focus(); }
function closeSheet() { $('#sheet').hidden = true; }
function showProjects() {
  const list = store.list().filter(p => p.v === 3);
  const rows = list.map(p => `<div class="prow"><div><b>${esc(p.name)}${p.id === S.project.id ? ' <span class="muted">· 当前</span>' : ''}</b><small>${new Date(p.updatedAt).toLocaleString('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })} · ${p.items.length} 台设备 · ${p.sinks.length} 栋楼</small></div>
    <div class="row-actions"><button type="button" class="btn btn-ghost btn-sm" data-open="${p.id}">打开</button><button type="button" class="btn btn-ghost btn-sm" data-copy="${p.id}">复制</button><button type="button" class="link-btn danger" data-delete="${p.id}">删除</button></div></div>`).join('') || '<p class="note">还没有项目。</p>';
  openSheet(`<div class="sheet narrow"><div class="sheet-head"><div><h1>我的项目</h1><p>每个项目是一套自己搭的校园方案，存在这台电脑的浏览器里。</p></div>
    <button type="button" class="icon-btn" data-close aria-label="关闭">✕</button></div>
    <div class="sheet-body"><div class="row-actions"><button type="button" class="btn btn-primary btn-sm" data-new>新建空白项目</button><button type="button" class="btn btn-ghost btn-sm" data-example>新建示例方案</button></div>
    <div class="plist">${rows}</div></div></div>`);
}
function open(p) {
  S.project = p; S.selected = null; S.history = []; S.day = 0; S.netId = null;
  persist(); closeSheet(); update();
}

// ---------------- 事件 ----------------
function bind() {
  // 组件库：按下开始拖
  $('#build').addEventListener('pointerdown', (e) => {
    const b = e.target.closest('.pal');
    if (b && e.button === 0) { e.preventDefault(); startPaletteDrag(b.dataset.type, e); }
  });
  $('#build').addEventListener('click', (e) => {
    const it = e.target.closest('[data-select-item]');
    if (it) { S.selected = it.dataset.selectItem; const x = S.project.items.find(i => i.id === S.selected); update(); if (x) S.map?.focus(x.x, x.y, 260); return; }
    const st = e.target.closest('[data-focus-station]');
    if (st) { const s = S.result.stations.find(z => z.id === st.dataset.focusStation); if (s) S.map?.focus(s.center[0], s.center[1], 320); }
  });
  $('#link-bar').addEventListener('click', (e) => { if (e.target.closest('[data-end-link]')) endLink(); });
  $('#map-days').addEventListener('click', (e) => { const b = e.target.closest('[data-day]'); if (b) { S.day = Number(b.dataset.day); renderRight(); syncMap(); } });
  addEventListener('pointermove', dragMove);
  addEventListener('pointerup', dragEnd);
  // 放置模式：点地图放下
  $('#stage').addEventListener('click', (e) => {
    if (!S.placing || !S.map || e.target.closest('.float')) return;
    const g = S.map.groundAt(e.clientX, e.clientY);
    if (!g) return;
    const type = S.placing;
    if (dispatch(type === 'site' ? { type: 'addSite', x: g.x, y: g.y } : { type: 'addItem', itemType: type, x: g.x, y: g.y })) { S.placing = null; hint(''); S.map.hideGhost(); renderLeft(); }
  });
  // 选中设备的浮层
  $('#inspector').addEventListener('click', (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if ('example' in t.dataset) { open(exampleProject(S.net)); S.map?.focus(10, -5, 420); toast('示例：工博A 放了算力舱、干冷器、蓄热罐，连了附近 8 栋楼和一座温室。'); return; }
    if ('closeSel' in t.dataset) { S.selected = null; S.siteSel = null; update(); return; }
    if ('hideGuide' in t.dataset) { S.hideGuide = true; renderInspector(); return; }
    if (t.dataset.kva) { dispatch({ type: 'setSiteKva', site: S.siteSel, kva: Number(t.dataset.kva) }); return; }
    if (t.dataset.radius) { dispatch({ type: 'setSiteRadius', site: S.siteSel, r: Number(t.dataset.radius) }); return; }
    if ('removeSite' in t.dataset) { const s = siteLookup(S.siteSel); if (s && confirm(`拆除${s.name}？站里的设备会一起拆掉。`)) dispatch({ type: 'removeSite', site: s.id }); return; }
    if (t.dataset.linkFrom) { startLink(t.dataset.linkFrom); return; }
    if ('rotate' in t.dataset) { dispatch({ type: 'rotateItem', id: S.selected }); return; }
    if ('remove' in t.dataset) { dispatch({ type: 'removeItem', id: S.selected }); return; }
    if (t.dataset.param) dispatch({ type: 'setParam', id: S.selected, key: t.dataset.param, value: t.dataset.value });
  });
  $('#inspector').addEventListener('change', (e) => {
    const s = e.target.closest('select[data-param]');
    if (s) dispatch({ type: 'setParam', id: S.selected, key: s.dataset.param, value: s.value });
  });
  // 右侧
  const right = $('#result');
  right.addEventListener('click', (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.day) { S.day = Number(t.dataset.day); renderRight(); syncMap(); return; }
    if (t.dataset.net) { S.netId = t.dataset.net; renderRight(); return; }
    if (t.dataset.up || t.dataset.down) {
      const id = t.dataset.up || t.dataset.down;
      const order = S.result.order, i = order.indexOf(id);
      dispatch({ type: 'moveSink', id, to: t.dataset.up ? i - 1 : i + 1 });
      return;
    }
    if ('auto' in t.dataset) { dispatch({ type: 'autoOrder' }); toast('已按水温要求排序：要求高的在前，能把水降得最低的（热水预热）在后。'); return; }
    if ('ring' in t.dataset) dispatch({ type: 'setRing', on: !S.project.ring });
  });
  right.addEventListener('change', (e) => {
    const i = e.target.closest('[data-price]');
    if (i) dispatch({ type: 'setPrice', key: i.dataset.price, value: i.value });
    if (e.target.matches('[data-budget]')) dispatch({ type: 'setBudget', value: e.target.value });
  });
  // 串联链拖动排序
  let dragSink = null;
  right.addEventListener('dragstart', (e) => { const li = e.target.closest('[data-sink]'); if (!li) return; dragSink = li.dataset.sink; li.classList.add('drag'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', dragSink); });
  right.addEventListener('dragend', (e) => { e.target.closest('[data-sink]')?.classList.remove('drag'); right.querySelectorAll('.drop-before,.drop-after').forEach(x => x.classList.remove('drop-before', 'drop-after')); dragSink = null; });
  right.addEventListener('dragover', (e) => {
    const li = e.target.closest('[data-sink]');
    if (!li || !dragSink) return;
    e.preventDefault();
    const r = li.getBoundingClientRect(), after = e.clientY > r.top + r.height / 2;
    right.querySelectorAll('.drop-before,.drop-after').forEach(x => x.classList.remove('drop-before', 'drop-after'));
    li.classList.add(after ? 'drop-after' : 'drop-before');
  });
  right.addEventListener('drop', (e) => {
    const li = e.target.closest('[data-sink]');
    if (!li || !dragSink) return;
    e.preventDefault();
    const order = S.result.order.filter(x => x !== dragSink);
    const r = li.getBoundingClientRect(), after = e.clientY > r.top + r.height / 2;
    let to = order.indexOf(li.dataset.sink) + (after ? 1 : 0);
    if (li.dataset.sink === dragSink) return;
    dispatch({ type: 'moveSink', id: dragSink, to });
  });
  // 顶栏
  $('#project-name').addEventListener('change', (e) => { if (e.target.id === 'name-input') dispatch({ type: 'rename', name: e.target.value }, { history: false }); });
  $('#undo').addEventListener('click', undo);
  $('#run').addEventListener('click', playYear);
  $('#open-projects').addEventListener('click', showProjects);
  $('#open-tour').addEventListener('click', openTutorial);
  $('#map-tools').addEventListener('click', (e) => {
    const v = e.target.closest('[data-view]')?.dataset.view;
    if (v === 'campus') S.map?.overview();
    if (v === 'station') { const s = S.result.stations[0]; if (s) S.map?.focus(s.center[0], s.center[1], 360); else S.map?.focus(10, -5, 420); }
  });
  $('#sheet').addEventListener('click', (e) => {
    if (e.target === e.currentTarget) { closeSheet(); return; }
    const t = e.target.closest('button');
    if (!t) return;
    if ('close' in t.dataset) closeSheet();
    else if ('new' in t.dataset) { open(newProject({ name: '我的校园方案' })); S.map?.overview(); }
    else if ('example' in t.dataset) { open(exampleProject(S.net, S.layout)); S.map?.focus(10, -5, 420); }
    else if (t.dataset.open) { const p = store.get(t.dataset.open); if (p) open(p); }
    else if (t.dataset.copy) { const p = store.get(t.dataset.copy); if (p) { const c = { ...JSON.parse(JSON.stringify(p)), id: Math.random().toString(36).slice(2, 10), name: `${p.name}（副本）`, updatedAt: Date.now() }; store.save(c); store.save(S.project); showProjects(); } }
    else if (t.dataset.delete && confirm('删除这个项目？')) { store.remove(t.dataset.delete); if (t.dataset.delete === S.project.id) open(newProject()); else showProjects(); }
  });
  addEventListener('keydown', (e) => {
    if (e.target.closest('input, select, textarea')) return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); }
    if (e.key === 'Escape') { if (!$('#sheet').hidden) closeSheet(); else if (S.link) endLink(); else if (S.placing) { S.placing = null; hint(''); S.map?.hideGhost(); renderLeft(); } else if (S.selected) { S.selected = null; update(); } }
    if ((e.key === 'Delete' || e.key === 'Backspace') && S.selected) { e.preventDefault(); dispatch({ type: 'removeItem', id: S.selected }); }
    if (e.key.toLowerCase() === 'r' && S.selected) dispatch({ type: 'rotateItem', id: S.selected });
  });
}

function onHover(p, x, y) {
  const tip = $('#tooltip');
  if (!p || S.drag || S.placing) { tip.hidden = true; return; }
  let html = '';
  if (p.type === 'user' && S.link) {
    const u = S.net.userById.get(p.id);
    const inChain = S.project.sinks.includes(p.id) && S.project.links?.[`b:${p.id}`] === S.link.station;
    html = `<b>${esc(u.name)}</b><span class="k">${KIND[u.kind].label} · ${KIND[u.kind].use}</span><div class="act">${inChain ? `已在串联第 ${S.result.order.indexOf(`b:${p.id}`) + 1} 位` : '点击接在串联链末尾'}</div>`;
  } else if (p.type === 'user') {
    const u = S.net.userById.get(p.id);
    const on = S.project.sinks.includes(p.id);
    const sink = S.result.sinkById.get(`b:${p.id}`);
    const pr = on ? null : previewRoute(p.id);
    const len = on ? sink?.pipeLen : pr?.length;
    const P = prices();
    html = `<b>${esc(u.name)}</b><span class="k">${KIND[u.kind].label} · ${KIND[u.kind].use}</span>`
      + (len ? `<div class="k">沿路管长约 ${n0(len)} m${!on ? ` · 约 ${n0(len * P.pipePerM + P.connection)} 万` : ''}</div>` : '')
      + `<div class="act">${on ? `已连在${esc(S.result.stations.find(s => s.id === sink?.station)?.label || '')} · 点击断开` : pr ? `点击连上：接到最近的${esc(pr.station.label)}` : '没有可用的站'}</div>`;
  } else if (p.type === 'site') {
    const d = siteLookup(p.id);
    html = `<b>${esc(d.name)}</b><span class="k">${d.kind === 'new' ? '新建液冷站自带的箱变 / 换热站' : '现有机房'}</span><div class="act">点击打开站点面板</div>`;
  } else if (p.type === 'item') {
    const it = S.project.items.find(i => i.id === p.id);
    if (!it) { tip.hidden = true; return; }
    const st = S.result.stations.find(s => s.items.some(x => x.id === it.id));
    html = `<b>${esc(itemLabel(it))}</b><span class="k">${st ? st.label : '站外'}</span><div class="act">点击查看 · 拖动挪位置</div>`;
  }
  tip.innerHTML = html; tip.hidden = false;
  const w = tip.offsetWidth, h = tip.offsetHeight;
  tip.style.left = `${Math.min(innerWidth - w - 8, x + 14)}px`;
  tip.style.top = `${Math.min(innerHeight - h - 8, y + 14)}px`;
}

/** 新手引导：第一次进来自动弹出，顶栏「教程」随时重看。 */
function openTutorial() {
  if (S.link) endLink(true);
  S.placing = null; S.selected = null; S.siteSel = null; closeSheet();
  S.hideGuide = true; renderInspector();   // 新手引导替代左上角的「怎么玩」卡
  startTutorial({
    thumbs: S.thumbs, map: S.map,
    onExample: () => { open(exampleProject(S.net)); S.map?.focus(10, -5, 420); toast('示例已载入：试试在右边拖动串联顺序，或者切换季节。'); },
    onBlank: () => { S.hideGuide = true; renderInspector(); S.map?.overview(); toast('从空白开始：先把算力舱拖进 A、B 或 C 的虚线圈。'); },
  });
}

// ---------------- 启动 ----------------
async function boot() {
  const [layout, geo] = await Promise.all([fetch('/assets/principle/site-layout.json').then(r => r.json()), fetch('/data/campus.geojson').then(r => r.json())]);
  S.layout = layout;
  S.net = buildNetwork(layout);
  S.site = buildSite(geo, layout.origin);
  const fromUrl = new URLSearchParams(location.search).get('p');
  const last = store.last();
  S.project = (fromUrl && store.get(fromUrl)?.v === 3 && store.get(fromUrl)) || (last?.v === 3 ? last : null) || newProject();
  S.hideGuide = tutorialSeen();   // 看过新手引导就不再显示「怎么玩」卡
  bind();
  update();

  const loading = $('#map-loading');
  try {
    S.map = await createMap($('#stage'), {
      layout, net: S.net,
      onProgress: (f) => loading.style.setProperty('--p', `${Math.round(f * 100)}%`),
      onPickUser: (id) => { if (S.placing) return; if (S.link) linkBuilding(id); else dispatch({ type: 'toggleSink', id }); },
      onPickSite: (id) => { if (S.link || S.placing) return; S.selected = null; S.siteSel = id; update(); const d = siteLookup(id); S.map?.focus(d.center[0], d.center[1], d.kind === 'new' ? 360 : 260); },
      onPort: (stationId) => { if (S.link?.station === stationId) endLink(); else startLink(stationId); },
      onItemDown: (id, ev) => { if (!S.placing) startItemDrag(id, ev); },
      onHover,
    });
    loading.classList.add('done');
    window.__heatcore = S;   // 调试用
    try { S.thumbs = S.map.thumbnails(Object.keys(itemTypes)); } catch (e) { console.warn('缩略图渲染失败', e); }
    update();
    if (!tutorialSeen()) setTimeout(openTutorial, 400);
    const st = S.result.stations[0];
    if (st) S.map.focus(st.center[0], st.center[1], 380);
  } catch (err) {
    console.error(err);
    loading.innerHTML = '<small>3D 地图载入失败（需要 WebGL）。左右两侧仍可查看数据。</small>';
  }
}

boot();
