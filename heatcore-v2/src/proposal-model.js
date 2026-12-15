import { compareDaily } from './comparison.js';
import { gpuCatalog, gpuScenarioAssumptions } from './gpu-catalog.js';

// This prototype represents one hour at a selected load. Only the fields in
// gpuSpec are manufacturer specifications. The task rates and operating
// assumptions below are editable scenario inputs for the discussion prototype.
export const MODEL_ASSUMPTIONS = Object.freeze({
  scenario: true,
  sampleHours: 1,
  price: 0.85,
  heatCop: 3,
  budget: 1,
  hostIdleKW: 0.45,
  hostActiveIncrementKW: 0.40,
  gpuIdleFraction: gpuScenarioAssumptions.gpuIdleFraction,
  coolingBaseKWPerNode: 0.07,
  pumpKWPerNode: 0.08,
  recoveryFraction: 0.70,
  shortLoopEfficiency: 0.95,
  greenhouseAreaM2: 12,
  greenhouseTargetC: 18,
  greenhouseHeatLossKWPerM2K: 0.007,
  preheatTargetC: 30,
  waterSpecificHeatKWhPerKgK: 4.186 / 3600,
});

export const GPU_OPTIONS = Object.freeze([
  ['L40S', 'l40s'],
  ['A100', 'a100-80-pcie'],
  ['H100', 'h100-pcie'],
].map(([id, catalogId]) => {
  const spec = gpuCatalog.find((entry) => entry.id === catalogId);
  return Object.freeze({ id, label: spec.shortName, spec });
}));

export const PROFILE_OPTIONS = Object.freeze([
  Object.freeze({
    id: 'inference', label: '教学问答推理', unit: '次/分钟', taskUnit: '次', unitsPerHour: 60,
    detail: '假设同一模型和输入长度，以完成的问答请求数衡量服务量。',
    perCardCapacity: Object.freeze({ L40S: 24, A100: 20, H100: 34 }),
    hourlyDemand: Object.freeze([3, 2, 2, 2, 2, 3, 5, 9, 18, 31, 38, 35, 20, 27, 48, 52, 43, 28, 19, 13, 11, 8, 6, 4]),
  }),
  Object.freeze({
    id: 'vision', label: '视觉识别实验', unit: '帧/秒', taskUnit: '帧', unitsPerHour: 3600,
    detail: '假设固定输入分辨率与识别精度，以完成识别的视频帧数衡量服务量。',
    perCardCapacity: Object.freeze({ L40S: 50, A100: 46, H100: 62 }),
    hourlyDemand: Object.freeze([6, 5, 5, 5, 5, 7, 10, 18, 35, 60, 72, 86, 40, 57, 100, 115, 82, 64, 38, 28, 22, 15, 12, 8]),
  }),
]);

export const WEATHER_OPTIONS = Object.freeze([
  Object.freeze({ id: 'cold', label: '冬季低温', meanC: 5, swingC: 5, waterInletC: 8, coolingCoefficient: 0.12 }),
  Object.freeze({ id: 'mild', label: '春秋温和', meanC: 16, swingC: 4, waterInletC: 15, coolingCoefficient: 0.16 }),
  Object.freeze({ id: 'hot', label: '夏季高温', meanC: 28, swingC: 5, waterInletC: 22, coolingCoefficient: 0.24 }),
]);

export const HEAT_OPTIONS = Object.freeze([
  Object.freeze({ id: 'greenhouse', label: '12 m² 教学种植棚', targetC: MODEL_ASSUMPTIONS.greenhouseTargetC }),
  Object.freeze({ id: 'preheat', label: '实验用水预热', targetC: MODEL_ASSUMPTIONS.preheatTargetC }),
  Object.freeze({ id: 'none', label: '无用热端', targetC: null }),
]);

// Illustrative lab water draw in kg per hour, starting at 08:00. Independent
// of the computing task so heat demand stays fixed in task comparisons.
const preheatWaterDraw = [8, 16, 32, 40, 35, 16, 46, 42, 35, 25, 12];

