/**
 * Automated Node.js test suite for EV Charging Station Scheduling algorithms.
 * Run with: node tests/test_algorithms.js
 */
const assert = require('assert');
const EVLab = require('../js/algorithms/common.js');
require('../js/data.js');
require('../js/algorithms/uncontrolled.js');
require('../js/algorithms/fcfs.js');
require('../js/algorithms/tou.js');
require('../js/algorithms/optimized.js');

const { validateInputs, generateRandomEVs } = EVLab.utils;
const { BASE_LOAD_PROFILES } = EVLab.data;
const { uncontrolled, fcfs, tou, optimized } = EVLab.algorithms;

function runTests() {
  console.log('Running EV Charging Scheduling Algorithm Tests...\n');

  // Test 1: Standard Residential Evening Fleet (20 EVs, 10 ports, 7.2 kW, 130 kW tx limit, ToU tariff)
  const evs = [
    { id: 'EV-01', batteryCapacity: 40, initialSoc: 20, targetSoc: 85, arrivalSlot: 68, departureSlot: 28, overnight: true },  // 17:00 - 07:00
    { id: 'EV-02', batteryCapacity: 50, initialSoc: 25, targetSoc: 90, arrivalSlot: 70, departureSlot: 30, overnight: true },  // 17:30 - 07:30
    { id: 'EV-03', batteryCapacity: 45, initialSoc: 30, targetSoc: 85, arrivalSlot: 72, departureSlot: 26, overnight: true },  // 18:00 - 06:30
    { id: 'EV-04', batteryCapacity: 60, initialSoc: 20, targetSoc: 80, arrivalSlot: 72, departureSlot: 32, overnight: true },  // 18:00 - 08:00
    { id: 'EV-05', batteryCapacity: 35, initialSoc: 15, targetSoc: 85, arrivalSlot: 74, departureSlot: 24, overnight: true },  // 18:30 - 06:00
    { id: 'EV-06', batteryCapacity: 40, initialSoc: 35, targetSoc: 90, arrivalSlot: 74, departureSlot: 94, overnight: false }, // 18:30 - 23:30
    { id: 'EV-07', batteryCapacity: 55, initialSoc: 20, targetSoc: 85, arrivalSlot: 76, departureSlot: 30, overnight: true },  // 19:00 - 07:30
    { id: 'EV-08', batteryCapacity: 40, initialSoc: 30, targetSoc: 80, arrivalSlot: 76, departureSlot: 28, overnight: true },  // 19:00 - 07:00
    { id: 'EV-09', batteryCapacity: 50, initialSoc: 25, targetSoc: 85, arrivalSlot: 36, departureSlot: 68, overnight: false }, // 09:00 - 17:00
    { id: 'EV-10', batteryCapacity: 45, initialSoc: 20, targetSoc: 80, arrivalSlot: 40, departureSlot: 70, overnight: false }, // 10:00 - 17:30
    { id: 'EV-11', batteryCapacity: 65, initialSoc: 15, targetSoc: 90, arrivalSlot: 72, departureSlot: 32, overnight: true },
    { id: 'EV-12', batteryCapacity: 40, initialSoc: 40, targetSoc: 85, arrivalSlot: 75, departureSlot: 28, overnight: true }
  ];

  const params = {
    evs,
    numPorts: 8,
    chargerPowerKw: 7.2,
    transformerLimitKw: 130,
    efficiency: 0.9,
    baseLoadHourly: BASE_LOAD_PROFILES.residential.hourly,
    tariff: {
      mode: 'tou',
      flatPrice: 7.0,
      offPeakPrice: 4.5,
      normalPrice: 7.5,
      peakPrice: 12.0
    }
  };

  const validation = validateInputs(params);
  assert.strictEqual(validation.valid, true, 'Standard params should be valid');

  const resUnc = uncontrolled(params);
  const basePeak = resUnc.metrics.peakLoadKw;
  const resFcfs = fcfs(params, basePeak);
  const resTou = tou(params, basePeak);
  const resOpt = optimized(params, basePeak);

  console.table([
    { Algo: resUnc.algorithmId, PeakKW: resUnc.metrics.peakLoadKw, PeakRedPct: resUnc.metrics.peakReductionPct, LoadFactor: resUnc.metrics.loadFactor, CostRs: resUnc.metrics.totalCostRs, FullyChargedPct: resUnc.metrics.fullyChargedPct, OverloadHrs: resUnc.metrics.overloadHours },
    { Algo: resFcfs.algorithmId, PeakKW: resFcfs.metrics.peakLoadKw, PeakRedPct: resFcfs.metrics.peakReductionPct, LoadFactor: resFcfs.metrics.loadFactor, CostRs: resFcfs.metrics.totalCostRs, FullyChargedPct: resFcfs.metrics.fullyChargedPct, OverloadHrs: resFcfs.metrics.overloadHours },
    { Algo: resTou.algorithmId, PeakKW: resTou.metrics.peakLoadKw, PeakRedPct: resTou.metrics.peakReductionPct, LoadFactor: resTou.metrics.loadFactor, CostRs: resTou.metrics.totalCostRs, FullyChargedPct: resTou.metrics.fullyChargedPct, OverloadHrs: resTou.metrics.overloadHours },
    { Algo: resOpt.algorithmId, PeakKW: resOpt.metrics.peakLoadKw, PeakRedPct: resOpt.metrics.peakReductionPct, LoadFactor: resOpt.metrics.loadFactor, CostRs: resOpt.metrics.totalCostRs, FullyChargedPct: resOpt.metrics.fullyChargedPct, OverloadHrs: resOpt.metrics.overloadHours }
  ]);

  // Verify Uncontrolled causes overload here (95 kW base + 8*7.2=57.6 -> 152.6 > 130)
  assert(resUnc.metrics.peakLoadKw > params.transformerLimitKw, 'Uncontrolled should overload 130 kW transformer');
  assert(resUnc.metrics.overloadSlots > 0, 'Uncontrolled should have overload slots');

  // Verify FCFS, ToU, Optimized never exceed transformer limit or port limit
  for (const res of [resFcfs, resTou, resOpt]) {
    assert.strictEqual(res.metrics.overloadSlots, 0, `${res.algorithmId} must not overload transformer`);
    assert(res.metrics.maxPortsUsed <= params.numPorts, `${res.algorithmId} must not exceed port limit`);
    assert(res.metrics.peakLoadKw <= resUnc.metrics.peakLoadKw, `${res.algorithmId} peak <= uncontrolled peak`);
  }

  // Verify Optimized achieves higher or equal Load Factor and lower/equal peak than Uncontrolled
  assert(resOpt.metrics.loadFactor > resUnc.metrics.loadFactor, 'Optimized load factor should beat Uncontrolled');
  assert(resOpt.metrics.peakLoadKw < resUnc.metrics.peakLoadKw, 'Optimized peak should be strictly below Uncontrolled');
  assert(resOpt.metrics.totalCostRs < resUnc.metrics.totalCostRs, 'Optimized cost should beat Uncontrolled under ToU');
  assert(resTou.metrics.totalCostRs <= resFcfs.metrics.totalCostRs, 'ToU cost should be <= FCFS cost');
  assert.strictEqual(resOpt.metrics.fullyChargedPct, 100, 'All 12 EVs should reach 100% target SOC');

  // Test 2: Flat tariff pure valley filling
  const flatParams = {
    ...params,
    tariff: { mode: 'flat', flatPrice: 7.0, offPeakPrice: 4.5, normalPrice: 7.5, peakPrice: 12.0 }
  };
  const flatUnc = uncontrolled(flatParams);
  const flatOpt = optimized(flatParams, flatUnc.metrics.peakLoadKw);
  assert(flatOpt.metrics.peakLoadKw < flatUnc.metrics.peakLoadKw, 'Flat tariff Optimized should still shave peak via valley filling');

  // Test 3: Random fleet generation (100 EVs stress test & timing)
  const bigFleet = generateRandomEVs({
    numEVs: 100,
    minCap: 25,
    maxCap: 75,
    minInitSoc: 10,
    maxInitSoc: 45,
    targetSoc: 85,
    profileType: 'residential'
  });
  assert.strictEqual(bigFleet.length, 100, 'Should generate 100 EVs');
  const bigParams = {
    ...params,
    evs: bigFleet,
    numPorts: 20,
    chargerPowerKw: 22,
    transformerLimitKw: 400
  };
  const t0 = Date.now();
  const bigUnc = uncontrolled(bigParams);
  const bigFcfs = fcfs(bigParams, bigUnc.metrics.peakLoadKw);
  const bigTou = tou(bigParams, bigUnc.metrics.peakLoadKw);
  const bigOpt = optimized(bigParams, bigUnc.metrics.peakLoadKw);
  const elapsed = Date.now() - t0;
  console.log(`100-EV x 4-algorithm benchmark completed in ${elapsed} ms`);
  assert(elapsed < 2000, 'All 4 algorithms for 100 EVs should finish well under 2 seconds');
  assert(bigOpt.metrics.maxPortsUsed <= 20, '100-EV test must respect 20 ports');
  assert.strictEqual(bigOpt.metrics.overloadSlots, 0, '100-EV Optimized must respect 400 kW transformer');

  // Test 4: Edge case - infeasible short dwell & already charged EV
  const edgeParams = {
    ...params,
    evs: [
      { id: 'EV-FULL', batteryCapacity: 40, initialSoc: 90, targetSoc: 85, arrivalSlot: 32, departureSlot: 48, overnight: false },
      { id: 'EV-SHORT', batteryCapacity: 80, initialSoc: 10, targetSoc: 90, arrivalSlot: 40, departureSlot: 44, overnight: false } // 1 hour max 7.2 kWh < 71.1 kWh needed
    ]
  };
  const edgeOpt = optimized(edgeParams);
  assert.strictEqual(edgeOpt.evSummaries[0].fullyCharged, true, 'Already charged EV should count as fully charged');
  assert.strictEqual(edgeOpt.evSummaries[0].costRs, 0, 'Already charged EV should cost 0');
  assert.strictEqual(edgeOpt.evSummaries[1].fullyCharged, false, 'Infeasible short-stay EV should report not fully charged');

  // Test 5: Invalid inputs check
  const badValidation = validateInputs({ ...params, numPorts: 0 });
  assert.strictEqual(badValidation.valid, false, '0 ports should fail validation');

  console.log('\nALL ALGORITHM TESTS PASSED SUCCESSFULLY!');
}

runTests();
