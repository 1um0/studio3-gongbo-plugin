/**
 * 沙盘 3D 地图：首页同一套嘉定校区白膜（public/models/campus.glb）。
 * - 原模型里规划好的能源站设备全部隐藏，地图上的设备都由玩家拖进来；外观复用首页模型里的同类设备。
 * - 热用户 = 「user.<OSM id>」，连上后按用途着色。
 * - 管道画成贴在路面上的扁平色带（埋地管线示意，不架空），带流动纹理表示热在走。
 * - 自动成站：每座站画一圈虚线框和站名标签。
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { itemTypes } from './catalog.js';

const P = (x, y, h = 0) => new THREE.Vector3(x, h, -y);           // 本地坐标（x 东、y 北，米）→ three
const BG = 0xe9eaec;
const CLAY = { clay: '#ffffff', mid: '#fafaf9', dark: '#f0f0ee', window: '#eaeef1', ground: '#f6f6f5', road: '#e8e9eb', path: '#eeeff0',
  curb: '#fcfcfc', mark: '#ffffff', pitch: '#cfe5c6', court: '#c7dbe6', track: '#e9b9a4', water: '#b9daef', heat: '#f5e2d8', trunk: '#f0c9b5',
  ret: '#f4ebe5', elec: '#cfe0ea', green: '#bcd7b0', lamp: '#fff3d6', manhole: '#a3a7aa' };
const REAL = { r_paint: ['#E3E5E2', 0, 0.4], r_panel: ['#D5D8D7', 0, 0.45], r_grey: ['#9A9FA3', 0, 0.45], r_dark: ['#3A3F44', 0, 0.5],
  r_galv: ['#A6ABAE', 0.85, 0.4], r_alu: ['#CBD0D3', 1, 0.3], r_ss: ['#C3C7CA', 0.95, 0.24], r_steel: ['#5F656A', 0.8, 0.42],
  r_concrete: ['#C2BEB6', 0, 0.92], r_joint: ['#8E8A83', 0, 0.95], r_pit: ['#6A6C6B', 0, 0.95], r_blue: ['#2B5C9C', 0, 0.34],
  r_red: ['#B3302A', 0, 0.38], r_yellow: ['#E5AE0E', 0, 0.42], r_rubber: ['#202325', 0, 0.75], r_louver: ['#7A8085', 0.4, 0.45],
  r_fin: ['#AEB8BC', 0.9, 0.34], r_roof: ['#B7BABB', 0, 0.85], r_sign: ['#F2F2EF', 0, 0.5], r_glass: ['#9FB3BC', 0.2, 0.08],
  r_gglass: ['#E6F0EE', 0, 0.04], r_dc: ['#6E5CE8', 0, 0.38], r_cool: ['#3AA3DC', 0, 0.38], r_light: ['#FFF6E0', 0, 0.3],
  r_hivis: ['#FF7A1A', 0, 0.6], r_skin: ['#C99272', 0, 0.6], r_navy: ['#2E3A4F', 0, 0.7], r_wood: ['#A9825A', 0, 0.85],
  r_carton: ['#C8A06E', 0, 0.85], r_leaf: ['#5F9E4E', 0, 0.7], r_leaf2: ['#86B85E', 0, 0.7], r_pad: ['#C9B27C', 0, 0.9],
  r_soil: ['#6E5A45', 0, 0.95], r_cone: ['#F26A1B', 0, 0.5], r_white: ['#F2F2F0', 0, 0.35], r_pv: ['#1F2D44', 0.3, 0.18], r_tire: ['#1C1D1F', 0, 0.8],
  r_bess: ['#E9EDF0', 0, 0.45], r_wall: ['#EDEBE7', 0, 0.85], r_frp: ['#DCE3E6', 0, 0.5], r_screen: ['#2B3440', 0.2, 0.3] };
const EQUIP = new Set(['power', 'switchgear', 'bess', 'pv', 'datacenter', 'exchanger', 'heatpump', 'makeup', 'buffer_tank', 'cooler', 'greenhouse',
  'btes', 'pumpstation', 'emc', 'substation', 'yard']);
const USER_TINT = { dhw: new THREE.Color('#ff9a66'), space: new THREE.Color('#ffc29e') };
const DHW = new Set(['dorm', 'canteen', 'sports']);
const CAT_HEX = { compute: '#7a5cff', power: '#2f8fd8', exchange: '#f5b301', cooler: '#5fb9e6', sink: '#2fae66', storage: '#5b7fa8' };

/** 把零散的路段（边）串成连续折线，管线画出来是一整条、不会一段一段断开。 */
function chainEdges(edgeKeys, nodes) {
  const adj = new Map();
  for (const e of edgeKeys) for (const n of e.split('|')) { if (!adj.has(n)) adj.set(n, []); adj.get(n).push(e); }
  const used = new Set(), lines = [];
  const walk = (start, first) => {
    const pts = [start];
    let cur = start, edge = first;
    while (edge && !used.has(edge)) {
      used.add(edge);
      const [a, b] = edge.split('|');
      cur = a === cur ? b : a;
      pts.push(cur);
      const list = adj.get(cur);
      edge = list.length === 2 ? list.find(x => !used.has(x)) : null;
    }
    return pts.map(k => nodes.get(k));
  };
  for (const [n, list] of adj) if (list.length !== 2) for (const e of list) if (!used.has(e)) lines.push(walk(n, e));
  for (const e of edgeKeys) if (!used.has(e)) lines.push(walk(e.split('|')[0], e));   // 闭合的环
  return lines;
}
/** Chaikin 平滑：转弯变圆（环岛一圈是圆形而不是多边形），端点不动。 */
function smooth(pts, iterations = 2) {
  let p = pts;
  for (let k = 0; k < iterations && p.length > 2; k++) {
    const closed = p.length > 3 && Math.hypot(p[0][0] - p[p.length - 1][0], p[0][1] - p[p.length - 1][1]) < 0.5;
    const q = closed ? [] : [p[0]];
    for (let i = 0; i < p.length - 1; i++) {
      const a = p[i], b = p[i + 1];
      q.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
    }
    if (closed) q.push(q[0]); else q.push(p[p.length - 1]);
    p = q;
  }
  return p;
}

