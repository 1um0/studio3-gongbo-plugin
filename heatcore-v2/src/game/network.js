/**
 * 校园管网路由：沿 site-layout.json 里的道路主干（mains + ring）走最短路。
 * 能源站 → 最近的道路节点（站内接驳管）→ 沿路主干 → 楼栋支管进楼。共用的主干只算一次。
 */
const key = (p) => `${Math.round(p[0] * 10) / 10},${Math.round(p[1] * 10) / 10}`;
export const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const edgeKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);

export function polylineLength(pl) {
  let s = 0;
  for (let i = 1; i < pl.length; i++) s += dist(pl[i - 1], pl[i]);
  return s;
}

export function buildNetwork(layout) {
  const nodes = new Map();          // key -> [x, y]
  const adj = new Map();            // key -> Map(key -> length)
  const addNode = (p) => { const k = key(p); if (!nodes.has(k)) { nodes.set(k, [p[0], p[1]]); adj.set(k, new Map()); } return k; };
  const addLine = (pl) => {
    for (let i = 1; i < pl.length; i++) {
      const a = addNode(pl[i - 1]), b = addNode(pl[i]);
      if (a === b) continue;
      const w = dist(pl[i - 1], pl[i]);
      adj.get(a).set(b, w); adj.get(b).set(a, w);
    }
  };
  layout.mains.forEach(addLine);
  layout.ring.forEach(addLine);
  const nodeList = [...nodes];

  function nearest(p) {
    let best = null, bd = Infinity;
    for (const [k, q] of nodeList) { const d = dist(p, q); if (d < bd) { bd = d; best = k; } }
    return { key: best, d: bd, pos: nodes.get(best) };
  }

  // 以某个节点为起点的最短路树，按需计算并缓存
  const trees = new Map();
  function tree(src) {
    if (trees.has(src)) return trees.get(src);
    const d = new Map([[src, 0]]), prev = new Map(), done = new Set();
    const queue = [[0, src]];
    while (queue.length) {
      let bi = 0;
      for (let i = 1; i < queue.length; i++) if (queue[i][0] < queue[bi][0]) bi = i;
      const [dd, u] = queue.splice(bi, 1)[0];
      if (done.has(u)) continue;
      done.add(u);
      for (const [v, w] of adj.get(u)) {
        const nd = dd + w;
        if (nd < (d.get(v) ?? Infinity)) { d.set(v, nd); prev.set(v, u); queue.push([nd, v]); }
      }
    }
    const t = { d, prev };
    trees.set(src, t);
    return t;
  }

  /** 两个节点之间沿路的最短路：边列表 + 长度。 */
  function path(fromKey, toKey) {
    const t = tree(fromKey);
    if (!t.d.has(toKey)) return { edges: [], length: Infinity };
    const edges = [];
    let k = toKey;
    while (t.prev.has(k)) { const p = t.prev.get(k); edges.push(edgeKey(p, k)); k = p; }
    return { edges, length: t.d.get(toKey) };
  }

  const users = layout.users.map((u, i) => {
    const spur = layout.spurs[i] || [[u.x, u.y], [u.x, u.y]];
    return { ...u, index: i, spur, spurLength: polylineLength(spur), spurStart: nearest(spur[0]).key };
  });
  const userById = new Map(users.map(u => [u.id, u]));

  /** 从某个道路节点（站的接驳点）走到某栋楼。 */
  function routeToUser(tapKey, user) {
    const p = path(tapKey, user.spurStart);
    return { edges: p.edges, trunk: p.length, length: p.length + user.spurLength };
  }

  const edgeLength = (ek) => { const [a, b] = ek.split('|'); return adj.get(a)?.get(b) || 0; };
  const edgePoints = (ek) => { const [a, b] = ek.split('|'); return [nodes.get(a), nodes.get(b)]; };

  return { nodes, adj, users, userById, nearest, path, routeToUser, edgeLength, edgePoints };
}

/** 点是否在多边形内（射线法）。 */
export function inPolygon(p, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * 场地约束：由 campus.geojson 的建筑、水面、校界生成（经纬度 → 本地米，原点 = A 点位）。
 * 返回 check(x, y, r)：在不在校界内、压不压楼和水面。
 */
export function buildSite(geojson, origin) {
  const kx = 111320 * Math.cos(origin.lat * Math.PI / 180), ky = 110560;
  const toLocal = ([lon, lat]) => [(lon - origin.lon) * kx, (lat - origin.lat) * ky];
  const polys = { building: [], water: [], campus: [] };
  for (const f of geojson.features) {
    const kind = f.properties?.kind;
    if (!polys[kind] || f.geometry?.type !== 'Polygon') continue;
    const ring = f.geometry.coordinates[0].map(toLocal);
    const xs = ring.map(p => p[0]), ys = ring.map(p => p[1]);
    polys[kind].push({ ring, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], name: f.properties?.name || '' });
  }
  const hit = (list, p, pad = 0) => list.find(o => p[0] >= o.box[0] - pad && p[0] <= o.box[2] + pad && p[1] >= o.box[1] - pad && p[1] <= o.box[3] + pad && inPolygon(p, o.ring));
  /** r：设备的近似半径（米），检查中心和四周 8 个点。 */
  function check(x, y, r = 8) {
    const pts = [[x, y]];
    for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; pts.push([x + Math.cos(a) * r, y + Math.sin(a) * r]); }
    if (polys.campus.length && !polys.campus.some(c => inPolygon([x, y], c.ring))) return { ok: false, reason: '超出校园范围' };
    for (const p of pts) {
      const b = hit(polys.building, p);
      if (b) return { ok: false, reason: `压到建筑${b.name ? `「${b.name}」` : ''}` };
      if (hit(polys.water, p)) return { ok: false, reason: '压到水面' };
    }
    return { ok: true };
  }
  return { check, polys, toLocal };
}
