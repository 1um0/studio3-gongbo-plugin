/**
 * 沙盘推演（数据驱动）：玩家在地图上放的设备 + 连的楼 + 右侧排的串联顺序 → 每个典型日与全年的结果。
 *
 * 1. 站点固定（catalog.js 的 siteDefs）：A/B/C 是新建液冷站，自带箱变和换热站，设备放在哪个站的虚线圈里就归哪个站；
 *    D/E 是现有风冷机房，自带约 150 kW 算力，热泵按需取热（用不完的留在机房自己的冷却里，不算浪费）。
 * 2. 热网：开了环网 → 用到的站并成一张网；否则一站一张网。楼接到玩家指定的站，或沿路最近、有热源的站。
 * 3. 串联：供水 45℃ 按玩家排的顺序依次流过每个热用户。每类用户对水温有要求（catalog.js 的 sinkRules），
 *    水温不够就只能用上一部分；用掉多少热，水温就降多少（流量按 45→25℃ 设计温差定）。
 * 4. 链尾：蓄热罐（早晚高峰）→ 热泵提温（从回水再抽热补热水）→ 跨季储热（非冬季存、冬季放）→ 干冷器排掉，
 *    干冷器不够时算力降频。
 * 需求沿用 src/cascade.js 的 campusDemands（按楼栋面积、类型、季节、在校率估算）。所有数字都是情景值。
 */
import { campusDemands, campusAssumptions, cascadeAssumptions } from '../cascade.js';
import { itemTypes, gameAssumptions as G, defaultPrices, itemPrice, podItKW, gpuById, sinkRules, seasonDays, allSites, kvaOptions, radiusOptions } from './catalog.js';
import { dist, edgeKey } from './network.js';

const KWH_PER_M3K = 1.163;
const sum = (xs, f = (x) => x) => xs.reduce((s, x) => s + f(x), 0);
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const lossRate = (m) => Math.min(G.maximumPipeLoss, 1 - Math.exp(-G.pipeLossPerMeter * m));

/** 一年里各种典型日的天数：[季节, 在校率] → 天数（与 cascade.js 同一张月历）。 */
export function dayWeights(months = cascadeAssumptions.months, vacationOcc = campusAssumptions.vacationOccupancy) {
  const w = new Map();
  for (const [days, season, vac] of months) {
    const add = (occ, n) => { if (n <= 0) return; const k = `${season}|${occ}`; w.set(k, (w.get(k) || 0) + n); };
    add(1, days * (1 - vac));
    add(vacationOcc, days * vac);
  }
  return [...w].map(([k, days]) => { const [season, occ] = k.split('|'); return { season, occupancy: Number(occ), days }; });
}

// ---------------- 站点 ----------------
/** 一个点在哪个新建站的虚线圈里（多个圈重叠时取离圆心最近的；都不在就返回 null）。 */
export function siteOfPoint(project, x, y, sites = allSites(project)) {
  let best = null, bd = Infinity;
  for (const s of sites) {
    if (s.kind !== 'new') continue;
    const d = dist([x, y], s.center);
    if (d <= s.radius && d < bd) { bd = d; best = s.id; }
  }
  return best;
}

