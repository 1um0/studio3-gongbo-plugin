import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildNetwork, buildSite } from '../src/game/network.js';
import { evaluate } from '../src/game/engine.js';
import { newProject, apply, exampleProject } from '../src/game/state.js';

const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url)));
const layout = read('../public/assets/principle/site-layout.json');
const geo = read('../public/data/campus.geojson');
const net = buildNetwork(layout);
const site = buildSite(geo, layout.origin);

function build(actions, { budget = 5000, withSite = false } = {}) {
  let p = newProject({ budget });
  for (const a of actions) {
    const r = apply(p, a, { net, site: withSite ? site : null });
    assert.ok(r.ok, `${JSON.stringify(a)} → ${r.reason}`);
    p = r.project;
  }
  return p;
}
const add = (itemType, x, y) => ({ type: 'addItem', itemType, x, y });
const users = (station, kind, n) => net.users.filter(u => u.station === station && u.kind === kind).sort((a, b) => a.roadDistance - b.roadDistance).slice(0, n);
const st = (r, id) => r.stations.find(s => s.id === id);
const aStation = [add('pod', 10, -24), add('cooler', 24, -44)];

test('管网连通：每栋楼都能沿道路走到', () => {
  const tap = net.nearest([16, -8]).key;
  for (const u of net.users) assert.ok(Number.isFinite(net.routeToUser(tap, u).length), u.name);
});

test('固定站点：一开始就有 A/B/C 新建站和 D/E 现有机房', () => {
  const r = evaluate(newProject(), net);
  assert.deepEqual(r.stations.map(s => s.id), ['A', 'B', 'C', 'D', 'E']);
  assert.equal(r.metrics.capexWan, 0);            // 没用到的站不花钱
  assert.ok(r.stations.every(s => s.hasExchanger));
});

test('示例方案：工博A + 8 栋楼 + 温室，指标在合理范围', () => {
  const r = evaluate(exampleProject(net), net);
  assert.ok(st(r, 'A').itKW > 0 && st(r, 'A').active);
  assert.equal(r.sinks.length, 9);
  for (const d of r.days) {
    assert.ok(d.utilization >= 0 && d.utilization <= 100.01, `${d.label} ${d.utilization}`);
    assert.ok(d.coverage >= 0 && d.coverage <= 100.01, `${d.label} ${d.coverage}`);
  }
  assert.ok(r.metrics.saveWan > 0);
});

test('放置：算力舱只能放进站点虚线圈；不能压楼、压水、压站点自带设备；温室可以放空地', () => {
  const p = newProject();
  assert.equal(apply(p, add('pod', -200, -300), { net, site }).ok, false);     // 圈外
  assert.equal(apply(p, add('pod', 10, -24), { net, site }).ok, true);
  assert.equal(apply(p, add('pod', 0, 9.75), { net, site }).ok, false);        // 压在 A 自带的换热站上
  const b = site.polys.building[0].ring, c = [b.reduce((s, q) => s + q[0], 0) / b.length, b.reduce((s, q) => s + q[1], 0) / b.length];
  assert.equal(apply(p, add('greenhouse', c[0], c[1]), { net, site }).ok, false);
  assert.equal(apply(p, add('greenhouse', -700, -40), { net, site }).ok, true);
});

test('现有机房：什么都不放，直接连楼就有热；用不完不排、不降频', () => {
  const [e1] = users('C', 'teaching', 1);
  const p = build([{ type: 'toggleSink', id: e1.id, via: 'E' }]);
  const r = evaluate(p, net);
  assert.equal(r.sinkById.get(`b:${e1.id}`).station, 'E');
  assert.ok(r.metrics.usedMWh > 0);
  assert.equal(r.metrics.throttle, 0);
  assert.ok(r.capex.items.some(i => /现有机房接入/.test(i.label)));
});

test('串联顺序会改变结果：采暖排在热水前面，春秋学期用上的热更多', () => {
  const [dorm] = users('A', 'dorm', 1), [teach] = users('A', 'teaching', 1);
  const base = build([...aStation, { type: 'toggleSink', id: dorm.id, via: 'A' }, { type: 'toggleSink', id: teach.id, via: 'A' }]);
  const run = (order) => evaluate({ ...base, order }, net).days.find(d => d.id === 'shoulderTerm');
  const teachFirst = run([`b:${teach.id}`, `b:${dorm.id}`]);
  const dormFirst = run([`b:${dorm.id}`, `b:${teach.id}`]);
  assert.ok(teachFirst.used > dormFirst.used + 1, `teach-first ${teachFirst.used} vs dorm-first ${dormFirst.used}`);
});

