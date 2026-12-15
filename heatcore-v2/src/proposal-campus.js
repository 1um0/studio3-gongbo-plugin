import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import './proposal-campus.css';

const BASE = import.meta.env.BASE_URL;
const BACKGROUND = 0xe9edef;
const COLORS = { data: '#7a5cff', power: '#2f8fd8', heat: '#ed622a', sink: '#2fae66', cooling: '#2a8d9c' };
const GROUND_COLORS = {
  clay: '#ffffff', mid: '#fafaf9', dark: '#edeeef', window: '#e5ebef',
  road: '#dfe4e8', path: '#e6e9ec', curb: '#f5f7f8', mark: '#ffffff',
  pitch: '#d8e7d9', court: '#d9e5ed', water: '#bddbec', heat: '#fafaf9', ret: '#fafaf9',
};
const point = (x, north, h = 0) => new THREE.Vector3(x, h, -north);

// 各点基于校园底图示意。具体点位、管路与供电接入需现场确认。
const P = {
  task: point(-471, 75, 24),
  node: point(-524, 55),
  second: point(-542, 78),
  grid: point(-541, 49),
  secondGrid: point(-551, 73),
  sink: point(-511, 63),
  cooler: point(-528, 46),
  secondCooler: point(-537, 85),
};

const FLOW_SPECS = [
  { id: 'request', color: COLORS.data, points: [P.task, point(-492, 67, 25), P.node.clone().setY(1.9)], ceiling: 1 },
  { id: 'grid', color: COLORS.power, points: [P.grid, point(-532, 50, .6), P.node.clone().setY(.85)], ceiling: 3 },
  { id: 'delivery', color: COLORS.heat, points: [P.node.clone().setY(.75), point(-520, 62, .7), P.sink.clone().setY(.65)], ceiling: 1.8 },
  { id: 'reject', color: COLORS.cooling, points: [P.node.clone().setY(1.75), point(-528, 51, 2.4), P.cooler.clone().setY(.8)], ceiling: 2.4 },
  { id: 'dispatch', color: COLORS.data, points: [P.node.clone().setY(2.1), point(-532, 68, 7), P.second.clone().setY(2.1)], ceiling: 1 },
  { id: 'secondGrid', color: COLORS.power, points: [P.secondGrid.clone().setY(.75), P.second.clone().setY(.8)], ceiling: 3 },
  { id: 'secondReject', color: COLORS.cooling, points: [P.second.clone().setY(1.5), point(-540, 82, 2), P.secondCooler.clone().setY(.8)], ceiling: 2.4 },
].map(spec => ({
  ...spec,
  curve: spec.points.length === 2 ? new THREE.LineCurve3(...spec.points) : new THREE.CatmullRomCurve3(spec.points),
}));

const fmt = (value) => Number(value || 0).toFixed(2);
const flowIntensity = (r) => ({
  request: r.utilization,
  grid: r.primaryGridKW ?? r.gridKW,
  delivery: r.deliveredHeatKW,
  reject: r.primaryRejectedHeatKW ?? r.rejectedHeatKW,
  dispatch: r.nodes > 1 ? r.utilization : 0,
  secondGrid: r.nodes > 1 ? r.secondaryGridKW ?? 0 : 0,
  secondReject: r.nodes > 1 ? r.secondaryRejectedHeatKW ?? 0 : 0,
});

function addLabel(layer, role, title, color, position) {
  const element = document.createElement('div');
  element.className = 'proposal-map-label';
  element.dataset.mapLabel = role;
  element.style.setProperty('--map-accent', color);
  const name = document.createElement('b');
  name.textContent = title;
  const metric = document.createElement('span');
  element.append(name, metric);
  layer.append(element);
  return { role, position, element, name, metric };
}