export async function createMap(el, { layout, net, base = '', onPickUser, onItemDown, onHover, onPort, onPickSite, onProgress = () => {} }) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  el.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(BG);
  scene.fog = new THREE.Fog(BG, 2400, 5600);
  const env = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
  const camera = new THREE.PerspectiveCamera(32, 1, 4, 6000);
  scene.add(new THREE.HemisphereLight(0xffffff, 0xe6e6ea, 2));
  const sun = new THREE.DirectionalLight(0xfff5e6, 2.3);
  sun.castShadow = true;
  sun.shadow.mapSize.set(4096, 4096);
  sun.shadow.bias = -0.00012; sun.shadow.normalBias = 0.9;
  Object.assign(sun.shadow.camera, { left: -420, right: 420, top: 420, bottom: -420, near: 10, far: 2000 });
  scene.add(sun, sun.target);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(8000, 8000), new THREE.ShadowMaterial({ opacity: 0.11 }));
  ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);
  const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

  // ---------- 材质 ----------
  const mats = new Map();
  const matFor = (name = 'clay') => {
    if (mats.has(name)) return mats.get(name);
    let m;
    if (REAL[name]) {
      const [c, metal, rough] = REAL[name];
      m = new THREE.MeshStandardMaterial({ color: c, metalness: metal, roughness: rough, envMap: env, envMapIntensity: metal > 0.5 ? 0.9 : 0.35, side: THREE.DoubleSide });
      if (name === 'r_light') { m.emissive = new THREE.Color('#fff1c9'); m.emissiveIntensity = 0.6; }
      if (name === 'r_glass' || name === 'r_gglass') { m.transparent = true; m.opacity = name === 'r_gglass' ? 0.22 : 0.45; m.depthWrite = false; }
    } else if (name === 'glass') {
      m = new THREE.MeshStandardMaterial({ color: 0xf4f6f7, roughness: 0.15, transparent: true, opacity: 0.35, depthWrite: false });
    } else {
      m = new THREE.MeshStandardMaterial({ color: CLAY[name] || CLAY.clay, roughness: name === 'water' ? 0.35 : 0.82, metalness: 0 });
    }
    m.name = name; mats.set(name, m);
    return m;
  };
  const ghostOk = new THREE.MeshStandardMaterial({ color: 0x2fae66, transparent: true, opacity: 0.45, depthWrite: false, roughness: 1, emissive: new THREE.Color('#2fae66'), emissiveIntensity: 0.25 });
  const ghostBad = new THREE.MeshStandardMaterial({ color: 0xd9432b, transparent: true, opacity: 0.45, depthWrite: false, roughness: 1, emissive: new THREE.Color('#d9432b'), emissiveIntensity: 0.25 });

  // ---------- 载入模型 ----------
  const draco = new DRACOLoader().setDecoderPath(`${base}/draco/`);
  const loader = new GLTFLoader().setDRACOLoader(draco);
  const [gltf, inst] = await Promise.all([
    loader.loadAsync(`${base}/models/campus.glb`, e => e.total && onProgress(e.loaded / e.total)),
    fetch(`${base}/models/instances.json`).then(r => r.json()).catch(() => null),
  ]);
  const root = gltf.scene;
  scene.add(root);
  // GLTFLoader 会把名字里的 . / : 去掉（datacenter.A → datacenterA），原名在 userData.name
  const nameOf = (o) => o.userData?.name || o.name || '';
  root.traverse(o => {
    if (!o.isMesh) return;
    const list = Array.isArray(o.material) ? o.material : [o.material];
    const real = list.map(m => matFor(m?.name || 'clay'));
    o.material = Array.isArray(o.material) ? real : real[0];
    o.castShadow = !nameOf(o).startsWith('env.');
    o.receiveShadow = true;
  });

  const users = new Map();       // id -> { obj, meshes, user, base }
  const pickUsers = [];
  const pickSites = [];          // 站点自带设备：点了打开站点面板
  let pickCustom = [];           // 自建站的箱变 / 换热站
  const customGroup = new THREE.Group(); scene.add(customGroup);
  const templates = {};          // 设备外观模板：对象名 -> { obj, size }
  for (const o of [...root.children]) {
    const name = nameOf(o);
    const [kind] = name.split('.');
    if (name.startsWith('pipes.')) { o.visible = false; continue; }
    if (kind === 'user') {
      const id = name.slice(5);
      const user = net.userById.get(id);
      if (!user) continue;
      const meshes = [];
      o.traverse(m => {
        if (!m.isMesh) return;
        m.material = Array.isArray(m.material) ? m.material.map(x => x.clone()) : m.material.clone();
        m.userData.pick = { type: 'user', id };
        meshes.push(m); pickUsers.push(m);
      });
      users.set(id, { obj: o, meshes, user, base: meshes.map(m => (Array.isArray(m.material) ? m.material : [m.material]).map(x => x.color.clone())) });
      continue;
    }
    if (EQUIP.has(kind)) {
      templates[name] = o;
      // 站点自带的设备（固定，不能动）：新建站的箱变、换热站，现有机房的换热 / 热泵，各站场地
      const station = name.split('.')[1] || '';
      const fixed = ['A', 'B', 'C', 'D', 'E'].includes(station) && (kind === 'power' || kind === 'exchanger' || kind === 'yard' || (kind === 'heatpump' && (station === 'D' || station === 'E')));
      if (fixed) {
        o.visible = true;
        const view = o.clone(true);   // 模板用原对象（会被隐藏），地图上显示一份克隆
        view.traverse(m => { if (m.isMesh) { m.userData.pick = { type: 'site', id: station }; pickSites.push(m); } });
        scene.add(view);
      }
      o.visible = false;
    }
  }
  // 模板：把对象挪到原点、底面贴地，记下尺寸
  const tplCache = {};
  function template(type) {
    if (tplCache[type]) return tplCache[type];
    if (type === 'site') {   // 新建站点 = 一台箱变 + 一套换热站（和自建站在地图上的摆法一致）
      const g = new THREE.Group();
      const pw = template('_power').group.clone(true); pw.position.copy(P(8, -6));
      const ex = template('_exchanger').group.clone(true); ex.position.copy(P(-8, 6));
      g.add(pw, ex);
      tplCache.site = { group: g, size: new THREE.Vector3(30, 6, 26) };
      return tplCache.site;
    }
    const src = templates[type === '_power' ? 'power.A' : type === '_exchanger' ? 'exchanger.A' : itemTypes[type].model];
    const g = new THREE.Group();
    let size = new THREE.Vector3(10, 4, 10);
    if (src) {
      const c = src.clone(true);
      c.visible = true;
      const box = new THREE.Box3().setFromObject(c);
      const center = box.getCenter(new THREE.Vector3());
      size = box.getSize(new THREE.Vector3());
      c.position.sub(new THREE.Vector3(center.x, box.min.y, center.z));
      g.add(c);
    } else {
      const m = new THREE.Mesh(new THREE.BoxGeometry(10, 4, 10), matFor('clay'));
      m.position.y = 2; g.add(m);
    }
    tplCache[type] = { group: g, size };
    return tplCache[type];
  }

  // 树：只留几十棵，均匀分布在校园里做点缀（原始数据有上千棵，太密）
  const TREE_COUNT = 40;
  const trees = (() => {
    const all = inst?.trees || [];
    if (all.length <= TREE_COUNT) return all;
    // 按 120 m 的格子每格最多留一棵，再均匀抽到 TREE_COUNT 棵
    const seen = new Set(), spread = [];
    for (const t of all) { const k = `${Math.floor(t[0] / 120)},${Math.floor(t[1] / 120)}`; if (!seen.has(k)) { seen.add(k); spread.push(t); } }
    const step = spread.length / TREE_COUNT;
    return spread.length <= TREE_COUNT ? spread : Array.from({ length: TREE_COUNT }, (_, i) => spread[Math.floor(i * step)]);
  })();
  if (trees.length) {
    const crown = new THREE.IcosahedronGeometry(1, 1), trunk = new THREE.CylinderGeometry(0.12, 0.16, 1, 6);
    const crowns = new THREE.InstancedMesh(crown, matFor('clay'), trees.length);
    const trunks = new THREE.InstancedMesh(trunk, new THREE.MeshStandardMaterial({ color: '#f3f3f1', roughness: 0.9 }), trees.length);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3();
    trees.forEach(([x, y, , sx = 1, sz = 1], i) => {
      const r = 1.7 * sx, h = 3.4 * sz;
      m4.compose(P(x, y, h + r * 0.6), q, s.set(r, r * 0.9, r)); crowns.setMatrixAt(i, m4);
      m4.compose(P(x, y, h / 2), q, s.set(1, h, 1)); trunks.setMatrixAt(i, m4);
    });
    crowns.castShadow = trunks.castShadow = true;
    scene.add(crowns, trunks);
  }

  // ---------- 玩家放的设备 ----------
  const itemGroup = new THREE.Group(); scene.add(itemGroup);
  const itemObjs = new Map();   // id -> { obj, key }
  const pickItems = [];
  function makeItem(it) {
    const t = template(it.type);
    const obj = t.group.clone(true);
    obj.traverse(m => { if (m.isMesh) { m.userData.pick = { type: 'item', id: it.id }; m.castShadow = true; m.receiveShadow = true; } });
    return obj;
  }
  const selRing = new THREE.Mesh(new THREE.RingGeometry(1, 1.045, 96), new THREE.MeshBasicMaterial({ color: 0x111214, transparent: true, opacity: 0.55, depthWrite: false }));
  selRing.rotation.x = -Math.PI / 2; selRing.visible = false; selRing.renderOrder = 3; scene.add(selRing);

  // ---------- 管网 ----------
  const stripeTex = (baseC, dash) => {
    const c = document.createElement('canvas'); c.width = 64; c.height = 4;
    const g = c.getContext('2d');
    g.fillStyle = baseC; g.fillRect(0, 0, 64, 4);
    g.fillStyle = dash; g.fillRect(0, 0, 14, 4);
    const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  const stripe = stripeTex('#ff6a2b', '#ffd0b5');
  const ringStripe = stripeTex('#c8360a', '#ff9a6b');
  const off = { polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 };
  const pipeMat = new THREE.MeshBasicMaterial({ map: stripe, ...off });
  const ringMat = new THREE.MeshBasicMaterial({ map: ringStripe, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
  const previewMat = new THREE.MeshBasicMaterial({ color: 0xff6a2b, transparent: true, opacity: 0.45, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -5 });
  // 接头：每条管的端点 / 分叉点盖一个同色圆盘，转角和分叉处是圆滑的一体，不会露出缺口和断口
  const jointMat = new THREE.MeshBasicMaterial({ color: 0xff6a2b, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 });
  const ringJointMat = new THREE.MeshBasicMaterial({ color: 0xc8360a, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -5 });
  const PIPE_W = 3.0, RING_W = 4.2;
  const pipeGroup = new THREE.Group(); scene.add(pipeGroup);
  const previewGroup = new THREE.Group(); scene.add(previewGroup);
  const stationGroup = new THREE.Group(); scene.add(stationGroup);

  function ribbon(points, width, h = 0.35) {
    if (!points || points.length < 2) return null;
    const pos = [], uv = [], idx = [];
    let acc = 0;
    const segN = (p, q) => { const dx = q[0] - p[0], dy = q[1] - p[1], l = Math.hypot(dx, dy) || 1; return [-dy / l, dx / l]; };
    for (let i = 0; i < points.length; i++) {
      const [x, y] = points[i];
      // 斜接（miter）：取前后两段法线的角平分线，按夹角放长，转弯处宽度不变窄
      const n1 = i > 0 ? segN(points[i - 1], points[i]) : null, n2 = i < points.length - 1 ? segN(points[i], points[i + 1]) : null;
      let mx = (n1?.[0] || 0) + (n2?.[0] || 0), my = (n1?.[1] || 0) + (n2?.[1] || 0);
      const ml = Math.hypot(mx, my) || 1; mx /= ml; my /= ml;
      const ref = n1 || n2;
      const scale = Math.min(2, 1 / Math.max(0.5, mx * ref[0] + my * ref[1]));
      const nx = mx * width / 2 * scale, ny = my * width / 2 * scale;
      if (i > 0) acc += Math.hypot(x - points[i - 1][0], y - points[i - 1][1]);
      pos.push(x + nx, h, -(y + ny), x - nx, h, -(y - ny));
      uv.push(acc / 18, 0, acc / 18, 1);
      if (i > 0) { const k = i * 2; idx.push(k - 2, k - 1, k, k - 1, k + 1, k); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    return g;
  }
  /** 所有折线的端点（去重）处放一个直径 = 管宽的圆盘。 */
  function jointsOf(lines, width, h) {
    const seen = new Set(), geos = [];
    for (const pl of lines) for (const p of [pl[0], pl[pl.length - 1]]) {
      if (!p) continue;
      const k = `${Math.round(p[0] * 2)},${Math.round(p[1] * 2)}`;
      if (seen.has(k)) continue;
      seen.add(k);
      const g = new THREE.CircleGeometry(width / 2, 24);
      g.rotateX(-Math.PI / 2);
      g.translate(p[0], h, -p[1]);
      g.deleteAttribute('uv');
      geos.push(g);
    }
    return geos;
  }
  const merged = (geos, mat) => {
    const list = geos.filter(Boolean);
    if (!list.length) return null;
    const m = new THREE.Mesh(mergeGeometries(list), mat);
    m.renderOrder = 2;
    return m;
  };
  const clearGroup = (g) => { for (const c of [...g.children]) { c.geometry?.dispose(); g.remove(c); } };

  // ---------- 站名标签 ----------
  const labelLayer = document.createElement('div');
  labelLayer.className = 'map-labels';
  el.appendChild(labelLayer);
  let tags = [];   // 站名、供水口 / 回水口、楼上的串联序号：{ el, pos }
  labelLayer.addEventListener('click', (e) => {
    const b = e.target.closest('[data-link-station]');
    if (b) { onPort?.(b.dataset.linkStation); return; }
    const t = e.target.closest('[data-site]');
    if (t) onPickSite?.(t.dataset.site);
  });
  // 连管中：从供水口（或上一栋楼）到鼠标的虚线
  const rubber = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), new THREE.LineDashedMaterial({ color: 0xff6a2b, dashSize: 6, gapSize: 4, depthTest: false }));
  rubber.visible = false; rubber.renderOrder = 5; scene.add(rubber);
  let linkFrom = null;

  // ---------- 相机 ----------
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true; controls.dampingFactor = 0.08;
  controls.minDistance = 40; controls.maxDistance = 2600; controls.maxPolarAngle = THREE.MathUtils.degToRad(78);
  controls.screenSpacePanning = false;
  const AZ = THREE.MathUtils.degToRad(55);
  const view = (target, distance, elev, az = AZ) => {
    const e = THREE.MathUtils.degToRad(elev), dir = new THREE.Vector3(Math.sin(az), 0, -Math.cos(az));
    return { target: target.clone(), pos: target.clone().addScaledVector(dir, -distance * Math.cos(e)).add(new THREE.Vector3(0, distance * Math.sin(e), 0)) };
  };
  const overviewView = () => view(P(-380, -250), 1750 * Math.max(1, 1.25 / camera.aspect), 52);
  let fly = null;
  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const flyTo = (v, ms = 1300) => { fly = { from: { pos: camera.position.clone(), target: controls.target.clone() }, to: v, t0: performance.now(), ms }; };
  controls.addEventListener('start', () => { fly = null; });

  // ---------- 拾取 ----------
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), hitPt = new THREE.Vector3();
  const setRay = (cx, cy) => {
    const r = renderer.domElement.getBoundingClientRect();
    if (cx < r.left || cx > r.right || cy < r.top || cy > r.bottom) return false;
    ndc.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    return true;
  };
  const pickAt = (cx, cy) => {
    if (!setRay(cx, cy)) return null;
    const hit = ray.intersectObjects([...pickItems, ...pickUsers, ...pickSites, ...pickCustom], false).find(h => h.object.userData.pick && isVisible(h.object));
    return hit ? hit.object.userData.pick : null;
  };
  const isVisible = (o) => { for (let x = o; x; x = x.parent) if (!x.visible) return false; return true; };
  /** 屏幕坐标 → 地面上的本地坐标（米）；不在画布上返回 null。 */
  function groundAt(cx, cy) {
    if (!setRay(cx, cy)) return null;
    if (!ray.ray.intersectPlane(groundPlane, hitPt)) return null;
    return { x: hitPt.x, y: -hitPt.z };
  }

  let down = null, hover = null;
  renderer.domElement.addEventListener('pointerdown', ev => {
    if (ev.button !== 0) return;
    down = { x: ev.clientX, y: ev.clientY };
    const p = pickAt(ev.clientX, ev.clientY);
    if (p?.type === 'item') { controls.enabled = false; onItemDown?.(p.id, ev); }
  });
  addEventListener('pointerup', () => { controls.enabled = true; });
  renderer.domElement.addEventListener('pointerup', ev => {
    if (!down || Math.hypot(ev.clientX - down.x, ev.clientY - down.y) > 5) { down = null; return; }
    down = null;
    const p = pickAt(ev.clientX, ev.clientY);
    if (p?.type === 'user') onPickUser?.(p.id);
    if (p?.type === 'site') onPickSite?.(p.id);
  });
  renderer.domElement.addEventListener('pointermove', ev => {
    if (linkFrom) {
      const g = groundAt(ev.clientX, ev.clientY);
      if (g) {
        rubber.geometry.setFromPoints([P(linkFrom[0], linkFrom[1], 1.5), P(g.x, g.y, 1.5)]);
        rubber.computeLineDistances();
        rubber.visible = true;
      }
    }
    if (down || state.dragging) return;
    const p = pickAt(ev.clientX, ev.clientY);
    const key = p ? `${p.type}:${p.id}` : null;
    if (key !== hover?.key) { hover = p ? { ...p, key } : null; drawPreview(); }
    onHover?.(p, ev.clientX, ev.clientY);
    renderer.domElement.style.cursor = p ? (p.type === 'item' ? 'grab' : 'pointer') : '';
  });
  renderer.domElement.addEventListener('pointerleave', () => { hover = null; drawPreview(); onHover?.(null); });

  // ---------- 状态同步 ----------
  const state = { flow: 0.6, dragging: null, preview: null, sinks: new Set(), active: new Set() };
  let ghost = null;

  function sync({ project, result, selected, previewRoute, badges = [], linking = null, stationText = {} }) {
    state.preview = previewRoute;
    // 设备
    const seen = new Set();
    for (const it of project.items) {
      seen.add(it.id);
      const k = `${it.type}`;
      let rec = itemObjs.get(it.id);
      if (!rec || rec.key !== k) {
        if (rec) { itemGroup.remove(rec.obj); rec.meshes.forEach(m => pickItems.splice(pickItems.indexOf(m), 1)); }
        const obj = makeItem(it);
        const meshes = []; obj.traverse(m => { if (m.isMesh) meshes.push(m); });
        rec = { obj, key: k, meshes };
        pickItems.push(...meshes);
        itemGroup.add(obj);
        itemObjs.set(it.id, rec);
      }
      rec.obj.position.copy(P(it.x, it.y));
      rec.obj.rotation.y = it.rot || 0;
      rec.obj.visible = state.dragging !== it.id;
    }
    for (const [id, rec] of itemObjs) if (!seen.has(id)) { itemGroup.remove(rec.obj); rec.meshes.forEach(m => pickItems.splice(pickItems.indexOf(m), 1)); itemObjs.delete(id); }
    // 选中框
    const sel = project.items.find(i => i.id === selected);
    if (sel) {
      const t = template(sel.type);
      const r = Math.max(t.size.x, t.size.z) * 0.62 + 3;
      selRing.scale.set(r, r, 1); selRing.position.copy(P(sel.x, sel.y, 0.6)); selRing.visible = state.dragging !== sel.id;
    } else selRing.visible = false;
    // 热用户着色
    state.sinks = new Set(project.sinks);
    state.active = new Set(result.sinks.filter(s => s.user && s.route).map(s => s.user.id));
    for (const [id, u] of users) {
      const on = state.sinks.has(id), act = state.active.has(id);
      const tint = DHW.has(u.user.kind) ? USER_TINT.dhw : USER_TINT.space;
      u.meshes.forEach((m, i) => {
        (Array.isArray(m.material) ? m.material : [m.material]).forEach((mat, j) => {
          mat.color.copy(u.base[i][j]);
          if (on) mat.color.lerp(act ? tint : new THREE.Color('#e8b7ae'), act ? 0.75 : 0.6);
          mat.emissive = new THREE.Color(on && act ? '#ff6a2b' : '#000000');
          mat.emissiveIntensity = on && act ? 0.06 : 0;
        });
      });
    }
    // 管网
    clearGroup(pipeGroup);
    const lines = chainEdges([...result.capex.litEdges], net.nodes).map(pl => smooth(pl));
    // 支管从主干节点起步（原始支管起点和节点有几米偏差，直接画会错开）
    for (const s of result.sinks) if (s.user && s.route) lines.push([net.nodes.get(s.user.spurStart), ...s.user.spur].filter(Boolean));
    for (const seg of result.capex.straight) lines.push(seg);
    const pipes = merged(lines.map(pl => ribbon(pl, PIPE_W)), pipeMat);
    if (pipes) pipeGroup.add(pipes);
    const joints = merged(jointsOf(lines, PIPE_W, 0.4), jointMat);
    if (joints) pipeGroup.add(joints);
    const ringLines = chainEdges([...result.capex.ringEdges], net.nodes).map(pl => smooth(pl));
    const ring = merged(ringLines.map(pl => ribbon(pl, RING_W, 0.3)), ringMat);
    if (ring) pipeGroup.add(ring);
    const ringJoints = merged(jointsOf(ringLines, RING_W, 0.32), ringJointMat);
    if (ringJoints) pipeGroup.add(ringJoints);
    // 自建站：箱变 + 换热站模型
    for (const c of [...customGroup.children]) customGroup.remove(c);
    pickCustom = [];
    for (const st of result.stations.filter(s => s.custom)) {
      const g = template('site').group.clone(true);
      g.position.copy(P(st.center[0], st.center[1]));
      g.traverse(m => { if (m.isMesh) { m.userData.pick = { type: 'site', id: st.id }; m.castShadow = true; pickCustom.push(m); } });
      customGroup.add(g);
    }
    // 站框与标签
    clearGroup(stationGroup);
    for (const t of tags) t.el.remove();
    tags = [];
    for (const st of result.stations) {
      // 站点虚线圈：新建站 = 设备能放的范围；没用到是灰色，在用是橙色，供电不够是红色
      const r = st.radius;
      const pts = [];
      for (let i = 0; i <= 96; i++) { const a = i / 96 * Math.PI * 2; pts.push(P(st.center[0] + Math.cos(a) * r, st.center[1] + Math.sin(a) * r, 0.5)); }
      const status = st.overload ? 'bad' : st.active ? 'on' : 'idle';
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineDashedMaterial({ color: status === 'on' ? 0xff6a2b : status === 'bad' ? 0xd9432b : 0x8f9399, dashSize: 5, gapSize: 4 }));
      line.computeLineDistances();
      stationGroup.add(line);
      // 站名牌：站名 + 当天数据 + 「＋ 连楼」。点名牌打开站点面板
      const live = linking?.station === st.id;
      const b = document.createElement('div');
      b.className = `station-tag${live ? ' live' : ''}${st.kind === 'existing' ? ' existing' : ''}`; b.dataset.state = status; b.dataset.site = st.id;
      b.innerHTML = `<b>${st.id}</b><span>${stationText[st.id] || ''}</span>`
        + `<button type="button" class="link-btn-tag" data-link-station="${st.id}" title="点一下，再依次点楼：点的顺序就是热水流过的顺序">${live ? '完成' : '＋ 连楼'}</button>`;
      labelLayer.appendChild(b);
      tags.push({ el: b, pos: P(st.anchor[0], st.anchor[1], 30), station: st.id, anchor: st.anchor });
    }
    // 楼上的串联序号
    for (const bd of badges) {
      const s = document.createElement('span');
      s.className = `seq ${bd.cls || ''}`; s.style.setProperty('--c', bd.color); s.title = bd.title || '';
      s.innerHTML = `<b>${bd.n}</b>${bd.text ? `<em>${bd.text}</em>` : ''}`;
      labelLayer.appendChild(s);
      tags.push({ el: s, oy: '-50%', pos: P(bd.x, bd.y, bd.h || 26) });
    }
    drawPreview();
  }
  /** 连管模式：from = 虚线起点（供水口或上一栋楼），null 结束。 */
  function setLink(from) {
    linkFrom = from;
    if (!from) rubber.visible = false;
    renderer.domElement.classList.toggle('linking', !!from);
  }
  function portPos(stationId) {
    const t = tags.find(x => x.station === stationId);
    return t ? t.anchor : null;
  }

  function drawPreview() {
    clearGroup(previewGroup);
    if (!hover || hover.type !== 'user' || state.sinks.has(hover.id) || !state.preview) return;
    const r = state.preview(hover.id);
    if (!r) return;
    const u = net.userById.get(hover.id);
    const m = merged([...r.edges.map(e => ribbon(net.edgePoints(e), 3.4, 0.45)), ribbon(u.spur, 2.4, 0.45), r.straight ? ribbon(r.straight, 2.6, 0.45) : null], previewMat);
    if (m) previewGroup.add(m);
  }

  // ---------- 拖动时的虚影 ----------
  function showGhost(type, x, y, ok, rot = 0) {
    if (!ghost || ghost.type !== type) {
      if (ghost) scene.remove(ghost.obj);
      const obj = template(type).group.clone(true);
      obj.traverse(m => { if (m.isMesh) { m.castShadow = false; m.userData.pick = null; } });
      ghost = { type, obj, ok: null };
      scene.add(obj);
    }
    if (ghost.ok !== ok) { ghost.obj.traverse(m => { if (m.isMesh) m.material = ok ? ghostOk : ghostBad; }); ghost.ok = ok; }
    ghost.obj.position.copy(P(x, y, 0.2));
    ghost.obj.rotation.y = rot;
    ghost.obj.visible = true;
  }
  function hideGhost() { if (ghost) ghost.obj.visible = false; }

  // ---------- 渲染循环 ----------
  const size = () => {
    const w = el.clientWidth || 1, h = el.clientHeight || 1;
    renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix();
  };
  new ResizeObserver(size).observe(el);
  size();
  const ov = overviewView();
  camera.position.copy(ov.pos); controls.target.copy(ov.target);
  const tmp = new THREE.Vector3();
  let last = performance.now(), running = true;
  document.addEventListener('visibilitychange', () => { running = !document.hidden; if (running) { last = performance.now(); requestAnimationFrame(loop); } });
  function loop(now) {
    if (!running) return;
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (fly) {
      const t = Math.min(1, (now - fly.t0) / fly.ms), k = ease(t);
      camera.position.lerpVectors(fly.from.pos, fly.to.pos, k);
      controls.target.lerpVectors(fly.from.target, fly.to.target, k);
      if (t >= 1) fly = null;
    }
    controls.update();
    sun.target.position.copy(controls.target);
    sun.position.copy(controls.target).add(tmp.set(-260, 520, 180));
    const span = THREE.MathUtils.clamp(camera.position.distanceTo(controls.target) * 0.55, 160, 900);
    if (Math.abs(sun.shadow.camera.right - span) > 20) { Object.assign(sun.shadow.camera, { left: -span, right: span, top: span, bottom: -span }); sun.shadow.camera.updateProjectionMatrix(); }
    const speed = 0.25 + state.flow * 1.6;
    stripe.offset.x -= dt * speed; ringStripe.offset.x -= dt * speed * 0.8;
    const w = el.clientWidth, h = el.clientHeight;
    for (const t of tags) {
      tmp.copy(t.pos).project(camera);
      const vis = tmp.z < 1 && Math.abs(tmp.x) < 1.1 && Math.abs(tmp.y) < 1.1;
      t.el.style.transform = `translate(${(tmp.x * 0.5 + 0.5) * w}px, ${(-tmp.y * 0.5 + 0.5) * h}px) translate(-50%, ${t.oy || '-100%'})`;
      t.el.style.opacity = vis ? '' : '0';
    }
    renderer.render(scene, camera);
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);

  /** 用设备的 3D 模型渲染缩略图（透明背景 PNG），给组件库、浮层、串联链用。 */
  function thumbnails(types, w = 240, h = 180) {
    const r = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    r.setPixelRatio(2); r.setSize(w, h, false);
    r.outputColorSpace = THREE.SRGBColorSpace; r.toneMapping = THREE.NeutralToneMapping;
    const sc = new THREE.Scene();
    sc.add(new THREE.HemisphereLight(0xffffff, 0xdcdce2, 2.2));
    const key = new THREE.DirectionalLight(0xfff5e6, 2.2); key.position.set(-40, 80, 60); sc.add(key);
    const cam = new THREE.PerspectiveCamera(28, w / h, 0.1, 5000);
    // 金属材质靠环境反射提亮；反射贴图不能跨 WebGL 上下文用，给缩略图单独生成一份
    const tEnv = new THREE.PMREMGenerator(r).fromScene(new RoomEnvironment(), 0.04).texture;
    const mcache = new Map();
    const swap = (mat) => { if (!mcache.has(mat)) { const c = mat.clone(); if (c.envMap) c.envMap = tEnv; mcache.set(mat, c); } return mcache.get(mat); };
    const out = {};
    for (const type of [...types, 'site']) {
      const g = template(type).group.clone(true);
      g.traverse(m => { if (m.isMesh) m.material = Array.isArray(m.material) ? m.material.map(swap) : swap(m.material); });
      sc.add(g);
      const box = new THREE.Box3().setFromObject(g), c = box.getCenter(new THREE.Vector3()), sz = box.getSize(new THREE.Vector3());
      const radius = sz.length() / 2;
      const d = radius / Math.sin(THREE.MathUtils.degToRad(cam.fov / 2)) * 0.82;
      const dir = new THREE.Vector3(Math.sin(AZ), 0, -Math.cos(AZ)).multiplyScalar(-Math.cos(0.55)).add(new THREE.Vector3(0, Math.sin(0.55), 0)).normalize();
      cam.position.copy(c).addScaledVector(dir, d);
      cam.lookAt(c);
      r.render(sc, cam);
      out[type] = r.domElement.toDataURL('image/png');
      sc.remove(g);
    }
    mcache.forEach(m => m.dispose());
    tEnv.dispose();
    r.dispose();
    r.forceContextLoss?.();
    return out;
  }

  return {
    sync, groundAt, showGhost, hideGhost, thumbnails, setLink, portPos, pickAt,   // pickAt：调试与自动化测试用
    setDragging(id) { state.dragging = id; const rec = itemObjs.get(id); if (rec) rec.obj.visible = !id; if (!id) for (const r of itemObjs.values()) r.obj.visible = true; selRing.visible = selRing.visible && !id; },
    setControls(on) { controls.enabled = on; },
    overview() { flyTo(overviewView(), 1400); },
    focus(x, y, distance = 380) { flyTo(view(P(x, y), distance, 38), 1200); },
    setFlow(v) { state.flow = THREE.MathUtils.clamp(v, 0, 1); },
    project(x, y, h = 0) {
      tmp.copy(P(x, y, h)).project(camera);
      return { x: (tmp.x * 0.5 + 0.5) * el.clientWidth, y: (-tmp.y * 0.5 + 0.5) * el.clientHeight, visible: tmp.z < 1 };
    },
    templateSize(type) { return template(type).size; },
  };
}
