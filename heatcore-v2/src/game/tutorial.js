/**
 * 新手引导：聚光灯式分步教程。第一次进沙盘自动弹出，顶栏「教程」可以随时重看。
 * 每一步照亮一个区域（其余压暗），旁边放说明卡；最后一步选「载入示例方案」或「从空白开始」。
 */
const KEY = 'heatcore.tutorial.v1';

export const tutorialSeen = () => { try { return localStorage.getItem(KEY) === 'done'; } catch { return false; } };
const markSeen = () => { try { localStorage.setItem(KEY, 'done'); } catch { /* 隐私模式：不记，下次再弹 */ } };

/**
 * ctx：{ thumbs, map, onExample, onBlank }
 * thumbs：设备 3D 缩略图（type → dataURL），没有就不显示图。
 */
export function startTutorial(ctx) {
  const img = (t) => (ctx.thumbs?.[t] ? `<img src="${ctx.thumbs[t]}" alt="" />` : '');
  const steps = [
    {
      title: '欢迎来到校园能源沙盘',
      body: `<p>GPU 算力工作时会发热，大约九成的电最后都变成了热。这个沙盘让你在<b>同济嘉定校区</b>的真实地图上，把这些热接进宿舍、食堂、教学楼和温室，看一年能省多少电。</p>
        <p class="tour-fine">所有数字都是情景测算，不是实测，也不代表已经建成。</p>`,
      art: `<div class="tour-art">${img('pod')}${img('cooler')}${img('greenhouse')}</div>`,
      next: '开始教程',
    },
    {
      target: '#stage', pad: -8, title: '① 地图上已经有 5 个站点',
      body: `<p><b class="tg new">A</b><b class="tg new">B</b><b class="tg new">C</b> 是规划好的<b>新建液冷站</b>，自带箱变和换热站，现在是空的，等你放设备。</p>
        <p><b class="tg ex">D</b><b class="tg ex">E</b> 是济事楼、智信馆的<b>现有机房</b>，自带算力，不用放东西就能供热。</p>
        <p>点<b>站名牌</b>可以看详情、换箱变容量、扩大虚线圈。</p>`,
      before: () => ctx.map?.overview(),
    },
    {
      target: '#build', title: '② 把设备拖进站点的虚线圈',
      body: `<p>从左边把<b>液冷算力舱</b>拖进 A、B 或 C 的虚线圈，它就开始运行、发热。</p>
        <p>再放一台<b>干冷器</b>：热用不完时由它排到室外，没有它算力会<b>降频</b>。</p>
        <p>想在别处建？先拖一个<b>新建站点</b>到空地上。</p>`,
      art: `<div class="tour-art sm">${img('pod')}${img('cooler')}${img('site')}</div>`,
    },
    {
      target: '.station-tag[data-site="A"]', pad: 10, title: '③ 点楼，把热送过去',
      body: `<p>直接<b>点地图上的楼</b>（宿舍、食堂、教学楼），管道会沿路从最近的站铺过去。</p>
        <p>想自己决定热水先流过谁：点站名牌上的<b class="tour-chip">＋ 连楼</b>，再<b>依次点楼</b>，点的顺序就是热水流过的顺序，点「完成」结束。</p>`,
      before: () => ctx.map?.focus(10, -10, 420),
      delay: 1300,
    },
    {
      target: '#result', title: '④ 右边看热分给了谁',
      body: `<p>45℃ 的热水按顺序流过每栋楼：<b>排在前面的先用</b>，后面只能用剩下、更凉的水。</p>
        <p>每栋楼会标出 <b class="st ok">用满</b> <b class="st part">用了 52%</b> <b class="st cold">水温低</b> <b class="st none">热用完了</b>。拖动可以调换顺序，数字马上变。</p>
        <p>往下翻是全年省电、投资回收期和提示。</p>`,
    },
    {
      target: '#map-days', pad: 6, title: '⑤ 换个季节看看',
      body: `<p>冬天热不够分，暑假学生离校、热用不完。切换<b>冬 / 寒 / 春秋 / 夏 / 暑</b>，地图和右边的数字一起变。</p>
        <p>顶栏的<b>播放一年</b>会把五个典型日依次走一遍。</p>`,
    },
    {
      title: '开始搭你的方案吧',
      body: `<p>可以先载入一个<b>示例方案</b>（工博A + 附近 8 栋楼 + 温室），在它上面改；也可以从空白开始。</p>
        <p class="tour-fine">之后想再看这个教程，点顶栏的「教程」。</p>`,
      final: true,
    },
  ];

  let i = 0;
  const root = document.createElement('div');
  root.className = 'tour';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.innerHTML = '<div class="tour-spot"></div><div class="tour-card" tabindex="-1"></div>';
  document.body.appendChild(root);
  const spot = root.querySelector('.tour-spot'), card = root.querySelector('.tour-card');

  function place() {
    const s = steps[i];
    const el = s.target ? document.querySelector(s.target) : null;
    const vw = innerWidth, vh = innerHeight;
    if (!el || el.offsetParent === null && !el.getClientRects().length) {
      spot.classList.add('none');
      card.classList.add('center');
      card.style.left = card.style.top = '';
      return;
    }
    const r = el.getBoundingClientRect(), pad = s.pad ?? 6;
    const box = { x: Math.max(4, r.left - pad), y: Math.max(4, r.top - pad), w: Math.min(vw - 8, r.width + pad * 2), h: Math.min(vh - 8, r.height + pad * 2) };
    spot.classList.remove('none');
    Object.assign(spot.style, { left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px` });
    card.classList.remove('center');
    // 说明卡放在照亮区域旁边：右 → 左 → 下 → 上 → 区域内角落
    const cw = Math.min(380, vw - 32), ch = card.offsetHeight || 260, gap = 16;
    const fits = { right: box.x + box.w + gap + cw < vw - 12, left: box.x - gap - cw > 12, below: box.y + box.h + gap + ch < vh - 12, above: box.y - gap - ch > 12 };
    let x, y;
    if (fits.right) { x = box.x + box.w + gap; y = box.y + 12; }
    else if (fits.left) { x = box.x - gap - cw; y = box.y + 12; }
    else if (fits.below) { x = box.x + 12; y = box.y + box.h + gap; }
    else if (fits.above) { x = box.x + 12; y = box.y - gap - ch; }
    else { x = box.x + box.w - cw - 20; y = box.y + 20; }
    card.style.left = `${Math.max(12, Math.min(vw - cw - 12, x))}px`;
    card.style.top = `${Math.max(12, Math.min(vh - ch - 12, y))}px`;
  }

  function render() {
    const s = steps[i];
    const dots = steps.map((_, k) => `<i class="${k === i ? 'on' : k < i ? 'done' : ''}"></i>`).join('');
    card.innerHTML = `${s.art || ''}<div class="tour-head"><span class="tour-step">${i === 0 ? '新手引导' : i === steps.length - 1 ? '准备好了' : `第 ${i} / ${steps.length - 2} 步`}</span>
        ${s.final ? '' : '<button type="button" class="tour-skip" data-skip>跳过</button>'}</div>
      <h2>${s.title}</h2><div class="tour-body">${s.body}</div>
      <div class="tour-foot"><div class="tour-dots">${dots}</div>
        ${s.final
          ? '<button type="button" class="btn btn-ghost btn-sm" data-blank>从空白开始</button><button type="button" class="btn btn-primary btn-sm" data-example>载入示例方案</button>'
          : `${i > 0 ? '<button type="button" class="btn btn-ghost btn-sm" data-prev>上一步</button>' : ''}<button type="button" class="btn btn-primary btn-sm" data-next>${s.next || '下一步'}</button>`}</div>`;
    requestAnimationFrame(place);
    card.querySelector('[data-next], [data-example]')?.focus({ preventScroll: true });
  }

  async function go(k) {
    i = Math.max(0, Math.min(steps.length - 1, k));
    const s = steps[i];
    root.classList.add('moving');
    s.before?.();
    if (s.delay) await new Promise(r => setTimeout(r, s.delay));
    root.classList.remove('moving');
    render();
  }

  function close(choice) {
    markSeen();
    removeEventListener('resize', place);
    removeEventListener('keydown', onKey, true);
    root.remove();
    if (choice === 'example') ctx.onExample?.();
    if (choice === 'blank') ctx.onBlank?.();
  }

  function onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === 'ArrowRight' || (e.key === 'Enter' && !e.target.closest('button'))) { e.preventDefault(); if (i < steps.length - 1) go(i + 1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); if (i > 0) go(i - 1); }
  }

  card.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if ('next' in b.dataset) go(i + 1);
    else if ('prev' in b.dataset) go(i - 1);
    else if ('skip' in b.dataset) close();
    else if ('example' in b.dataset) close('example');
    else if ('blank' in b.dataset) close('blank');
  });
  addEventListener('resize', place);
  addEventListener('keydown', onKey, true);
  go(0);
  return { close };
}