function drawLabels(labels, selectedView, r, project, width, height, perspective) {
  const used = [];
  for (const label of labels) {
    const p = project(label.position);
    const eligible = selectedView === 'local' || label.role === 'node';
    const off = p.hidden || p.x < 14 || p.x > width - 14 || p.y < 63 || p.y > height - 20;
    const isDisabled = (label.role === 'sink' && r.heat === 'none') || (label.role === 'second' && r.nodes < 2);
    label.element.hidden = !eligible || off || isDisabled;
    if (label.element.hidden) continue;

    label.element.classList.toggle('far', perspective && selectedView === 'overview');
    const w = label.element.offsetWidth;
    const h = label.element.offsetHeight;
    const minY = width < 520 ? 72 : 46;
    const pull = selectedView === 'local' ? ({ node: -w / 2 - 15, sink: w / 2 + 14, task: w / 2 + 12 }[label.role] || 0) : 0;
    const x = Math.max(8, Math.min(p.x - w / 2 + pull, width - w - 8));
    let y = Math.max(minY, p.y - h - 12);
    const box = () => ({ x, y, right: x + w, bottom: y + h });
    const overlaps = (a, b) => a.x < b.right + 4 && a.right + 4 > b.x && a.y < b.bottom + 4 && a.bottom + 4 > b.y;
    const occupied = used.find(b => overlaps(box(), b));
    if (occupied) y = occupied.y - h - 6;
    if (y < minY || y + h >= p.y || used.some(b => overlaps(box(), b))) {
      label.element.hidden = true;
      continue;
    }
    used.push(box());
    label.element.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    const arrowX = Math.max(5, Math.min(p.x - x, w - 5));
    const dx = p.x - x - arrowX;
    const dy = p.y - y - h;
    label.element.style.setProperty('--pointer-x', `${Math.round(arrowX)}px`);
    label.element.style.setProperty('--pointer-length', `${Math.hypot(dx, dy)}px`);
    label.element.style.setProperty('--pointer-angle', `${Math.atan2(-dx, dy)}rad`);
  }
}

function addBlock(scene, pos, width, length, height, color) {
  const body = new THREE.Mesh(
    new THREE.BoxGeometry(width, height, length),
    new THREE.MeshStandardMaterial({ color, roughness: .55 }),
  );
  body.position.copy(pos).setY(height / 2 + .22);
  const edges = new THREE.LineSegments(
    new THREE.EdgesGeometry(body.geometry),
    new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: .75 }),
  );
  body.add(edges);
  scene.add(body);
  return body;
}

function addMarker(scene, position, color, radius) {
  const material = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: .35, depthWrite: false });
  const marker = new THREE.Mesh(new THREE.RingGeometry(radius * .87, radius, 40), material);
  marker.rotation.x = -Math.PI / 2;
  marker.position.copy(position).setY(.27);
  scene.add(marker);
  return marker;
}

function addFlow(scene, spec) {
  const tube = new THREE.Mesh(
    new THREE.TubeGeometry(spec.curve, 32, .24, 6, false),
    new THREE.MeshBasicMaterial({ color: spec.color, transparent: true, opacity: .45, depthWrite: false }),
  );
  scene.add(tube);
  const geometry = new THREE.SphereGeometry(.48, 8, 6);
  const material = new THREE.MeshBasicMaterial({ color: spec.color });
  const particles = Array.from({ length: 7 }, () => new THREE.Mesh(geometry, material));
  scene.add(...particles);
  return { ...spec, tube, particles };
}

