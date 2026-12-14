// 给说明文档截图：node scripts/dev/doc_shots.mjs <url> <宽> <高> <缩放> <输出目录> <步骤json文件>
// 步骤：{ js?, wait?, shot?: 名字, el?: 只截这个元素（CSS 选择器）, hideTop?: 截图时隐藏顶栏 }
// 第一步之前只等 3D 载入完成（#scene-loading 隐藏，没有就等 3 秒），方便截开场动画。
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';
const [url, W = '1440', H = '900', DSF = '1.5', OUT = '_shots', STEPS_FILE = '_steps.json'] = process.argv.slice(2);
const STEPS = JSON.parse(readFileSync(STEPS_FILE, 'utf8'));
const port = 9333 + Math.floor(Math.random() * 300);
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${port}`, '--use-angle=metal', '--enable-unsafe-swiftshader', '--hide-scrollbars', `--window-size=${W},${H}`, '--no-first-run', `--user-data-dir=${process.cwd()}/.cdp-profile`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let ver; for (let i = 0; i < 50 && !ver; i++) { try { ver = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); } catch { await sleep(200); } }
const ws = new WebSocket(ver.find(t => t.type === 'page').webSocketDebuggerUrl); await new Promise(r => ws.addEventListener('open', r));
let id = 0; const pending = new Map(); const logs = [];
ws.addEventListener('message', (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result || m.error); pending.delete(m.id); }
  if (m.method === 'Runtime.exceptionThrown') logs.push('exception: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text)); });
const send = (method, params = {}) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result?.value;
await send('Runtime.enable'); await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: +W, height: +H, deviceScaleFactor: +DSF, mobile: +W < 700 });
await send('Page.navigate', { url });
for (let t = 0; t < 120; t++) { const s = await ev(`(() => { const l = document.querySelector('#scene-loading'); return document.readyState === 'complete' && (!l || l.hidden); })()`); if (s) break; await sleep(250); }
mkdirSync(OUT, { recursive: true });
for (const st of STEPS) {
  if (st.js) { const r = await ev(`(() => { try { ${st.js}; return 'ok'; } catch (e) { return 'ERR ' + e.message; } })()`); if (r !== 'ok') console.log('  step error', st.shot || st.js, r); }
  await sleep(st.wait ?? 1500);
  if (!st.shot) continue;
  if (st.hideTop) await ev(`document.querySelector('.topbar') && (document.querySelector('.topbar').style.visibility = 'hidden')`);
  let params = { format: 'jpeg', quality: 86 };
  if (st.el) {
    const r = await ev(`(() => { const e = document.querySelector(${JSON.stringify(st.el)}); if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.left + scrollX, y: b.top + scrollY, width: b.width, height: b.height }; })()`);
    if (!r) { console.log('  missing', st.el); continue; }
    params = { ...params, clip: { ...r, scale: 1 }, captureBeyondViewport: true };
  }
  const s = await send('Page.captureScreenshot', params);
  writeFileSync(`${OUT}/${st.shot}.jpg`, Buffer.from(s.data, 'base64'));
  if (st.hideTop) await ev(`document.querySelector('.topbar') && (document.querySelector('.topbar').style.visibility = '')`);
  console.log('shot', st.shot);
}
console.log('logs', JSON.stringify(logs.slice(0, 10)));
ws.close(); chrome.kill(); process.exit(0);
