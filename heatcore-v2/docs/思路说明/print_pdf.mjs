// node print_pdf.mjs <html 绝对路径> <pdf 输出路径>
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const [src, out] = process.argv.slice(2);
const port = 9333 + Math.floor(Math.random() * 300);
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${port}`, '--no-first-run', `--user-data-dir=${process.cwd()}/.cdp-profile`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let ver; for (let i = 0; i < 50 && !ver; i++) { try { ver = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); } catch { await sleep(200); } }
const ws = new WebSocket(ver.find(t => t.type === 'page').webSocketDebuggerUrl); await new Promise(r => ws.addEventListener('open', r));
let id = 0; const pending = new Map();
ws.addEventListener('message', (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result || m.error); pending.delete(m.id); } });
const send = (method, params = {}) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result?.value;
await send('Page.enable');
await send('Page.navigate', { url: 'file://' + encodeURI(src) });
for (let t = 0; t < 80; t++) { if (await ev(`document.readyState === 'complete' && [...document.images].every(i => i.complete)`)) break; await sleep(250); }
const broken = await ev(`[...document.images].filter(i => !i.naturalWidth).map(i => i.getAttribute('src'))`);
console.log('broken images', JSON.stringify(broken));
await sleep(500);
const r = await send('Page.printToPDF', { preferCSSPageSize: true, printBackground: true, displayHeaderFooter: true,
  headerTemplate: '<div></div>',
  footerTemplate: '<div style="width:100%;font-size:7.5px;color:#9aa0a6;font-family:PingFang SC;padding:0 16mm;display:flex;justify-content:space-between"><span>工博热芯 · 网站与内容思路全记录</span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>' });
writeFileSync(out, Buffer.from(r.data, 'base64'));
console.log('pdf written');
ws.close(); chrome.kill(); process.exit(0);