function stationState(def, project, net, sites) {
  const items = (project.items || []).filter(it => ['source', 'power', 'station'].includes(itemTypes[it.type]?.role) && siteOfPoint(project, it.x, it.y, sites) === def.id);
  const of = (t) => items.filter(i => i.type === t);
  const existing = def.kind === 'existing';
  const pods = of('pod');
  const itKW = sum(pods, p => podItKW(p.params.gpu, p.params.cards));
  const cards = sum(pods, p => p.params.cards);
  const fp32 = sum(pods, p => p.params.cards * gpuById(p.params.gpu).fp32Tflops);
  const kva = existing ? 0 : ((def.custom ? project.customSites?.find(c => c.id === def.id)?.kva : project.sites?.[def.id]?.kva) || kvaOptions[0]);
  const capKW = kva * G.powerFactor;
  const loadKW = itKW * (1 + G.auxFraction);
  const itEffKW = Math.min(itKW, capKW / (1 + G.auxFraction));
  const tap = net.nearest(def.anchor);
  return {
    id: def.id, label: def.short, name: def.name, kind: def.kind, def, items, center: def.center, anchor: def.anchor, radius: def.radius,
    tap: tap.key, tapPos: tap.pos, connector: tap.d, custom: !!def.custom,
    pods: pods.length, cards, itKW, itEffKW, kva, capKW, loadKW, fp32Pflops: fp32 / 1000,
    overload: itKW > 0 && loadKW > capKW + 1e-6, hasExchanger: true,
    legacyKW: existing ? def.kw : 0, hasHeat: existing || itKW > 0,
    tankM3: sum(of('tank'), t => t.params.m3), hpKW: sum(of('heatpump'), h => h.params.kw),
    coolerKW: sum(of('cooler'), c => c.params.kw), pvKwp: sum(of('pv'), p => p.params.kwp), bessKwh: sum(of('bess'), b => b.params.kwh),
  };
}

// ---------------- 热用户 ----------------
const demandCache = new Map();
/** 一个热用户在某个典型日的分项需求（kWh/日）：parts = [{ rule, demand }]。 */
export function sinkParts(sink, season, occupancy) {
  const k = `${sink.id}|${sink.m2 || ''}|${season}|${occupancy}`;
  if (demandCache.has(k)) return demandCache.get(k);
  let parts;
  if (sink.kind === 'greenhouse') {
    const d = campusDemands([], season, occupancy, { ...campusAssumptions, greenhouseArea: sink.m2 });
    parts = [{ rule: 'greenhouse', demand: d.parts.greenhouse }];
  } else {
    const d = campusDemands([sink.user], season, occupancy, { ...campusAssumptions, greenhouseArea: 0 }).parts;
    parts = {
      dorm: [{ rule: 'dhw', demand: d.dorm }],
      canteen: [{ rule: 'dhw', demand: d.canteen }, { rule: 'space', demand: d.canteenSpace }],
      sports: [{ rule: 'dhw', demand: d.shower }, { rule: 'pool', demand: d.pool }],
      teaching: [{ rule: 'space', demand: d.teaching }],
    }[sink.kind] || [];
  }
  demandCache.set(k, parts);
  return parts;
}

/** 自动排序：出水温度要求高（tOut 高）的排前面，能把水降得最低的排最后。 */
export function autoOrderKey(kind) {
  return { sports: 0, teaching: 1, canteen: 2, greenhouse: 3, dorm: 4 }[kind] ?? 5;
}

/** 串联：一个热网某个典型日。 */
function runChain(sinks, Q, season, cold) {
  const perK = Q / (G.supplyC - G.returnDesignC);
  let T = G.supplyC, remaining = Q;
  const stages = [];
  for (const s of sinks) {
    const lr = lossRate(s.pipeLen);
    const st = { id: s.id, name: s.name, kind: s.kind, tin: T, demand: 0, reach: 0, used: 0, loss: 0, parts: [] };
    for (const part of s.partsFor(season)) {
      const rule = sinkRules[part.rule];
      let frac, tOut;
      if (part.rule === 'dhw') { frac = clamp01((T - 3 - cold) / (35 - cold)); tOut = cold + 3; }
      else { frac = clamp01((T - rule.tMin) / (rule.tFull - rule.tMin)); tOut = rule.tOut; }
      const need = part.demand * frac;
      const cap = perK > 0 ? Math.max(0, (T - tOut) * perK) : 0;
      const input = Math.min(cap, need > 0 ? need / (1 - lr) : 0, remaining);
      const used = input * (1 - lr);
      remaining -= input;
      if (perK > 0) T -= input / perK;
      st.parts.push({ rule: part.rule, demand: part.demand, frac, used, tin: st.parts.length ? st.parts[st.parts.length - 1].tout : st.tin, tout: T });
      st.demand += part.demand; st.reach += need; st.used += used; st.loss += input * lr;
    }
    st.tout = T;
    stages.push(st);
  }
  return { perK, stages, remaining, tret: T };
}

