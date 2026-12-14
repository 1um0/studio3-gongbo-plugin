/**
 * 沙盘组件库：左侧可以拖到地图上的设备，以及情景单价与假设。
 * 所有价格、容量都是情景值（不是报价、不是设计值），玩家可以在「假设与单价」里改。
 * GPU 卡本身不计入预算：项目只建能源基础设施。
 */
import { gpuCatalog, DEFAULT_GPU, gpuScenarioAssumptions } from '../gpu-catalog.js';

export { gpuCatalog, DEFAULT_GPU };

/** 分类与颜色（和首页一致）。 */
export const categories = Object.freeze([
  { id: 'compute', name: '算力', color: 'var(--violet)' },
  { id: 'power', name: '光伏与储能', color: 'var(--elec)' },
  { id: 'exchange', name: '换热与蓄热', color: 'var(--amber)' },
  { id: 'cooler', name: '散热兜底', color: 'var(--sky)' },
  { id: 'sink', name: '热用户', color: 'var(--green)' },
  { id: 'storage', name: '跨季储热', color: 'var(--steel)' },
]);

/**
 * 组件类型。model = 首页 3D 模型里用作外观的对象名；params = 可调参数及选项。
 * role：source 热源 · power 供电 · station 站内设备 · sink 热用户（不参与成站） · storage 跨季储热
 */
export const itemTypes = Object.freeze({
  pod: { cat: 'compute', role: 'source', name: '液冷算力舱', sub: '40 尺温水液冷舱，出水约 45℃', model: 'datacenter.A',
    params: { gpu: { label: 'GPU 型号', options: gpuCatalog.map(g => g.id), default: DEFAULT_GPU },
      cards: { label: '每舱卡数', options: [128, 256, 384, 480], default: 256 } } },
  pv: { cat: 'power', role: 'power', name: '光伏阵列', sub: '白天发电，抵掉一部分电网用电', model: 'pv.B',
    params: { kwp: { label: '装机', unit: 'kWp', options: [100, 200, 500], default: 200 } } },
  bess: { cat: 'power', role: 'power', name: '储能柜', sub: '谷时充电、峰时放电，赚峰谷电价差', model: 'bess.A',
    params: { kwh: { label: '容量', unit: 'kWh', options: [200, 500, 1000], default: 500 } } },
  tank: { cat: 'exchange', role: 'station', name: '蓄热罐', sub: '把夜里的热挪到早晚洗澡高峰', model: 'buffer_tank.A',
    params: { m3: { label: '容积', unit: 'm³', options: [50, 100, 200], default: 100 } } },
  heatpump: { cat: 'exchange', role: 'station', name: '热泵提温', sub: '从回水里再抽热、提到 60℃ 补热水缺口，要耗电', model: 'heatpump.A',
    params: { kw: { label: '制热', unit: 'kW', options: [100, 200, 400], default: 200 } } },
  cooler: { cat: 'cooler', role: 'station', name: '干冷器', sub: '热用不完时排到室外；不够算力就降频', model: 'cooler.A',
    params: { kw: { label: '散热', unit: 'kW', options: [100, 200, 300], default: 200 } } },
  greenhouse: { cat: 'sink', role: 'sink', name: '教学温室', sub: '最低温段热用户，20℃ 的水也能用', model: 'greenhouse.A',
    params: { m2: { label: '面积', unit: 'm²', options: [72, 144, 288], default: 144 } } },
  btes: { cat: 'storage', role: 'storage', name: '跨季储热钻孔群', sub: '非冬季把要排的热存进地下，冬天放出来', model: 'btes.',
    params: { holes: { label: '钻孔', unit: '孔', options: [100, 200, 300], default: 200 } } },
});

/**
 * 固定站点（不能移动、不能删除）。位置取自规划（site-layout.json）。
 * - new：新建液冷站，自带箱变和换热站；算力舱、干冷器等放进它的虚线圈。
 * - existing：现有机房（风冷），自带约 150 kW 算力（假设，待核实），靠热泵把余热提到 45℃ 供出去。
 */
