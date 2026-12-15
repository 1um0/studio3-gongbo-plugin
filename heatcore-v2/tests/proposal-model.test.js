import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateScenario, HEAT_OPTIONS, MODEL_ASSUMPTIONS, WEATHER_OPTIONS } from '../src/proposal-model.js';

function near(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-9, `Expected ${expected}, got ${actual}`);
}

test('thermal balance closes across weather, schedules, heat sinks and recovery states', () => {
  for (const weather of WEATHER_OPTIONS) {
    for (const heat of HEAT_OPTIONS) {
      for (const recovery of [true, false]) {
        for (let hour = 0; hour < 24; hour += 1) {
          const result = calculateScenario({ hour, weather: weather.id, heat: heat.id, recovery });
          near(result.heatProducedKW, result.deliveredHeatKW + result.pipeLossKW + result.rejectedHeatKW);
          near(result.heatDemandKW, result.deliveredHeatKW + result.backupHeatKW);
          assert.ok(result.deliveredHeatKW <= result.heatDemandKW);
          assert.ok(result.deliveredHeatKW <= result.recoveredHeatKW);
        }
      }
    }
  }
});

test('unmet heat receives the same backup service and unfavorable recovery can cost electricity', () => {
  const input = { weather: 'hot', heat: 'greenhouse', price: 1.2 };
  const dry = calculateScenario({ ...input, recovery: false });
  const recovery = calculateScenario(input);
  near(dry.sameService.savingKWh, 0);
  assert.ok(recovery.sameService.savingKWh < 0);
  assert.equal(recovery.deliveredHeatKW, 0);

  const cold = calculateScenario({ weather: 'cold', price: 1.2 });
  const cop = MODEL_ASSUMPTIONS.heatCop;
  near(cold.sameService.baselineKWh, cold.baselineComputeKW + cold.heatDemandKW / cop);
  near(cold.sameService.pluginKWh, cold.gridKW + cold.backupHeatKW / cop);
  near(cold.sameService.savingCost, cold.sameService.savingKWh * 1.2);
});

test('splitting nodes keeps total cards and task throughput fixed while including second host power', () => {
  const single = calculateScenario({ cards: 4, nodes: 1 });
  const split = calculateScenario({ cards: 4, nodes: 2 });
  assert.deepEqual(split.nodeCards, [2, 2]);
  assert.equal(split.capacity, single.capacity);
  assert.equal(split.throughput, single.throughput);
  assert.ok(split.itKW > single.itKW);
  near(split.recoveredHeatKW, split.itKW / 2 * MODEL_ASSUMPTIONS.recoveryFraction);
  near(split.secondaryRejectedHeatKW, split.itKW / 2);
  near(split.primaryGridKW + split.secondaryGridKW, split.gridKW);
  assert.equal(calculateScenario({ cards: 1, nodes: 2 }).nodes, 1);
});

test('lab thermal demand does not change with the compute task profile', () => {
  const heat = 'preheat';
  assert.equal(calculateScenario({ heat, profile: 'vision' }).heatDemandKW, calculateScenario({ heat }).heatDemandKW);
  assert.equal(calculateScenario({ heat, hour: 22 }).heatDemandKW, 0);
});