// ---------------- 主入口 ----------------
/**
 * project：{ items: [{id,type,x,y,rot,params}], sinks: [楼栋 osm id], order: [sinkId], ring: bool, budget, prices }
 * net：buildNetwork(layout)。
 */
export function evaluate(project, net, prices = project.prices) {
  const P = { ...defaultPrices, ...(prices || {}) };
  const items = project.items || [];
  const sites = allSites(project);
  const stations = sites.map(def => stationState(def, project, net, sites));
  const sourceStations = stations.filter(s => s.hasHeat);

  // 热用户：楼栋 + 温室；各自接到沿路最近的有换热站的站
  const sinkList = [];
  for (const id of project.sinks || []) {
    const user = net.userById.get(id);
    if (user) sinkList.push({ id: `b:${id}`, kind: user.kind, name: user.name, user, pos: [user.x, user.y] });
  }
  for (const it of items.filter(i => i.type === 'greenhouse')) sinkList.push({ id: `i:${it.id}`, kind: 'greenhouse', name: `教学温室 ${it.params.m2} m²`, m2: it.params.m2, item: it, pos: [it.x, it.y] });
  for (const s of sinkList) {
    let best = null;
    // 玩家用「＋ 连楼」指定了站就归那座站；否则接沿路最近、有热源的站
    const linked = stations.find(st => st.id === project.links?.[s.id]);
    for (const st of linked ? [linked] : sourceStations) {
      let r;
      if (s.user) { const rr = net.routeToUser(st.tap, s.user); r = { edges: rr.edges, length: rr.length + st.connector, straight: null }; }
      else { const L = dist(s.pos, st.anchor) * 1.2; r = { edges: [], length: L, straight: [st.anchor, s.pos] }; }
      if (!best || r.length < best.route.length) best = { station: st.id, route: r };
    }
    s.station = best?.station || null; s.route = best?.route || null;
    s.pipeLen = best ? best.route.length : 0;
  }
  const sinkById = new Map(sinkList.map(s => [s.id, s]));

  // 热网：用到的站（有新算力，或连了楼）。环网把它们并成一张网
  const usedIds = new Set([...stations.filter(s => s.itKW > 0).map(s => s.id), ...sinkList.map(s => s.station).filter(Boolean)]);
  const active = stations.filter(s => usedIds.has(s.id));
  for (const s of stations) s.active = usedIds.has(s.id);
  const networks = project.ring && active.length > 1
    ? [{ id: 'ring', label: '环网', stations: active }]
    : active.map(s => ({ id: s.id, label: s.label, stations: [s] }));
  const netOf = (stationId) => networks.find(n => n.stations.some(s => s.id === stationId));
  for (const s of sinkList) s.network = s.station ? netOf(s.station)?.id || null : null;
  const heatStations = active;

  // 串联顺序：玩家排的顺序；没排进去的按默认规则补在后面
  const orderIds = (project.order || []).filter(id => sinkById.has(id));
  const rest = sinkList.filter(s => !orderIds.includes(s.id)).sort((a, b) => autoOrderKey(a.kind) - autoOrderKey(b.kind) || a.pipeLen - b.pipeLen).map(s => s.id);
  const fullOrder = [...orderIds, ...rest];
  for (const n of networks) n.sinks = fullOrder.map(id => sinkById.get(id)).filter(s => s.network === n.id);

  // 跨季储热：接到最近的、已经在用的站所在的热网（超过 btesReach 接不上）
  const btesItems = items.filter(i => i.type === 'btes').map(it => {
    let best = null;
    for (const st of active) { const d = dist([it.x, it.y], st.center); if (!best || d < best.d) best = { st, d }; }
    const ok = best && best.d <= G.btesReach;
    return { item: it, network: ok ? netOf(best.st.id).id : null, station: best?.st.id || null, d: best?.d ?? Infinity, chargeKW: it.params.holes * G.btesDepthM * G.btesWPerM / 1000 };
  });

  const cold = campusAssumptions.coldWaterC;

  // 某个典型日
  function day(season, occupancy, btesShare = {}) {
    const out = { nets: {}, dry: {}, pvKWh: 0, bessYuan: 0, itKWh: 0, lostItKWh: 0, hpElecKWh: 0 };
    for (const n of networks) {
      const Qnew = sum(n.stations, s => s.itEffKW) * G.loadFactor * 24 * G.recovery;
      // 现有机房：热泵从机房抽热提到 45℃（送出的热 = 抽到的热 × COP/(COP−1)），按需取
      const Qex = sum(n.stations, s => s.legacyKW) * G.loadFactor * 24 * G.existingRecovery * G.hpCop / (G.hpCop - 1);
      const Q = Qnew + Qex;
      const sinks = n.sinks.map(s => ({ ...s, partsFor: (se) => sinkParts(s, se, occupancy) }));
      const c = runChain(sinks, Q, season, cold[season]);
      let used = sum(c.stages, x => x.used), remaining = c.remaining;
      const demand = sum(c.stages, x => x.demand);
      // 蓄热罐
      const dhwUsed = sum(c.stages, x => sum(x.parts.filter(p => p.rule === 'dhw'), p => p.used));
      const tankKWh = sum(n.stations, s => s.tankM3) * KWH_PER_M3K * G.tankDeltaK;
      const need = dhwUsed * G.tankCoverDays;
      const tankLoss = need > 0 ? dhwUsed * G.tankNoStorageShare * (1 - Math.min(1, tankKWh / need)) : 0;
      used -= tankLoss; remaining += tankLoss;
      // 热泵：从回水再抽热，提温补热水缺口
      const hpKW = sum(n.stations, s => s.hpKW);
      const dhwDemand = sum(c.stages, x => sum(x.parts.filter(p => p.rule === 'dhw'), p => p.demand));
      const dhwGap = Math.max(0, dhwDemand - (dhwUsed - tankLoss));
      const hpDelivered = Math.min(hpKW * 24, dhwGap, remaining * G.hpCop / (G.hpCop - 1));
      remaining -= hpDelivered * (G.hpCop - 1) / G.hpCop;
      const hpElec = hpDelivered / G.hpCop;
      used += hpDelivered;
      // 跨季储热
      const chargeKW = sum(btesItems.filter(b => b.network === n.id), b => b.chargeKW);
      const toStore = season !== 'winter' ? Math.min(remaining, chargeKW * 24) : 0;
      remaining -= toStore;
      const deficitBefore = Math.max(0, demand - used);
      const fromStore = season === 'winter' ? deficitBefore * (btesShare[n.id] || 0) : 0;
      used += fromStore;
      // 现有机房的热按需取：没用完的留在机房自己的冷却里，不进干冷器、不算浪费
      const exLeft = Math.min(remaining, Qex);
      remaining -= exLeft;
      const exDrawn = Qex - exLeft;
      const exElec = exDrawn / G.hpCop;
      // 干冷器：新算力的热用不完要排掉，排不动就降频
      const coolerKW = sum(n.stations, s => s.coolerKW);
      const allowed = coolerKW * 24 / G.coolerPeakFactor;
      const shortHeat = Math.max(0, remaining - allowed);
      const rejected = remaining - shortHeat;
      const throttle = Qnew > 0 ? shortHeat / Qnew : 0;
      const itKWh = sum(n.stations, s => s.itEffKW) * G.loadFactor * 24;
      out.itKWh += itKWh * (1 - throttle); out.lostItKWh += itKWh * throttle + sum(n.stations, s => (s.itKW - s.itEffKW)) * G.loadFactor * 24;
      out.hpElecKWh += hpElec + exElec;
      out.nets[n.id] = { Q, Qnew, Qex, exDrawn, recovered: Qnew - shortHeat + exDrawn, chain: c, stages: c.stages, demand, used, direct: used - hpDelivered - fromStore, tankLoss, tankKWh,
        hp: { kw: hpKW, delivered: hpDelivered, elec: hpElec }, btes: { chargeKW, toStore, fromStore }, deficit: Math.max(0, demand - used),
        cooler: { kw: coolerKW, needKW: remaining / 24 * G.coolerPeakFactor, shortHeat, throttle }, rejected, tret: c.tret };
    }
    // 光伏与储能（新建站自带箱变）
    for (const s of stations) {
      out.pvKWh += s.pvKwp * G.pvKWhPerKwpDay[season];
      if (s.capKW > 0) out.bessYuan += s.bessKwh * G.bessCyclesPerDay * G.bessEff * (P.peak - P.valley);
    }
    const nets = Object.values(out.nets), dry = Object.values(out.dry);
    out.recovered = sum(nets, x => x.recovered) + sum(dry, x => x.recovered);
    out.used = sum(nets, x => x.used); out.direct = sum(nets, x => x.direct);
    out.demand = sum(nets, x => x.demand); out.deficit = sum(nets, x => x.deficit);
    out.rejected = sum(nets, x => x.rejected) + sum(dry, x => x.rejected);
    out.toStore = sum(nets, x => x.btes.toStore); out.fromStore = sum(nets, x => x.btes.fromStore);
    out.hpDelivered = sum(nets, x => x.hp.delivered); out.tankLoss = sum(nets, x => x.tankLoss);
    out.throttle = (out.itKWh + out.lostItKWh) > 0 ? out.lostItKWh / (out.itKWh + out.lostItKWh) * 100 : 0;
    out.utilization = out.recovered > 0 ? out.direct / out.recovered * 100 : 0;
    out.coverage = out.demand > 0 ? out.used / out.demand * 100 : 0;
    return out;
  }

  // 第一遍：算每种典型日（不含冬季放热），得出全年存进地下多少、冬季缺口多少
  const weights = dayWeights();
  const pass1 = weights.map(w => ({ w, d: day(w.season, w.occupancy) }));
  const btesShare = {};
  for (const n of networks) {
    const charge = sum(pass1, ({ w, d }) => w.days * (d.nets[n.id]?.btes.toStore || 0)) * G.btesChargeEff;
    const winterDef = sum(pass1.filter(x => x.w.season === 'winter'), ({ w, d }) => w.days * (d.nets[n.id]?.deficit || 0));
    btesShare[n.id] = winterDef > 0 ? Math.min(1, charge * G.btesRecoveryEff / winterDef) : 0;
  }
  const year = weights.map(w => ({ w, d: day(w.season, w.occupancy, btesShare) }));
  const days = seasonDays.map(sd => ({ ...sd, ...day(sd.season, sd.occupancy, btesShare) }));

  const A = { recovered: 0, used: 0, direct: 0, demand: 0, deficit: 0, rejected: 0, toStore: 0, fromStore: 0, hpDelivered: 0, hpElecKWh: 0, itKWh: 0, lostItKWh: 0, pvKWh: 0, bessYuan: 0 };
  for (const { w, d } of year) for (const k of Object.keys(A)) A[k] += w.days * (d[k] || 0);
  const cards = sum(stations, s => s.cards);
  const gpuHours = cards > 0 ? (A.itKWh / Math.max(1e-9, sum(stations, s => s.itKW) * G.loadFactor)) * cards * G.loadFactor : 0;

  // 管网与投资
  const edges = new Set(), straight = [];
  let spurM = 0, connectorM = 0;
  const usedStations = new Set();
  for (const s of sinkList) {
    if (!s.route) continue;
    usedStations.add(s.station);
    if (s.user) { s.route.edges.forEach(e => edges.add(e)); spurM += s.user.spurLength; }
    else { straight.push(s.route.straight); connectorM += s.route.length; }
  }
  for (const st of heatStations) if (usedStations.has(st.id)) { connectorM += st.connector; straight.push([st.anchor, st.tapPos]); }
  // 环网：按沿路距离连成最小生成树
  const ringEdges = new Set();
  if (project.ring && heatStations.length > 1) {
    const inTree = [heatStations[0]], left = heatStations.slice(1);
    while (left.length) {
      let best = null;
      for (const a of inTree) for (const b of left) { const p = net.path(a.tap, b.tap); if (!best || p.length < best.p.length) best = { a, b, p }; }
      best.p.edges.forEach(e => ringEdges.add(e));
      inTree.push(best.b); left.splice(left.indexOf(best.b), 1);
      for (const st of [best.a, best.b]) if (!usedStations.has(st.id)) { usedStations.add(st.id); connectorM += st.connector; straight.push([st.anchor, st.tapPos]); }
    }
  }
  for (const b of btesItems) if (b.network) { const st = stations.find(s => s.id === b.station); straight.push([st.anchor, [b.item.x, b.item.y]]); connectorM += b.d; }
  const trunkM = sum([...edges].filter(e => !ringEdges.has(e)), e => net.edgeLength(e));
  const ringM = sum([...ringEdges], e => net.edgeLength(e));
  const capexItems = [];
  // 站点本身：用到了才花钱（新建站 = 箱变 + 换热站；现有机房 = 热泵接入）
  for (const st of active) {
    if (st.kind === 'new') {
      capexItems.push({ cat: 'power', label: `${st.label} 箱变 ${st.kva} kVA + 换热站`, wan: st.kva * P.transformerPerKva + P.exchanger });
      const ro = radiusOptions.find(o => o.r === st.radius);
      if (ro?.wan) capexItems.push({ cat: 'power', label: `${st.label} 站区${ro.label}到 ${ro.r} m`, wan: ro.wan });
    }
    else capexItems.push({ cat: 'compute', label: `${st.label} 现有机房接入（热泵）`, wan: P.existingAccess });
  }
  capexItems.push(...items.map(it => ({ cat: itemTypes[it.type].cat, label: itemLabel(it), wan: itemPrice(it, P), itemId: it.id })));
  const pipeM = trunkM + spurM + connectorM;
  if (pipeM > 0) capexItems.push({ cat: 'sink', label: `热网管道 ${Math.round(pipeM)} m`, wan: pipeM * P.pipePerM });
  if (ringM > 0) capexItems.push({ cat: 'storage', label: `环网干管 ${Math.round(ringM)} m`, wan: ringM * P.pipePerM * 1.5 });
  const nb = sinkList.filter(s => s.user && s.route).length;
  if (nb) capexItems.push({ cat: 'sink', label: `楼内换热接口 ×${nb}`, wan: nb * P.connection });
  const capex = sum(capexItems, i => i.wan);

  // 电与钱：同样的算力、同样送进楼的热，对照传统做法（风冷机房 PUE + 楼里热泵单独供热）
  const MWh = (kwh) => kwh / 1000;
  const projectMWh = MWh(A.itKWh * (1 + G.auxFraction) + A.hpElecKWh - A.pvKWh);
  const legacyMWh = MWh(A.itKWh * G.baselinePue + A.used / G.heatCop);
  const saveMWh = legacyMWh - projectMWh;
  const saveWan = saveMWh * 1000 * P.electricity / 1e4 + A.bessYuan / 1e4;
  const itKW = sum(stations, s => s.itKW);
  const metrics = {
    stations: stations.length, itKW, cards, peakPflops: sum(stations, s => s.fp32Pflops), gpuHours,
    recoveredMWh: MWh(A.recovered), usedMWh: MWh(A.used), directMWh: MWh(A.direct), demandMWh: MWh(A.demand), deficitMWh: MWh(A.deficit),
    rejectedMWh: MWh(A.rejected), storedMWh: MWh(A.toStore), fromStoreMWh: MWh(A.fromStore), hpMWh: MWh(A.hpDelivered), hpElecMWh: MWh(A.hpElecKWh),
    pvMWh: MWh(A.pvKWh), bessWan: A.bessYuan / 1e4,
    utilization: A.recovered > 0 ? A.direct / A.recovered * 100 : 0,
    coverage: A.demand > 0 ? A.used / A.demand * 100 : 0,
    throttle: (A.itKWh + A.lostItKWh) > 0 ? A.lostItKWh / (A.itKWh + A.lostItKWh) * 100 : 0,
    projectMWh, legacyMWh, saveMWh, saveWan, co2t: Math.max(0, saveMWh) * G.gridCO2,
    capexWan: capex, budgetWan: project.budget, budgetLeftWan: project.budget - capex,
    paybackYears: saveWan > 0 ? capex / saveWan : Infinity, sinks: sinkList.length,
  };

  const result = {
    stations, networks: networks.map(n => ({ id: n.id, label: n.label, stationIds: n.stations.map(s => s.id), sinkIds: n.sinks.map(s => s.id) })),
    sinks: sinkList, sinkById, order: fullOrder, btes: btesItems, days, metrics,
    capex: { items: capexItems, total: capex, pipeM, ringM, litEdges: new Set([...edges].filter(e => !ringEdges.has(e))), ringEdges, straight },
  };
  result.issues = issuesOf(project, result);
  return result;
}