async function create3D(canvas, assets) {
  const context = canvas.getContext('webgl2', { antialias: true, powerPreference: 'high-performance' });
  if (!context) throw new Error('WebGL2 unavailable');
  const renderer = new THREE.WebGLRenderer({ canvas, context, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.65));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.setClearColor(BACKGROUND);

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(BACKGROUND, 2000, 2900);
  scene.add(new THREE.HemisphereLight('#ffffff', '#d4dadd', 2.4));
  const light = new THREE.DirectionalLight('#fff7eb', 1.8);
  light.position.set(-300, 500, 170);
  scene.add(light);

  const camera = new THREE.PerspectiveCamera(35, 1, .6, 3500);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = .08;
  controls.enableZoom = false;
  controls.enablePan = false;
  controls.minPolarAngle = .25;
  controls.maxPolarAngle = 1.35;
  controls.rotateSpeed = .58;

  const draco = new DRACOLoader().setDecoderPath(`${BASE}draco/`).setWorkerLimit(2);
  try {
    const { scene: campus } = await new GLTFLoader().setDRACOLoader(draco).loadAsync(`${BASE}models/campus.glb`);
    const materialCache = new Map();
    for (const group of [...campus.children]) {
      if (!['campus', 'env', 'user'].includes(group.userData.hc_kind)) {
        campus.remove(group);
        continue;
      }
      group.traverse(object => {
        if (!object.isMesh) return;
        const replace = material => {
          const key = material.name;
          if (!materialCache.has(key)) {
            materialCache.set(key, new THREE.MeshStandardMaterial({
              color: GROUND_COLORS[key] || GROUND_COLORS.clay,
              roughness: .84,
              side: THREE.DoubleSide,
            }));
          }
          return materialCache.get(key);
        };
        object.material = Array.isArray(object.material) ? object.material.map(replace) : replace(object.material);
      });
    }
    scene.add(campus);
  } catch (error) {
    controls.dispose();
    renderer.dispose();
    throw error;
  } finally {
    draco.dispose();
  }

  const marker = addMarker(scene, P.node, COLORS.data, 3.9);
  const secondaryMarker = addMarker(scene, P.second, COLORS.data, 3.9);
  const sinkMarker = addMarker(scene, P.sink, COLORS.sink, 3.4);
  const node = addBlock(scene, P.node, 3, 2.4, 2.35, '#7361d3');
  const second = addBlock(scene, P.second, 3, 2.4, 2.35, '#7361d3');
  const greenhouse = addBlock(scene, P.sink, 4.4, 3.4, 2.35, '#63bd84');
  const preheat = addBlock(scene, P.sink, 2.5, 2.2, 1.9, '#63bd84');
  addBlock(scene, P.grid, 1.4, 1, 1.5, '#438bc3');
  addBlock(scene, P.cooler, 1.8, 1.4, 1.1, '#4b9eab');
  const secondGrid = addBlock(scene, P.secondGrid, 1.4, 1, 1.5, '#438bc3');
  const secondCooler = addBlock(scene, P.secondCooler, 1.8, 1.4, 1.1, '#4b9eab');
  const flows = FLOW_SPECS.map(s => addFlow(scene, s));
  const projectVector = new THREE.Vector3();
  const poses = {
    local: { target: point(-492, 62, 2), offset: [-108, 95, 91] },
    overview: { target: point(-416, -215), offset: [-1090, 1220, 910] },
  };
  let activeView = 'local';
  let sized = false;
  let cameraTransition;
  let width = 0;
  let height = 0;

  function view(name, animated) {
    activeView = name;
    const { target, offset } = poses[name];
    const fit = Math.max(1, 1.2 / camera.aspect);
    const position = new THREE.Vector3(...offset).multiplyScalar(fit).add(target);
    if (animated) {
      cameraTransition = { start: performance.now(), from: camera.position.clone(), fromTarget: controls.target.clone(), position, target };
      return;
    }
    cameraTransition = null;
    camera.position.copy(position);
    controls.target.copy(target);
    controls.update();
  }

  controls.addEventListener('start', () => { cameraTransition = null; });
  controls.addEventListener('change', assets.requestRender);

  return {
    type: '3d',
    view,
    resize(w, h) {
      width = w;
      height = h;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      if (!sized) {
        view(activeView, false);
        sized = true;
      }
    },
    render(r, time, reduce) {
      if (cameraTransition) {
        const progress = Math.min(1, (time - cameraTransition.start) / 650);
        const ease = 1 - (1 - progress) ** 3;
        camera.position.lerpVectors(cameraTransition.from, cameraTransition.position, ease);
        controls.target.lerpVectors(cameraTransition.fromTarget, cameraTransition.target, ease);
        if (progress >= 1) cameraTransition = null;
      }
      controls.enableDamping = !reduce;
      controls.update();
      if (r) {
        const intensities = flowIntensity(r);
        marker.material.opacity = .32 + .18 * r.utilization;
        second.visible = secondaryMarker.visible = secondGrid.visible = secondCooler.visible = r.nodes > 1;
        greenhouse.visible = r.heat === 'greenhouse';
        preheat.visible = r.heat === 'preheat';
        sinkMarker.visible = r.heat !== 'none';
        sinkMarker.material.opacity = r.deliveredHeatKW > 0 ? .48 : .22;
        node.material.emissive.set('#6350c4').multiplyScalar(r.utilization * .13);
        for (const flow of flows) {
          const active = intensities[flow.id] > .001;
          const ratio = Math.min(1, intensities[flow.id] / flow.ceiling);
          flow.tube.visible = active;
          flow.tube.material.opacity = .29 + ratio * .46;
          flow.particles.forEach((particle, index) => {
            particle.visible = active && activeView === 'local' && index < Math.ceil(2 + 5 * ratio);
            if (!particle.visible) return;
            const t = reduce ? 0 : time / 1000;
            const cycle = (t * (.16 + ratio * .31) + index / flow.particles.length) % 1;
            flow.curve.getPointAt(cycle, particle.position);
          });
        }
        drawLabels(assets.labels, activeView, r, v => {
          projectVector.copy(v).project(camera);
          return { x: (projectVector.x + 1) * .5 * width, y: (1 - projectVector.y) * .5 * height, hidden: Math.abs(projectVector.z) > 1 };
        }, width, height, true);
      }
      renderer.render(scene, camera);
    },
    destroy() {
      controls.dispose();
      const geometries = new Set();
      const materials = new Set();
      scene.traverse(object => {
        if (object.geometry) geometries.add(object.geometry);
        if (object.material) materials.add(object.material);
      });
      geometries.forEach(geometry => geometry.dispose());
      materials.forEach(material => material.dispose());
      renderer.dispose();
    },
  };
}