function findOption(options, id) {
  return options.find((option) => option.id === id) ?? options[0];
}

function nonnegative(value, fallback) {
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

/** Calculate a one-hour snapshot for a fixed total of one, two or four GPUs. */
export function calculateScenario({
  hour = 10, weather = 'cold', profile = 'inference', gpu = 'L40S', cards = 2,
  heat = 'greenhouse', recovery = true, nodes = 1, price = MODEL_ASSUMPTIONS.price,
} = {}) {
  const assumptions = MODEL_ASSUMPTIONS;
  const numericHour = Number(hour);
  const sampleHour = Math.max(0, Math.min(23, Math.round(Number.isFinite(numericHour) ? numericHour : 10)));
  const selectedWeather = findOption(WEATHER_OPTIONS, weather);
  const selectedProfile = findOption(PROFILE_OPTIONS, profile);
  const selectedGpu = findOption(GPU_OPTIONS, String(gpu).toUpperCase());
  const selectedHeat = findOption(HEAT_OPTIONS, heat);
  const tariff = nonnegative(Number(price), assumptions.price);
  const cardCount = [1, 2, 4].includes(Number(cards)) ? Number(cards) : 2;
  const nodeCount = Number(nodes) === 2 && cardCount >= 2 ? 2 : 1;
  const nodeCards = Array(nodeCount).fill(cardCount / nodeCount);
  const temperatureC = selectedWeather.meanC + selectedWeather.swingC * Math.cos((sampleHour - 14) / 24 * Math.PI * 2);

  // Both profiles split independent jobs across cards. The capacity input is
  // deliberately independent of vendor FP32/FP16 values. Network latency and
  // GPU scaling for a single multi-GPU task require separate measurements.
  const capacity = selectedProfile.perCardCapacity[selectedGpu.id] * cardCount;
  const taskDemand = selectedProfile.hourlyDemand[sampleHour];
  const throughput = Math.min(capacity, taskDemand);
  const utilization = throughput / capacity;
  const gpuLoadFraction = assumptions.gpuIdleFraction + (1 - assumptions.gpuIdleFraction) * utilization;
  const gpuPowerKW = selectedGpu.spec.tdpW / 1000 * gpuLoadFraction * cardCount;
  const hostPowerKW = nodeCount * (assumptions.hostIdleKW + assumptions.hostActiveIncrementKW * utilization);
  const itKW = gpuPowerKW + hostPowerKW;
  const heatProducedKW = itKW;

  let heatDemandKW = 0;
  if (selectedHeat.id === 'greenhouse') {
    const degrees = Math.max(0, selectedHeat.targetC - temperatureC);
    heatDemandKW = assumptions.greenhouseAreaM2 * assumptions.greenhouseHeatLossKWPerM2K * degrees;
  } else if (selectedHeat.id === 'preheat') {
    const scheduledDraw = preheatWaterDraw[sampleHour - 8] ?? 0;
    const degrees = Math.max(0, selectedHeat.targetC - selectedWeather.waterInletC);
    heatDemandKW = scheduledDraw * assumptions.waterSpecificHeatKWhPerKgK * degrees;
  }

  // Only the demonstration node connects to the local heat sink. A second
  // node takes a share of the workload and cools independently.
  const primaryHeatKW = heatProducedKW / nodeCount;
  const secondaryRejectedHeatKW = heatProducedKW - primaryHeatKW;
  const recoveredHeatKW = recovery ? primaryHeatKW * assumptions.recoveryFraction : 0;
  const deliveredHeatKW = Math.min(heatDemandKW, recoveredHeatKW * assumptions.shortLoopEfficiency);
  const pipeLossKW = deliveredHeatKW / assumptions.shortLoopEfficiency - deliveredHeatKW;
  const unrecoveredHeatKW = heatProducedKW - recoveredHeatKW;
  const surplusHeatKW = Math.max(0, recoveredHeatKW - deliveredHeatKW - pipeLossKW);
  const rejectedHeatKW = unrecoveredHeatKW + surplusHeatKW;
  const primaryRejectedHeatKW = Math.max(0, rejectedHeatKW - secondaryRejectedHeatKW);
  const backupHeatKW = heatDemandKW - deliveredHeatKW;

  const baselineAuxKW = assumptions.coolingBaseKWPerNode * nodeCount + selectedWeather.coolingCoefficient * heatProducedKW;
  const coolingKW = assumptions.coolingBaseKWPerNode * nodeCount + selectedWeather.coolingCoefficient * rejectedHeatKW;
  const pumpKW = recovery ? assumptions.pumpKWPerNode : 0;
  const auxKW = coolingKW + pumpKW;
  const gridKW = itKW + auxKW;
  const secondaryGridKW = nodeCount > 1
    ? secondaryRejectedHeatKW * (1 + selectedWeather.coolingCoefficient) + assumptions.coolingBaseKWPerNode
    : 0;
  const primaryGridKW = gridKW - secondaryGridKW;

  const accounting = compareDaily([{
    it: itKW, grid: gridKW, heatRecovered: recoveredHeatKW, delivered: deliveredHeatKW,
    rejected: surplusHeatKW, pipeLoss: pipeLossKW, totalDemand: heatDemandKW,
    sampleHours: assumptions.sampleHours, price: tariff,
  }], {
    baselinePue: 1 + baselineAuxKW / itKW,
    heatCop: assumptions.heatCop,
    budget: assumptions.budget,
  });

  const ratePerHour = throughput * selectedProfile.unitsPerHour;
  const baselineRuntimeHours = accounting.sameBudget.baseline.modeledRuntimeHours;
  const pluginRuntimeHours = accounting.sameBudget.module.modeledRuntimeHours;

  return {
    scenario: true,
    hour: sampleHour, weather: selectedWeather.id, temperatureC, profile: selectedProfile.id,
    gpu: selectedGpu.id, gpuSpec: selectedGpu.spec, cards: cardCount, nodes: nodeCount, nodeCards,
    heat: selectedHeat.id, heatTargetC: selectedHeat.targetC, recovery: Boolean(recovery),
    throughput, throughputUnit: selectedProfile.unit, taskUnit: selectedProfile.taskUnit,
    capacity, taskDemand, unmetTaskRate: taskDemand - throughput, utilization,
    gpuPowerKW, hostPowerKW, itKW, coolingKW, pumpKW, auxKW, gridKW, primaryGridKW, secondaryGridKW,
    baselineComputeKW: itKW + baselineAuxKW,
    heatProducedKW, recoveredHeatKW, deliveredHeatKW, heatDemandKW, backupHeatKW,
    pipeLossKW, unrecoveredHeatKW, surplusHeatKW, rejectedHeatKW, primaryRejectedHeatKW, secondaryRejectedHeatKW,
    sameService: {
      baselineKWh: accounting.sameService.baseline.electricity,
      pluginKWh: accounting.sameService.module.electricity,
      savingKWh: accounting.sameService.electricitySaving,
      price: tariff,
      baselineCost: accounting.sameService.baseline.cost,
      pluginCost: accounting.sameService.module.cost,
      savingCost: accounting.sameService.costSaving,
    },
    sameBudget: {
      budget: assumptions.budget,
      valid: accounting.sameBudget.baseline.valid && accounting.sameBudget.module.valid,
      baselineTasks: ratePerHour * baselineRuntimeHours,
      pluginTasks: ratePerHour * pluginRuntimeHours,
      baselineRuntimeHours,
      pluginRuntimeHours,
      baselineHeatKWh: 0,
      pluginHeatKWh: accounting.sameBudget.module.usefulHeat,
      pluginHeatValue: accounting.sameBudget.module.usefulHeatValue,
    },
  };
}
