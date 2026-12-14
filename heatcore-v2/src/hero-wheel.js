// 首屏 3D 的滚轮规则：
// - 页面停在最顶上（整屏就是 hero）时，滚轮只给 3D 缩放用，不翻页；往下看正文用「往下看原理与节电」按钮。
// - 页面已经往下滚过（从正文往回滚、hero 只露出一部分）时，滚轮正常翻页，3D 不缩放，免得卡在半路。
// - 介绍面板内容还能往该方向滚时，让面板自己滚。
//
// 监听挂在 window 的捕获阶段：
// - 挂在 hero 上时，Chrome 只把 3D 画布当成「要等脚本」的区域，滚轮落在底部图例、工具按钮、
//   「往下看」按钮上时会先把页面滚走，事件也不可取消；
// - 捕获阶段先于 OrbitControls（它挂在画布上，空闲时总会拦下滚轮去缩放），才能在需要翻页时不让它缩放。
const hero = document.getElementById('top');

function panelCanScroll(target, deltaY) {
  const body = target.closest?.('.panel-body');
  if (!body) return false;
  const max = body.scrollHeight - body.clientHeight;
  if (max <= 1) return false;
  return deltaY < 0 ? body.scrollTop > 0 : body.scrollTop < max - 1;
}

addEventListener('wheel', (event) => {
  if (!hero || !(event.target instanceof Node) || !hero.contains(event.target)) return;
  if (event.ctrlKey) return; // 触控板捏合 / 浏览器缩放，不管
  if (window.scrollY > 1) {
    event.stopPropagation(); // 不让 3D 缩放，页面照常滚动
    return;
  }
  if (panelCanScroll(event.target, event.deltaY)) return;
  event.preventDefault(); // 不翻页；事件继续传给 3D 画布去缩放
}, { passive: false, capture: true });
