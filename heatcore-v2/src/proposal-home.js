import '@fontsource/ibm-plex-mono/latin-500.css';
import '@fontsource/ibm-plex-mono/latin-600.css';
import './proposal-home.css';
import { mountCampus } from './proposal-campus.js';
import { mountExhibits } from './proposal-exhibits.js';
import {
  calculateScenario, GPU_OPTIONS, PROFILE_OPTIONS, WEATHER_OPTIONS, HEAT_OPTIONS, MODEL_ASSUMPTIONS,
} from './proposal-model.js';

const get = (id) => document.getElementById(id);
const set = (id, content) => { get(id).textContent = content; };
const number = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 0 });
const fixed = (value, digits = 2) => (Math.abs(value) < 0.5 * 10 ** -digits ? 0 : value).toFixed(digits);

const systemModules = {
  power: ['能源 · 供配电与计量', '为计算设备与热管理供电，分别记录各部分耗电。光伏和储能按场地与负载选配。'],
  compute: ['工博热芯 · 本地算力', '以互动展项或教学任务确定算力规模。算力节点可联网分工，运行产生的热量通过换热接口就近利用。'],
  heat: ['热能 · 换热与调节', '按附近热端的温度和使用时段匹配热量。热端停用或温度不匹配时，设备通过独立回路排热。'],
  grow: ['农业 · 教学种植', '在供热温度和时段匹配时，种植床或小型温室接收低温热，并为观众提供可观察的生态展项。'],
};
const systemButtons = [...document.querySelectorAll('[data-system]')];
for (const button of systemButtons) {
  button.addEventListener('click', () => {
    const [title, description] = systemModules[button.dataset.system];
    for (const peer of systemButtons) peer.setAttribute('aria-pressed', String(peer === button));
    set('system-name', title);
    set('system-copy', description);
  });
}

const menu = get('menu');
const nav = get('nav');
const links = [...nav.querySelectorAll('a')];
function setMenu(open) {
  menu.setAttribute('aria-expanded', String(open));
  menu.setAttribute('aria-label', open ? '关闭菜单' : '打开菜单');
  nav.classList.toggle('is-open', open);
}
menu.addEventListener('click', () => setMenu(menu.getAttribute('aria-expanded') === 'false'));
nav.addEventListener('click', (event) => {
  if (event.target.closest('a')) setMenu(false);
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && nav.classList.contains('is-open')) {
    setMenu(false);
    menu.focus();
  }
});
function markCurrentSection() {
  const current = [...links].reverse().find((link) => {
    return document.querySelector(link.hash).getBoundingClientRect().top <= 128;
  }) ?? links[0];
  for (const link of links) {
    if (link === current) link.setAttribute('aria-current', 'location');
    else link.removeAttribute('aria-current');
  }
}
window.addEventListener('scroll', markCurrentSection, { passive: true });
window.addEventListener('resize', markCurrentSection);
markCurrentSection();

mountExhibits({ modules: get('module-exhibit'), museum: get('museum-exhibit') });
const campus = mountCampus(get('campus-stage'));

const form = get('scenario-controls');
const controls = form.elements;
for (const [name, options, defaultId] of [
  ['profile', PROFILE_OPTIONS, 'inference'],
  ['gpu', GPU_OPTIONS, 'L40S'],
  ['weather', WEATHER_OPTIONS, 'cold'],
  ['heat', HEAT_OPTIONS, 'greenhouse'],
]) {
  for (const { id, label } of options) {
    controls.namedItem(name).add(new Option(label, id, id === defaultId, id === defaultId));
  }
}
const priceInput = get('scenario-price');
const comparisonMode = get('comparison-mode');
const playButton = get('play-day');
const hourInput = get('hour');
let scenario;
let timer = null;

function renderComparison(result) {
  const { sameService, sameBudget, taskUnit } = result;
  const difference = get('difference-result');
  if (comparisonMode.value === 'budget') {
    set('baseline-label', '常规散热');
    set('plugin-label', '算力插件');
    set('difference-label', '额外得到的余热');
    set('baseline-result', `${number.format(sameBudget.baselineTasks)} ${taskUnit} / ¥${sameBudget.budget}`);
    set('plugin-result', `${number.format(sameBudget.pluginTasks)} ${taskUnit} / ¥${sameBudget.budget}`);
    set('difference-result', `${fixed(sameBudget.pluginHeatKWh)} kWh 热`);
    set('comparison-note', `按每 1 元计算侧用电比较任务与可用热，包含冷却与水泵。额外用热的等效补热电费约 ¥${fixed(sameBudget.pluginHeatValue)}，补热成本在「同任务、同热服务」中计入。`);
    difference.dataset.negative = 'false';
    return;
  }

  set('baseline-label', '常规散热 ＋ 独立供热');
  set('plugin-label', '算力插件 ＋ 必要补热');
  set('difference-label', sameService.savingKWh >= 0 ? '插件节省' : '插件额外消耗');
  set('baseline-result', `${fixed(sameService.baselineKWh)} kWh / ¥${fixed(sameService.baselineCost)}`);
  set('plugin-result', `${fixed(sameService.pluginKWh)} kWh / ¥${fixed(sameService.pluginCost)}`);
  set('difference-result', `${fixed(Math.abs(sameService.savingKWh))} kWh / ¥${fixed(Math.abs(sameService.savingCost))}`);
  set('comparison-note', `两组完成相同任务并交付相同热服务。计入制冷、水泵和补热，独立供热与补热均按 COP ${MODEL_ASSUMPTIONS.heatCop} 估算。`);
  difference.dataset.negative = String(sameService.savingKWh < -0.005);
}