export const siteDefs = Object.freeze([
  { id: 'A', kind: 'new', short: '工博A', name: '工博A · 生活区站', center: [16, -8], anchor: [0, 9.75], radius: 70, fixed: [[33, -30.5, 9], [0, 9.75, 7]], desc: '秋谷苑东侧湖边，靠近友园宿舍和二食堂' },
  { id: 'B', kind: 'new', short: '工博B', name: '工博B · 南区站', center: [-52, -515], anchor: [-68, -491], radius: 70, fixed: [[-35, -531.5, 9], [-68, -491.25, 7]], desc: '友园南区、朋园、济人楼一带' },
  { id: 'C', kind: 'new', short: '工博C', name: '工博C · 学院区站', center: [-708, -105], anchor: [-724, -81], radius: 70, fixed: [[-691, -121.5, 9], [-724, -81.25, 7]], desc: '通达馆、智信馆、开物馆等学院楼群' },
  { id: 'D', kind: 'existing', short: '工博D', name: '工博D · 济事楼机房', center: [-333.1, -663.9], anchor: [-333.1, -663.9], radius: 30, kw: 150, desc: '济事楼（软件学院）现有机房 / GPU 实验室' },
  { id: 'E', kind: 'existing', short: '工博E', name: '工博E · 智信馆机房', center: [-473.4, 25.9], anchor: [-473.4, 25.9], radius: 30, kw: 150, desc: '智信馆（电子与信息工程学院）现有机房 / GPU 实验室' },
]);
export const siteById = Object.fromEntries(siteDefs.map(s => [s.id, s]));
/** 新建站的箱变容量档位（在站点面板里选）。 */
export const kvaOptions = Object.freeze([630, 1000, 1600, 2500]);
/** 站区范围（虚线圈半径）：扩大要多做场地平整和站内管线（情景价）。 */
export const radiusOptions = Object.freeze([
  { r: 70, wan: 0, label: '标准' },
  { r: 100, wan: 15, label: '扩大' },
  { r: 130, wan: 35, label: '大站区' },
]);
export const CUSTOM_SITE_IDS = 'FGHJKLMNPQ'.split('');

/**
 * 当前项目里的全部站点：固定的 A–E（A/B/C 带玩家选的范围）+ 玩家自己建的站（F、G…）。
 * 自建站和 A/B/C 一样自带箱变和换热站，可以拆。
 */
export function allSites(project) {
  const fixed = siteDefs.map(s => (s.kind === 'new' ? { ...s, radius: project?.sites?.[s.id]?.radius || radiusOptions[0].r } : s));
  const custom = (project?.customSites || []).map(c => ({
    id: c.id, kind: 'new', custom: true, short: `工博${c.id}`, name: `工博${c.id} · 自建站`,
    center: [c.x, c.y], anchor: [c.x - 8, c.y + 6], radius: c.radius || radiusOptions[0].r,
    fixed: [[c.x - 8, c.y + 6, 7], [c.x + 8, c.y - 6, 9]], desc: '你自己选址建的液冷站',
  }));
  return [...fixed, ...custom];
}

export const defaultParams = (type) => Object.fromEntries(Object.entries(itemTypes[type].params).map(([k, p]) => [k, p.default]));

/** 情景单价（万元，电价为元/kWh）。 */
export const defaultPrices = Object.freeze({
  pod: 90,                 // 每个液冷舱（箱体、CDU、管路、消防，不含 GPU）
  transformerPerKva: 0.065, // 箱变 + 10 kV 接入
  pvPerKwp: 0.35,
  bessPerKwh: 0.12,
  exchanger: 35,
  tankPerM3: 0.25,
  heatpumpPerKw: 0.12,
  coolerPerKw: 0.09,
  greenhousePerM2: 0.15,
  btesPerHole: 3,
  existingAccess: 45,      // 现有机房接入：热泵 + 接口（连了楼才花）
  pipePerM: 0.12,          // 直埋预制保温管（含开挖恢复）
  connection: 5,           // 每栋楼的楼内换热接口 + 热量表
  electricity: 0.73,       // 平均电价
  peak: 0.84, valley: 0.43, // 峰谷电价（储能套利用）
});