export function itemLabel(it) {
  const t = itemTypes[it.type], p = it.params || {};
  const spec = { pod: `${p.cards} 卡`, transformer: `${p.kva} kVA`, pv: `${p.kwp} kWp`, bess: `${p.kwh} kWh`, tank: `${p.m3} m³`, heatpump: `${p.kw} kW`,
    cooler: `${p.kw} kW`, greenhouse: `${p.m2} m²`, btes: `${p.holes} 孔` }[it.type];
  return `${t.name}${spec ? ` ${spec}` : ''}`;
}

function issuesOf(project, r) {
  const out = [];
  for (const s of r.stations) {
    if (s.overload) out.push({ level: 'bad', station: s.id, text: `${s.label} 供电不够：算力舱要 ${Math.round(s.loadKW)} kW，${s.kva} kVA 的箱变只供得上 ${Math.round(s.capKW)} kW，多出来的算力开不了。点站名牌，把箱变换大一档。` });
    const linked = r.sinks.filter(x => x.station === s.id).length;
    if (s.kind === 'new' && s.itKW === 0 && linked) out.push({ level: 'warn', station: s.id, text: `${s.label} 连了 ${linked} 栋楼，但站里还没有算力舱，没有热可送。拖一个算力舱进它的虚线圈。` });
  }
  const hot = r.days.filter(d => d.throttle > 0.5).sort((a, b) => b.throttle - a.throttle);
  if (hot.length) out.push({ level: 'bad', text: `${hot.map(d => d.label).join('、')}热太多、没地方排，算力只能降频（最多少开 ${hot[0].throttle.toFixed(0)}%）。给站里加干冷器，或者多连几栋楼。` });
  for (const n of r.networks) {
    const d = r.days.find(x => x.id === 'shoulderTerm')?.nets[n.id];
    const cold = d?.stages.filter(s => s.demand > 0 && s.reach < s.demand * 0.5 && s.parts.some(p => p.rule !== 'dhw'));
    if (cold?.length) out.push({ level: 'info', text: `${n.label}：${cold.slice(0, 3).map(s => s.name).join('、')}${cold.length > 3 ? ' 等' : ''} 排在串联后段，水温不够，用不上多少热。试试把它们往前挪。` });
  }
  const sv = r.days.find(d => d.id === 'summerVacation');
  if (sv && sv.recovered > 0 && sv.utilization < 40) out.push({ level: 'info', text: `暑假只用掉 ${sv.utilization.toFixed(0)}% 的回收热，其余靠干冷器排掉或存进地下。` });
  for (const b of r.btes) if (!b.network) out.push({ level: 'warn', text: `跨季储热离最近的换热站 ${Number.isFinite(b.d) ? Math.round(b.d) + ' m' : '太远'}，接不上（要 ${G.btesReach} m 以内）。` });
  if (r.metrics.budgetLeftWan < 0) out.push({ level: 'bad', text: `超出预算 ${Math.round(-r.metrics.budgetLeftWan)} 万元。` });
  return out;
}