function readScenario() {
  const data = new FormData(form);
  const price = priceInput.valueAsNumber;
  return calculateScenario({
    hour: data.get('hour'),
    profile: data.get('profile'),
    gpu: data.get('gpu'),
    cards: data.get('cards'),
    nodes: data.get('nodes'),
    weather: data.get('weather'),
    heat: data.get('heat'),
    recovery: data.has('recovery'),
    price: priceInput.validity.valid && price > 0 ? price : MODEL_ASSUMPTIONS.price,
  });
}

function refresh() {
  const nodes = controls.namedItem('nodes');
  const oneCard = controls.namedItem('cards').value === '1';
  nodes.options[1].disabled = oneCard;
  if (oneCard) nodes.value = '1';

  scenario = readScenario();
  const result = scenario;
  const time = `${String(result.hour).padStart(2, '0')}:00`;
  hourInput.setAttribute('aria-valuetext', time);
  set('scenario-clock', time);
  set('throughput', number.format(result.throughput));
  set('throughput-unit', result.throughputUnit);
  set('grid', fixed(result.gridKW));
  set('delivered', fixed(result.deliveredHeatKW));
  set('rejected', fixed(result.rejectedHeatKW));
  const split = result.nodes === 2 ? `双节点各 ${result.nodeCards[0]} 张卡，只有节点 A 接热端。 ` : '';
  const unmet = result.unmetTaskRate > 0 ? `，尚有 ${number.format(result.unmetTaskRate)} ${result.throughputUnit}待处理` : '';
  set('config-note', `${split}模拟处理能力 ${number.format(result.capacity)} ${result.throughputUnit}${unmet}。单卡 ${result.gpuSpec.memoryGB} GB / ${result.gpuSpec.tdpW} W；IT 用电 ${fixed(result.itKW)} kW，辅机 ${fixed(result.auxKW)} kW。`);

  const target = result.heatTargetC === null ? '当前无热端'
    : result.heat === 'greenhouse' ? `棚内目标 ${result.heatTargetC} °C` : `预热目标 ${result.heatTargetC} °C`;
  set('heat-context', `室外 ${fixed(result.temperatureC, 1)} °C · ${target} · 热端需求 ${fixed(result.heatDemandKW)} kW`);
  for (const [id, value] of [
    ['heat-produced', result.heatProducedKW], ['heat-recovered', result.recoveredHeatKW],
    ['heat-use', result.deliveredHeatKW], ['heat-loss', result.pipeLossKW],
    ['heat-reject', result.rejectedHeatKW], ['heat-backup', result.backupHeatKW],
  ]) set(id, `${fixed(value)} kW`);
  for (const [id, value] of [
    ['bar-use', result.deliveredHeatKW], ['bar-loss', result.pipeLossKW], ['bar-reject', result.rejectedHeatKW],
  ]) get(id).style.width = `${value / (result.heatProducedKW || 1) * 100}%`;

  campus.update(result);
  renderComparison(result);
}

function stopPlayback() {
  if (timer !== null) window.clearInterval(timer);
  timer = null;
  playButton.setAttribute('aria-pressed', 'false');
  playButton.textContent = '播放全天';
}

form.addEventListener('input', (event) => {
  if (event.target === hourInput) stopPlayback();
  refresh();
});
form.addEventListener('submit', (event) => event.preventDefault());
form.addEventListener('reset', () => {
  stopPlayback();
  priceInput.value = String(MODEL_ASSUMPTIONS.price);
  comparisonMode.value = 'service';
  requestAnimationFrame(refresh);
});
priceInput.addEventListener('input', refresh);
priceInput.addEventListener('change', () => {
  if (!priceInput.validity.valid || !priceInput.value) {
    priceInput.value = String(MODEL_ASSUMPTIONS.price);
    refresh();
  }
});
comparisonMode.addEventListener('change', () => renderComparison(scenario));
playButton.addEventListener('click', () => {
  if (timer !== null) {
    stopPlayback();
    return;
  }
  hourInput.value = '0';
  refresh();
  playButton.setAttribute('aria-pressed', 'true');
  playButton.textContent = '暂停播放';
  timer = window.setInterval(() => {
    hourInput.value = String(hourInput.valueAsNumber + 1);
    refresh();
    if (hourInput.valueAsNumber === 23) stopPlayback();
  }, 650);
});

const parameters = MODEL_ASSUMPTIONS;
set('model-assumptions', `GPU 额定功耗来自厂商规格。任务吞吐、室外温度和逐时负载为情景假设。模型按 ${parameters.recoveryFraction * 100}% 接口回收率和 ${parameters.shortLoopEfficiency * 100}% 短距离输送效率推演，并假设换热温度匹配。设备水温、负载与距离需要实测。`);
refresh();