export function itemPrice(item, P = defaultPrices) {
  const p = item.params || {};
  switch (item.type) {
    case 'pod': return P.pod;
    case 'pv': return p.kwp * P.pvPerKwp;
    case 'bess': return p.kwh * P.bessPerKwh;
    case 'tank': return p.m3 * P.tankPerM3;
    case 'heatpump': return p.kw * P.heatpumpPerKw;
    case 'cooler': return p.kw * P.coolerPerKw;
    case 'greenhouse': return p.m2 * P.greenhousePerM2;
    case 'btes': return p.holes * P.btesPerHole;
    default: return 0;
  }
}

/** 情景假设（非价格）。 */
export const gameAssumptions = Object.freeze({
  stationRadius: 80,          // 相距 80 m 以内的设备自动算一座能源站
  btesReach: 400,             // 跨季储热离站超过这个距离就接不上
  loadFactor: 0.75, recovery: 0.9, auxFraction: 0.05,
  hostKWPer4Gpu: gpuScenarioAssumptions.serverOverheadKWPerFourGPUs,
  powerFactor: 0.9,
  supplyC: 45, returnDesignC: 25,
  coolerPeakFactor: 1.3,      // 下午高温时段排热峰值 / 日均
  tankNoStorageShare: 0.3,    // 没有蓄热时，跟不上早晚高峰的热水热量比例
  tankCoverDays: 0.25, tankDeltaK: 20,
  hpCop: 4,
  existingRecovery: 0.8,      // 现有风冷机房能收回的余热比例（热泵从回风 / 冷冻水里抽）
  pvKWhPerKwpDay: { winter: 2.2, shoulder: 3.4, summer: 4.0 },   // 上海情景
  bessCyclesPerDay: 1, bessEff: 0.88,
  baselinePue: 1.35, heatCop: 3,
  btesWPerM: 40, btesDepthM: 100, btesChargeEff: 0.9, btesRecoveryEff: 0.55,
  gridCO2: 0.5703,            // t CO₂ / MWh（情景）
  pipeLossPerMeter: 0.0005, maximumPipeLoss: 0.5,
});

/**
 * 各类热用户对水温的要求（情景）：
 *   tFull 以上能满额用热，tMin 以下用不上，中间按比例；最多把水降到 tOut。
 *   热水预热：目标把自来水预热到 35℃，进水越凉能预热的越少，最低可以降到冷水温度 + 3℃。
 */
export const sinkRules = Object.freeze({
  dhw: { label: '热水预热', tMin: null, tFull: 38, tOut: null, color: 'var(--heat)' },
  space: { label: '低温采暖', tMin: 28, tFull: 36, tOut: 25, color: 'var(--peach)' },
  pool: { label: '泳池', tMin: 29, tFull: 34, tOut: 27, color: 'var(--sky)' },
  greenhouse: { label: '温室', tMin: 17, tFull: 24, tOut: 15, color: 'var(--green)' },
});

export const seasonDays = Object.freeze([
  { id: 'winterTerm', label: '冬季学期', short: '冬', season: 'winter', occupancy: 1 },
  { id: 'winterVacation', label: '寒假', short: '寒', season: 'winter', occupancy: 0.15 },
  { id: 'shoulderTerm', label: '春秋学期', short: '春秋', season: 'shoulder', occupancy: 1 },
  { id: 'summerTerm', label: '夏季学期', short: '夏', season: 'summer', occupancy: 1 },
  { id: 'summerVacation', label: '暑假', short: '暑', season: 'summer', occupancy: 0.15 },
]);

export function gpuById(id) {
  return gpuCatalog.find(g => g.id === id) || gpuCatalog.find(g => g.id === DEFAULT_GPU);
}

/** 单个液冷舱 IT 功率（kW）：板卡功耗上限 + 主机开销。 */
export function podItKW(gpuId, cards) {
  return cards * gpuById(gpuId).tdpW / 1000 + Math.ceil(cards / 4) * gameAssumptions.hostKWPer4Gpu;
}