async function create2D(canvas, { labels }) {
  const g = canvas.getContext('2d');
  if (!g) throw new Error('Canvas unavailable');
  const campus = await fetch(`${BASE}data/campus.geojson`)
    .then(response => {
      if (!response.ok) throw new Error('Campus geometry unavailable');
      return response.json();
    })
    .catch(() => ({ features: [] }));
  const geometry = campus.features.filter(f => ['Polygon', 'LineString'].includes(f.geometry?.type));
  const rank = { water: 1, green: 2, road: 3, building: 4 };
  geometry.sort((a, b) => (rank[a.properties.kind] || 0) - (rank[b.properties.kind] || 0));
  const baseMap = document.createElement('canvas');
  const bg = baseMap.getContext('2d');
  let activeView = 'local';
  let width = 1;
  let height = 1;
  let scale = 1;
  let center = P.node;
  const coords = ([lon, lat]) => ({ x: (lon - 121.21385) * 95077, z: (31.28978 - lat) * 110540 });
  const project = v => ({ x: width / 2 + (v.x - center.x) * scale, y: height / 2 + (v.z - center.z) * scale });
  const styles = { building: '#fdfefe', water: '#bfdaea', green: '#dde7df', road: '#d6dde3' };
  const drawMap = () => {
    center = activeView === 'local' ? point(-493, 68) : point(-418, -273);
    scale = activeView === 'local' ? Math.min(width / 150, height / 114) : Math.min(width / 1040, height / 950);
    bg.fillStyle = '#e9edef';
    bg.fillRect(0, 0, width, height);
    for (const f of geometry) {
      const { coordinates, type } = f.geometry;
      const { kind } = f.properties;
      const vertices = type === 'Polygon' ? coordinates[0] : coordinates;
      bg.beginPath();
      vertices.forEach((vertex, index) => {
        const { x, y } = project(coords(vertex));
        if (index === 0) bg.moveTo(x, y);
        else bg.lineTo(x, y);
      });
      if (type === 'Polygon') {
        bg.closePath();
        bg.fillStyle = styles[kind] || '#e1e7eb';
        bg.fill();
        if (kind === 'building') {
          bg.strokeStyle = '#dce4ea';
          bg.lineWidth = 1;
          bg.stroke();
        }
      } else {
        bg.strokeStyle = styles[kind] || '#dde2e6';
        bg.lineWidth = Math.max(1, (f.properties.width || 2) * scale);
        bg.stroke();
      }
    }
  };

  return {
    type: '2d',
    view(name) { activeView = name; drawMap(); },
    resize(w, h) {
      width = w;
      height = h;
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = baseMap.width = Math.round(w * ratio);
      canvas.height = baseMap.height = Math.round(h * ratio);
      g.setTransform(ratio, 0, 0, ratio, 0, 0);
      bg.setTransform(ratio, 0, 0, ratio, 0, 0);
      drawMap();
    },
    render(r, time, reduce) {
      g.drawImage(baseMap, 0, 0, width, height);
      if (!r) return;
      const vals = flowIntensity(r);
      for (const flow of FLOW_SPECS) {
        if (vals[flow.id] <= .001) continue;
        const ratio = Math.min(1, vals[flow.id] / flow.ceiling);
        g.beginPath();
        flow.curve.getPoints(20).forEach((point, index) => {
          const { x, y } = project(point);
          if (index === 0) g.moveTo(x, y);
          else g.lineTo(x, y);
        });
        g.strokeStyle = flow.color;
        g.globalAlpha = .45 + .45 * ratio;
        g.lineWidth = 1.5 + ratio * 2;
        g.stroke();
        g.globalAlpha = 1;
        const count = activeView === 'local' ? Math.ceil(2 + 4 * ratio) : 0;
        for (let index = 0; index < count; index++) {
          const cycle = ((reduce ? 0 : time / 1000) * (.16 + .25 * ratio) + index / count) % 1;
          const { x, y } = project(flow.curve.getPointAt(cycle));
          g.beginPath();
          g.arc(x, y, 2.1, 0, Math.PI * 2);
          g.fillStyle = flow.color;
          g.fill();
        }
      }
      for (const [position, color, visible] of [
        [P.node, COLORS.data, true], [P.second, COLORS.data, r.nodes > 1],
        [P.grid, COLORS.power, true], [P.sink, COLORS.sink, r.heat !== 'none'],
        [P.cooler, COLORS.cooling, true], [P.secondGrid, COLORS.power, r.nodes > 1],
        [P.secondCooler, COLORS.cooling, r.nodes > 1],
      ]) {
        if (!visible) continue;
        const { x, y } = project(position);
        g.beginPath();
        g.arc(x, y, 4.5, 0, Math.PI * 2);
        g.fillStyle = color;
        g.fill();
        g.strokeStyle = '#fff';
        g.lineWidth = 1.5;
        g.stroke();
      }
      drawLabels(labels, activeView, r, project, width, height, false);
    },
    destroy() {},
  };
}

