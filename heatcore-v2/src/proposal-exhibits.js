import './proposal-exhibits.css';

const parts = [
  {
    id: 'compute',
    title: '计算盒',
    detail: '根据任务量配置 1 台服务器和 1–4 张候选 GPU，比较吞吐、显存、响应时间和整机功率。计算盒可独立更换。',
    ports: '电源接口 · 以太网 · 设备匹配的冷却接口',
    color: 'var(--violet, #7a5cff)',
  },
  {
    id: 'power',
    title: '供电计量盒',
    detail: '接入场地配电，为服务器、泵与散热设备分路供电和计量。根据计算任务的连续运行要求选配 UPS。',
    ports: '交流电源 · 支路计量 · 运行监测',
    color: 'var(--elec, #2f8fd8)',
  },
  {
    id: 'thermal',
    title: '热管理盒',
    detail: '先匹配服务器冷却条件，再通过换热器把可回收热量交给二次水路。用热端停用时切换到独立排热路径。',
    ports: '供回水 · 温度与流量 · 独立排热',
    color: 'var(--heat, #ff6a2b)',
  },
  {
    id: 'buffer',
    title: '缓冲与用热',
    detail: '在机柜外接入附近的低温用热端。供热与用热有短时错峰时，比较 200–500 L 缓冲水箱的需求和可用温差。',
    ports: '二次侧供回水 · 末端计量 · 按场地选配',
    color: 'var(--green, #2fae66)',
  },
  {
    id: 'display',
    title: '公共界面',
    detail: '接收设备计量和任务数据，展示计算结果及电热去向。操作界面与检修空间分开，可随展项独立移位。',
    ports: '数据接口 · 展项终端 · 公众操作区',
    color: 'var(--sky, #5fb9e6)',
  },
];

function mountModules(host) {
  host.innerHTML = `
    <div class="px-rack-grid">
      <figure class="px-rack-figure">
        <div class="px-rack-stage" data-part="compute">
          <div class="px-stage-head">
            <span>单机柜样机 · 布置意向</span>
            <button class="btn btn-ghost px-view" type="button" aria-pressed="false">展开部件</button>
          </div>
          <div class="px-rack-art" aria-hidden="true">
            <div class="px-grid-floor"></div>
            <div class="px-service-zone">检修区</div>
            <div class="px-rack-side"></div>
            <div class="px-rack-top"></div>
            <div class="px-rack-front">
              <div class="px-rack-rail"></div>
              <div class="px-rack-tray px-compute"><i></i><i></i><i></i><i></i></div>
              <div class="px-rack-tray px-power"><i></i><i></i><i></i><i></i></div>
              <div class="px-rack-tray px-thermal"><i></i><i></i></div>
              <div class="px-rack-vent"></div>
            </div>
            <div class="px-rack-axis px-axis-depth"><span>2.4 m</span></div>
            <div class="px-rack-axis px-axis-width"><span>3.0 m</span></div>
            <div class="px-buffer-pipe"></div>
            <div class="px-buffer"><i></i></div>
            <div class="px-display"><i></i><i></i><i></i></div>
          </div>
        </div>
        <figcaption>3.0 × 2.4 m 是设备与检修区的试排边界。用热端、参观区和外置散热设施需在场地中另行排布。</figcaption>
      </figure>
      <div class="px-rack-controls">
        <div class="px-part-buttons" role="group" aria-label="选择算力插件模块">
          ${parts.map(part => `
            <button type="button" data-id="${part.id}" aria-pressed="false" style="--part-color:${part.color}">
              <i aria-hidden="true"></i>${part.title}
            </button>
          `).join('')}
        </div>
        <div class="px-part-detail" aria-live="polite" aria-atomic="true">
          <h3></h3><p></p><small></small>
        </div>
        <dl class="px-size-facts" aria-label="首轮样机研究范围">
          <div><dt>GPU 候选配置</dt><dd>1–4 张</dd></div>
          <div><dt>IT 功率比选范围</dt><dd>2–5 kW</dd></div>
        </dl>
      </div>
    </div>`;

  const stage = host.querySelector('.px-rack-stage');
  const view = host.querySelector('.px-view');
  const buttons = host.querySelectorAll('[data-id]');
  const detail = host.querySelector('.px-part-detail');

  function select(part) {
    stage.dataset.part = part.id;
    detail.querySelector('h3').textContent = part.title;
    detail.querySelector('p').textContent = part.detail;
    detail.querySelector('small').textContent = part.ports;
    buttons.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.id === part.id)));
  }

  buttons.forEach((button, index) => button.addEventListener('click', () => select(parts[index])));
  view.addEventListener('click', () => {
    const expanded = stage.classList.toggle('px-rack-expanded');
    view.setAttribute('aria-pressed', String(expanded));
    view.textContent = expanded ? '合拢部件' : '展开部件';
  });
  select(parts[0]);
}