test('箱变：算力超出供电容量就开不满；换大一档就好了', () => {
  let p = build([add('pod', 10, -24), add('pod', 40, -5), add('pod', -15, -30), add('cooler', 24, -44)]);
  for (const pod of p.items.filter(i => i.type === 'pod')) p = apply(p, { type: 'setParam', id: pod.id, key: 'cards', value: 480 }, { net }).project;
  const before = st(evaluate(p, net), 'A');
  assert.ok(before.overload && before.itEffKW < before.itKW);
  p = apply(p, { type: 'setSiteKva', site: 'A', kva: 1000 }, { net }).project;
  assert.equal(st(evaluate(p, net), 'A').overload, false);
});

test('没有干冷器、也没连楼：热没地方排，算力降频', () => {
  const r = evaluate(build([add('pod', 10, -24)]), net);
  assert.ok(r.metrics.throttle > 0.5);
  assert.ok(r.issues.some(i => /降频/.test(i.text)));
});

test('环网把两座站并成一张网；环网不降低全年用掉的热', () => {
  const acts = [...aStation, add('pod', -52, -520), add('cooler', -30, -500),
    ...users('A', 'dorm', 3).map(u => ({ type: 'toggleSink', id: u.id, via: 'A' })), ...users('B', 'dorm', 3).map(u => ({ type: 'toggleSink', id: u.id, via: 'B' }))];
  const p = build(acts);
  const off = evaluate(p, net), on = evaluate({ ...p, ring: true }, net);
  assert.equal(off.networks.length, 2);
  assert.equal(on.networks.length, 1);
  assert.ok(on.metrics.usedMWh >= off.metrics.usedMWh - 0.01);
  assert.ok(on.capex.ringM > 0);
});

test('指定站点连楼：楼归指定的站，点的顺序就是串联顺序；不指定时接最近的有热源的站', () => {
  const [u1, u2] = users('A', 'dorm', 2);
  let p = build([...aStation]);
  for (const u of [u2, u1]) p = apply(p, { type: 'toggleSink', id: u.id, via: 'B' }, { net }).project;
  const r = evaluate(p, net);
  assert.equal(r.sinkById.get(`b:${u1.id}`).station, 'B');
  assert.deepEqual(r.order, [`b:${u2.id}`, `b:${u1.id}`]);
  const u3 = users('A', 'dorm', 3)[2];
  const q = apply(p, { type: 'toggleSink', id: u3.id }, { net }).project;
  assert.equal(evaluate(q, net).sinkById.get(`b:${u3.id}`).station, 'A');
});

test("自建站点：空地上建一座新站，设备可以放进它的圈里；拆站时设备一起拆", () => {
  let p = newProject();
  // 在 C 站附近找一块能建站、旁边也能放算力舱的空地
  let spot = null;
  for (let x = -760; x <= -560 && !spot; x += 10) for (let y = -260; y <= -160 && !spot; y += 10) {
    const r = apply(p, { type: "addSite", x, y }, { net, site });
    if (r.ok && apply(r.project, add("pod", x + 25, y - 25), { net, site }).ok) spot = [x, y, r.project];
  }
  assert.ok(spot, "找不到空地");
  p = spot[2];
  assert.equal(p.customSites[0].id, "F");
  p = apply(p, add("pod", spot[0] + 25, spot[1] - 25), { net, site }).project;
  const r = evaluate(p, net);
  const f = r.stations.find(s => s.id === "F");
  assert.ok(f && f.itKW > 0 && f.kind === "new");
  assert.equal(apply(p, { type: "addSite", x: 20, y: -10 }, { net, site }).ok, false);   // 离 A 太近
  const q = apply(p, { type: "removeSite", site: "F" }, { net }).project;
  assert.equal(q.items.length, 0);
  assert.equal(apply(p, { type: "removeSite", site: "A" }, { net }).ok, false);           // 固定站点不能拆
});

test("扩大站区：圈外放不下的设备，扩到 100 m 以后就能放；扩大要花钱", () => {
  let p = newProject();
  assert.equal(apply(p, add("pod", 16 + 85, -8), { net }).ok, false);
  p = apply(p, { type: "setSiteRadius", site: "A", r: 100 }, { net }).project;
  const r = apply(p, add("pod", 16 + 85, -8), { net });
  assert.ok(r.ok, r.reason);
  assert.ok(evaluate(r.project, net).capex.items.some(i => /站区扩大/.test(i.label)));
});