export function mountCampus(host) {
  host.classList.add('proposal-campus-map');
  host.innerHTML = `
    <p class="proposal-map-loading" role="status">正在载入嘉定校园白模</p>
    <div class="proposal-map-views" role="group" aria-label="校园地图视角">
      <button type="button" data-view="local" aria-pressed="true">实验点位</button>
      <button type="button" data-view="overview" aria-pressed="false">全校视角</button>
    </div>
    <span class="proposal-map-location">通达馆周边 · 候选点位</span>
    <div class="proposal-map-labels"></div>
    <p class="proposal-map-help">拖动旋转 <span>·</span> 设备与连线为示意</p>`;

  const labelsLayer = host.querySelector('.proposal-map-labels');
  const labels = [
    addLabel(labelsLayer, 'node', '算力样机', COLORS.data, P.node.clone().setY(2.7)),
    addLabel(labelsLayer, 'sink', '教学种植', COLORS.sink, P.sink.clone().setY(2.65)),
    addLabel(labelsLayer, 'task', '教学实验任务', COLORS.data, P.task.clone().setY(24)),
    addLabel(labelsLayer, 'second', '协同节点', COLORS.data, P.second.clone().setY(2.7)),
  ];
  const labelByRole = Object.fromEntries(labels.map(label => [label.role, label]));
  labels.forEach(label => { label.element.hidden = true; });
  const loading = host.querySelector('.proposal-map-loading');
  const help = host.querySelector('.proposal-map-help');
  const viewButtons = [...host.querySelectorAll('button[data-view]')];
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let selectedView = 'local';
  let result;
  let map;
  let renderFrame;
  let visible = false;
  let started = false;
  let removed = false;
  let canvas;

  const render = now => {
    renderFrame = 0;
    if (!visible || document.hidden || !map) return;
    map.render(result, now, motion.matches);
    if (!motion.matches) requestRender();
  };
  const requestRender = () => {
    if (!renderFrame && map && visible && !document.hidden) renderFrame = requestAnimationFrame(render);
  };
  const resize = () => {
    const rect = host.getBoundingClientRect();
    if (map && rect.width > 0 && rect.height > 0) {
      map.resize(rect.width, rect.height);
      requestRender();
    }
  };
  const insertCanvas = () => {
    const newCanvas = document.createElement('canvas');
    newCanvas.className = 'proposal-map-canvas';
    newCanvas.setAttribute('aria-hidden', 'true');
    host.prepend(newCanvas);
    return newCanvas;
  };
  const updateView = () => {
    viewButtons.forEach(b => b.setAttribute('aria-pressed', b.dataset.view === selectedView));
    map?.view(selectedView, !motion.matches);
    requestRender();
  };
  const startFallback = async () => {
    canvas?.remove();
    canvas = insertCanvas();
    map = await create2D(canvas, { labels });
    help.textContent = '平面校园底图 · 设备与连线为示意';
  };
  const start = async () => {
    if (started || removed) return;
    started = true;
    canvas = insertCanvas();
    try {
      map = await create3D(canvas, { labels, requestRender });
    } catch {
      try { await startFallback(); }
      catch {
        loading.textContent = '校园底图暂不可用，请查看旁边的工况读数。';
        viewButtons.forEach(button => { button.disabled = true; });
        return;
      }
    }
    if (removed) {
      map.destroy();
      return;
    }
    loading.hidden = true;
    resize();
    map.view(selectedView, false);
    requestRender();
    canvas.addEventListener('webglcontextlost', async event => {
      event.preventDefault();
      map?.destroy();
      map = null;
      try {
        await startFallback();
        resize();
        map.view(selectedView, false);
        requestRender();
      } catch {
        loading.hidden = false;
        loading.textContent = '校园底图暂不可用，请查看旁边的工况读数。';
      }
    }, { once: true });
  };

  viewButtons.forEach(button => button.addEventListener('click', () => {
    selectedView = button.dataset.view;
    updateView();
  }));

  const observer = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (visible) {
      start();
      requestRender();
    }
  });
  observer.observe(host);
  const sizing = new ResizeObserver(resize);
  sizing.observe(host);
  document.addEventListener('visibilitychange', requestRender);
  motion.addEventListener('change', requestRender);

  return {
    update(next) {
      result = next;
      labelByRole.node.metric.textContent = next.nodes > 1 && next.nodeCards?.[0] ? `${next.nodeCards[0]} GPU · 节点 A` : `${fmt(next.itKW)} kW IT`;
      labelByRole.sink.name.textContent = next.heat === 'preheat' ? '低温预热' : '教学种植';
      labelByRole.sink.metric.textContent = `${fmt(next.deliveredHeatKW)} kW 到达`;
      labelByRole.task.metric.textContent = `${Number(next.throughput).toLocaleString('zh-CN', { maximumFractionDigits: 1 })} ${next.throughputUnit}`;
      labelByRole.second.metric.textContent = next.nodeCards?.[1] ? `${next.nodeCards[1]} GPU · 节点 B` : '本地任务协同';
      requestRender();
    },
    destroy() {
      removed = true;
      visible = false;
      cancelAnimationFrame(renderFrame);
      observer.disconnect();
      sizing.disconnect();
      document.removeEventListener('visibilitychange', requestRender);
      motion.removeEventListener('change', requestRender);
      map?.destroy();
      host.replaceChildren();
    },
  };
}