const samples = {
  normal: [29, 31, 30, 33, 34, 36, 37, 38, 37, 39, 40, 41],
  rise: [29, 31, 30, 33, 34, 36, 42, 47, 52, 58, 61, 64],
};

const museumScenario = {
  itKW: 3,
  durationSeconds: 60,
  recoveryFraction: 0.7,
  sinkCapacityWh: 20,
};

function mountMuseum(host) {
  const { itKW, durationSeconds, recoveryFraction, sinkCapacityWh } = museumScenario;
  const itWh = itKW * durationSeconds / 3.6;
  const recoverableWh = itWh * recoveryFraction;

  host.innerHTML = `
    <div class="px-museum-grid">
      <div class="px-museum-story">
        <h3>从一台电机读懂一次计算</h3>
        <p>从工业电机的温度样本出发，提交一次分析任务。把计算结果与假设的用电、回收及排热并排展示，理解展项背后的基础设施。</p>
        <ol class="px-journey">
          <li style="--journey-color:var(--elec, #2f8fd8)"><strong>观察设备</strong><span>认识电机与运行数据</span></li>
          <li style="--journey-color:var(--violet, #7a5cff)"><strong>提交任务</strong><span>由算力节点处理样本</span></li>
          <li style="--journey-color:var(--heat, #ff6a2b)"><strong>追踪热量</strong><span>附近用热或独立排热</span></li>
        </ol>
        <div class="px-museum-transfer">
          <strong>从嘉定带入工博馆</strong>
          <p>复用经验证的模块接口、监测方法与能流展示。根据馆内展项、开放时段和实际热需求，重新配置计算设备与热端。</p>
        </div>
      </div>
      <div class="px-museum-console">
        <div class="px-console-head"><strong>电机温度分析</strong><span>模拟展项</span></div>
        <form class="px-museum-form">
          <label>样本
            <select name="sample">
              <option value="normal">平缓升温</option>
              <option value="rise">加速升温</option>
            </select>
          </label>
          <label>附近用热
            <select name="sink">
              <option value="on">种植床有热需求</option>
              <option value="off">暂无用热需求</option>
            </select>
          </label>
          <button type="submit" class="btn btn-primary">分析样本</button>
        </form>
        <div class="px-console-result" aria-live="polite" aria-atomic="true" hidden>
          <div class="px-sample">
            <div class="px-meter-head"><strong>温度样本</strong><span>℃ · 按时间排列</span></div>
            <div class="px-sample-chart" aria-hidden="true"></div>
            <small class="px-sample-summary"></small>
          </div>
          <dl class="px-exhibit-energy">
            <div><dt>IT 用电</dt><dd>${itWh} Wh</dd></div>
            <div><dt>末端用热</dt><dd data-heat></dd></div>
            <div><dt>排向环境</dt><dd data-reject></dd></div>
          </dl>
          <p class="px-console-assumption">能量算例设定 IT 功率 ${itKW} kW、运行 ${durationSeconds} 秒，回收接口最多接收 ${recoveryFraction * 100}% 的 IT 热量，有需求时种植床最多接收 ${sinkCapacityWh} Wh。样本由浏览器计算，能量为场景假设，辅助用电另计。</p>
        </div>
        <p class="px-console-empty">选择一组样本和用热状态，查看结果与热量去向。</p>
      </div>
    </div>`;

  const form = host.querySelector('form');
  const result = host.querySelector('.px-console-result');
  const chart = host.querySelector('.px-sample-chart');

  form.addEventListener('submit', event => {
    event.preventDefault();
    const values = samples[form.elements.sample.value];
    const first = values[0];
    const last = values.at(-1);
    const usefulHeat = form.elements.sink.value === 'on'
      ? Math.min(sinkCapacityWh, recoverableWh)
      : 0;
    chart.replaceChildren(...values.map(value => {
      const column = document.createElement('i');
      column.style.setProperty('--sample-height', `${value / 70 * 100}%`);
      return column;
    }));
    result.querySelector('.px-sample-summary').textContent =
      `${values.length} 个温度样本从 ${first}℃ 升至 ${last}℃，净升温 ${last - first}℃。`;
    result.querySelector('[data-heat]').textContent = `${usefulHeat} Wh`;
    result.querySelector('[data-reject]').textContent = `${itWh - usefulHeat} Wh`;
    host.querySelector('.px-console-empty').hidden = true;
    result.hidden = false;
  });
}

export function mountExhibits({ modules, museum }) {
  if (modules) mountModules(modules);
  if (museum) mountMuseum(museum);
}
