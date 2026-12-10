/**
 * Common utilities, constants, EV fleet generator, constraint helpers,
 * and performance metrics for EV Charging Station Scheduling.
 *
 * All power values are in kW, energy in kWh, time in 15-minute slots (0..95),
 * and electricity prices in INR (Rs/kWh).
 */
(function (global) {
  'use strict';

  const EVLab = (global.EVLab = global.EVLab || {});

  const SLOTS_PER_DAY = 96; // 24 hours * 4 slots/hour
  const DT = 0.25;          // 15 minutes = 0.25 hours
  const MIN_SLOT_POWER_KW = 0.05; // Minimum threshold to avoid numerical dust activating a port

  /**
   * Converts slot index (0..96) to "HH:MM" 24-hour format.
   */
  function slotToTimeStr(slot) {
    const clamped = Math.max(0, Math.min(SLOTS_PER_DAY, Math.round(slot)));
    const totalMins = clamped * 15;
    const hrs = Math.floor(totalMins / 60);
    const mins = totalMins % 60;
    return String(hrs).padStart(2, '0') + ':' + String(mins).padStart(2, '0');
  }

  /**
   * Converts "HH:MM" string to nearest 15-min slot index (0..96).
   */
  function timeStrToSlot(timeStr) {
    if (!timeStr || typeof timeStr !== 'string') return 0;
    const parts = timeStr.split(':');
    const hrs = parseInt(parts[0], 10);
    const mins = parseInt(parts[1] || '0', 10);
    if (Number.isNaN(hrs) || Number.isNaN(mins)) return 0;
    const totalMins = Math.max(0, Math.min(24 * 60, hrs * 60 + mins));
    return Math.round(totalMins / 15);
  }

  /**
   * Expands 24 hourly load values (kW) into 96 15-minute slots.
   */
  function expandHourlyToSlots(hourlyArray) {
    const slots = new Array(SLOTS_PER_DAY).fill(0);
    for (let t = 0; t < SLOTS_PER_DAY; t++) {
      const hr = Math.floor(t / 4);
      const val = Number(hourlyArray[hr]);
      slots[t] = Number.isFinite(val) && val >= 0 ? val : 0;
    }
    return slots;
  }

  /**
   * Builds 96-slot tariff price array (Rs/kWh) from tariff configuration.
   * ToU schedule:
   *   - Off-Peak: 00:00–06:00 and 22:00–24:00 (hours 0..5, 22..23)
   *   - Normal:   06:00–17:00 (hours 6..16)
   *   - Peak:     17:00–22:00 (hours 17..21)
   */
  function buildPriceSlots(tariffConfig) {
    const prices = new Array(SLOTS_PER_DAY).fill(0);
    const isTou = tariffConfig && tariffConfig.mode === 'tou';
    const flatPrice = Number(tariffConfig?.flatPrice ?? 7.0);
    const offPeak = Number(tariffConfig?.offPeakPrice ?? 4.5);
    const normal = Number(tariffConfig?.normalPrice ?? 7.5);
    const peak = Number(tariffConfig?.peakPrice ?? 12.0);

    for (let t = 0; t < SLOTS_PER_DAY; t++) {
      if (!isTou) {
        prices[t] = flatPrice;
      } else {
        const hr = Math.floor(t / 4);
        if (hr < 6 || hr >= 22) {
          prices[t] = offPeak;
        } else if (hr >= 17 && hr < 22) {
          prices[t] = peak;
        } else {
          prices[t] = normal;
        }
      }
    }
    return prices;
  }

  /**
   * Returns chronological list of eligible 15-min slot indices for an EV.
   * Supports both same-day (arrival < departure) and overnight wrap-around (departure < arrival).
   */
  function getEligibleSlots(ev) {
    const arr = ev.arrivalSlot;
    const dep = ev.departureSlot;
    const slots = [];

    if (arr === dep) return slots;
    if (dep > arr) {
      for (let t = arr; t < dep; t++) {
        slots.push(t);
      }
    } else {
      // Overnight stay on 24-hour periodic horizon
      for (let t = arr; t < SLOTS_PER_DAY; t++) {
        slots.push(t);
      }
      for (let t = 0; t < dep; t++) {
        slots.push(t);
      }
    }
    return slots;
  }

  /**
   * Calculates required battery energy and grid energy for an EV.
   */
  function getRequiredEnergies(ev, efficiency) {
    const deltaSoc = Math.max(0, ev.targetSoc - ev.initialSoc);
    const reqBatteryKwh = (deltaSoc / 100) * ev.batteryCapacity;
    const eta = Math.max(0.5, Math.min(1.0, efficiency || 0.9));
    const reqGridKwh = reqBatteryKwh / eta;
    return { reqBatteryKwh, reqGridKwh, eta };
  }

  /**
   * Validates simulation parameters and EV fleet before running an algorithm.
   * Returns { valid: boolean, errors: string[] }.
   */
  function validateInputs(params) {
    const errors = [];
    if (!params) {
      return { valid: false, errors: ['Missing simulation parameters.'] };
    }
    if (!Array.isArray(params.evs) || params.evs.length < 1 || params.evs.length > 100) {
      errors.push('Number of EVs must be between 1 and 100.');
    }
    if (!Number.isFinite(params.numPorts) || params.numPorts < 1 || params.numPorts > 20) {
      errors.push('Number of chargers/ports must be between 1 and 20.');
    }
    if (!Number.isFinite(params.chargerPowerKw) || params.chargerPowerKw <= 0) {
      errors.push('Charger power rating must be greater than 0 kW.');
    }
    if (!Number.isFinite(params.transformerLimitKw) || params.transformerLimitKw <= 0) {
      errors.push('Transformer capacity limit must be greater than 0 kW.');
    }
    if (!Number.isFinite(params.efficiency) || params.efficiency <= 0.5 || params.efficiency > 1.0) {
      errors.push('Charging efficiency must be between 50% and 100%.');
    }
    if (!Array.isArray(params.baseLoadHourly) || params.baseLoadHourly.length !== 24) {
      errors.push('Base grid load profile must contain 24 hourly values.');
    } else if (params.baseLoadHourly.some((v) => !Number.isFinite(v) || v < 0)) {
      errors.push('All 24 hourly base load values must be non-negative numbers.');
    }

    if (Array.isArray(params.evs)) {
      params.evs.forEach((ev, idx) => {
        const label = ev.id || `EV-${idx + 1}`;
        if (!Number.isFinite(ev.batteryCapacity) || ev.batteryCapacity < 5 || ev.batteryCapacity > 200) {
          errors.push(`${label}: Battery capacity must be between 5 and 200 kWh.`);
        }
        if (ev.initialSoc < 0 || ev.initialSoc > 100 || ev.targetSoc < 0 || ev.targetSoc > 100) {
          errors.push(`${label}: SOC values must be between 0% and 100%.`);
        }
        if (ev.arrivalSlot === ev.departureSlot) {
          errors.push(`${label}: Arrival and departure time cannot be identical.`);
        }
      });
    }

    return { valid: errors.length === 0, errors };
  }

  /**
   * Generates a realistic random EV fleet based on UI bounds and load profile type.
   */
  function generateRandomEVs(options) {
    const count = Math.max(5, Math.min(100, Math.round(options.numEVs || 20)));
    const minCap = Math.min(options.minCap || 30, options.maxCap || 65);
    const maxCap = Math.max(options.minCap || 30, options.maxCap || 65);
    const minInitSoc = Math.min(options.minInitSoc ?? 15, options.maxInitSoc ?? 45);
    const maxInitSoc = Math.max(options.minInitSoc ?? 15, options.maxInitSoc ?? 45);
    const targetSoc = Math.max(50, Math.min(100, options.targetSoc ?? 85));
    const profileType = options.profileType || 'residential';

    const randBetween = (a, b) => a + Math.random() * (b - a);
    const randInt = (a, b) => Math.floor(randBetween(a, b + 1));

    const evs = [];
    for (let i = 0; i < count; i++) {
      const cap = Math.round(randBetween(minCap, maxCap));
      const initSoc = Math.round(randBetween(minInitSoc, maxInitSoc));
      const actualTarget = Math.max(initSoc + 5, targetSoc);
      const clampedTarget = Math.min(100, actualTarget);

      let arrivalSlot, departureSlot;
      const r = Math.random();

      if (profileType === 'commercial') {
        // Workplace/commercial daytime commuters (07:30–11:00 arrival, 15:30–20:30 departure)
        if (r < 0.75) {
          arrivalSlot = randInt(30, 44);   // 07:30 - 11:00
          departureSlot = randInt(62, 82); // 15:30 - 20:30
        } else {
          arrivalSlot = randInt(44, 56);   // 11:00 - 14:00
          departureSlot = randInt(72, 88); // 18:00 - 22:00
        }
      } else if (profileType === 'industrial') {
        // Shift patterns: morning shift & afternoon/night fleet charging
        if (r < 0.5) {
          arrivalSlot = randInt(24, 36);   // 06:00 - 09:00
          departureSlot = randInt(56, 72); // 14:00 - 18:00
        } else {
          arrivalSlot = randInt(56, 70);   // 14:00 - 17:30
          departureSlot = randInt(84, 95); // 21:00 - 23:45
        }
      } else {
        // Residential / mixed: evening rush + daytime + early morning
        if (r < 0.55) {
          // Evening plug-in (16:00 - 20:00) staying until late night or next morning (overnight)
          arrivalSlot = randInt(64, 80); // 16:00 - 20:00
          if (Math.random() < 0.65) {
            departureSlot = randInt(24, 34); // 06:00 - 08:30 (overnight wrap)
          } else {
            departureSlot = randInt(88, 96); // 22:00 - 24:00
          }
        } else if (r < 0.85) {
          // Daytime charging (08:00 - 17:00)
          arrivalSlot = randInt(32, 46);
          departureSlot = randInt(64, 78);
        } else {
          // Late night / early morning (00:00 - 08:00)
          arrivalSlot = randInt(0, 10);
          departureSlot = randInt(26, 36);
        }
      }

      if (arrivalSlot === departureSlot) {
        departureSlot = (arrivalSlot + 16) % SLOTS_PER_DAY || SLOTS_PER_DAY;
      }

      evs.push({
        id: 'EV-' + String(i + 1).padStart(2, '0'),
        batteryCapacity: cap,
        initialSoc: initSoc,
        targetSoc: clampedTarget,
        arrivalSlot,
        departureSlot,
        overnight: departureSlot < arrivalSlot
      });
    }
    return evs;
  }

  /**
   * Computes SOC trajectory (array of length 97, indices 0..96) and final SOC
   * for a single EV given its 96-slot power schedule (kW).
   */
  function computeEvSocTrajectory(ev, powerSchedule, efficiency) {
    const eligible = getEligibleSlots(ev);
    const soc = new Array(SLOTS_PER_DAY + 1).fill(null);
    const eta = Math.max(0.5, Math.min(1.0, efficiency || 0.9));

    if (eligible.length === 0) {
      return { trajectory: soc, finalSoc: ev.initialSoc, deliveredBatteryKwh: 0 };
    }

    let currentSoc = ev.initialSoc;
    let deliveredBat = 0;

    if (!ev.overnight && ev.departureSlot > ev.arrivalSlot) {
      soc[ev.arrivalSlot] = currentSoc;
      for (let t = ev.arrivalSlot; t < ev.departureSlot; t++) {
        const p = powerSchedule[t] || 0;
        const dBat = p * eta * DT;
        deliveredBat += dBat;
        currentSoc = Math.min(100, currentSoc + (dBat / ev.batteryCapacity) * 100);
        soc[t + 1] = currentSoc;
      }
      // Hold final SOC through rest of day for clean visual reference?
      // Better: keep null outside dwell window so chart clearly shows plug-in period.
    } else {
      // Overnight wrap-around: trace chronologically across eligible slots
      soc[eligible[0]] = currentSoc;
      for (let idx = 0; idx < eligible.length; idx++) {
        const t = eligible[idx];
        const p = powerSchedule[t] || 0;
        const dBat = p * eta * DT;
        deliveredBat += dBat;
        currentSoc = Math.min(100, currentSoc + (dBat / ev.batteryCapacity) * 100);
        soc[t + 1] = currentSoc;
      }
    }

    return {
      trajectory: soc,
      finalSoc: currentSoc,
      deliveredBatteryKwh: deliveredBat
    };
  }

  /**
   * Computes aggregate station & grid metrics for a finished schedule.
   * @param {Object} params - Validated simulation parameters
   * @param {number[][]} evPowerMatrix - [numEVs][96] grid power in kW
   * @param {number|null} baselinePeakKw - Uncontrolled peak load (kW) for peak reduction %
   */
  function evaluateSchedule(algorithmId, algorithmName, params, evPowerMatrix, baselinePeakKw) {
    const baseLoad = expandHourlyToSlots(params.baseLoadHourly);
    const priceSlots = buildPriceSlots(params.tariff);
    const evLoad = new Array(SLOTS_PER_DAY).fill(0);
    const totalLoad = new Array(SLOTS_PER_DAY).fill(0);
    const activePorts = new Array(SLOTS_PER_DAY).fill(0);

    for (let i = 0; i < params.evs.length; i++) {
      const row = evPowerMatrix[i];
      for (let t = 0; t < SLOTS_PER_DAY; t++) {
        const p = row[t] || 0;
        if (p > 1e-6) {
          evLoad[t] += p;
          activePorts[t] += 1;
        }
      }
    }

    let peakLoadKw = 0;
    let sumLoadKw = 0;
    let basePeakKw = 0;
    let totalGridEnergyKwh = 0;
    let totalCostRs = 0;
    let overloadSlots = 0;
    let maxOverloadKw = 0;

    for (let t = 0; t < SLOTS_PER_DAY; t++) {
      totalLoad[t] = baseLoad[t] + evLoad[t];
      if (totalLoad[t] > peakLoadKw) peakLoadKw = totalLoad[t];
      if (baseLoad[t] > basePeakKw) basePeakKw = baseLoad[t];
      sumLoadKw += totalLoad[t];

      const eGrid = evLoad[t] * DT;
      totalGridEnergyKwh += eGrid;
      totalCostRs += eGrid * priceSlots[t];

      if (totalLoad[t] > params.transformerLimitKw + 1e-4) {
        overloadSlots += 1;
        maxOverloadKw = Math.max(maxOverloadKw, totalLoad[t] - params.transformerLimitKw);
      }
    }

    const avgLoadKw = sumLoadKw / SLOTS_PER_DAY;
    const loadFactor = peakLoadKw > 0 ? avgLoadKw / peakLoadKw : 0;
    const refPeak = baselinePeakKw && baselinePeakKw > 0 ? baselinePeakKw : peakLoadKw;
    const peakReductionPct = refPeak > 0 ? ((refPeak - peakLoadKw) / refPeak) * 100 : 0;

    // Evaluate per-EV metrics
    let totalWaitMinutes = 0;
    let evsNeedingCharge = 0;
    let fullyChargedCount = 0;
    let totalReqGridKwh = 0;
    const evSummaries = [];

    for (let i = 0; i < params.evs.length; i++) {
      const ev = params.evs[i];
      const row = evPowerMatrix[i];
      const eligible = getEligibleSlots(ev);
      const { reqGridKwh } = getRequiredEnergies(ev, params.efficiency);
      totalReqGridKwh += reqGridKwh;

      const socInfo = computeEvSocTrajectory(ev, row, params.efficiency);
      const deliveredGridKwh = row.reduce((acc, p) => acc + p * DT, 0);

      let evCost = 0;
      let firstChargeIdx = -1;
      for (let idx = 0; idx < eligible.length; idx++) {
        const t = eligible[idx];
        if (row[t] > MIN_SLOT_POWER_KW && firstChargeIdx === -1) {
          firstChargeIdx = idx;
        }
        evCost += row[t] * DT * priceSlots[t];
      }

      let waitMinutes = 0;
      if (reqGridKwh > 1e-3) {
        evsNeedingCharge += 1;
        if (firstChargeIdx === -1) {
          waitMinutes = eligible.length * 15; // Waited entire stay without getting charged
        } else {
          waitMinutes = firstChargeIdx * 15;
        }
        totalWaitMinutes += waitMinutes;
      }

      const isFullyCharged = socInfo.finalSoc >= ev.targetSoc - 0.5;
      if (isFullyCharged) fullyChargedCount += 1;

      evSummaries.push({
        id: ev.id,
        initialSoc: ev.initialSoc,
        targetSoc: ev.targetSoc,
        finalSoc: Number(socInfo.finalSoc.toFixed(1)),
        fullyCharged: isFullyCharged,
        deliveredGridKwh: Number(deliveredGridKwh.toFixed(2)),
        costRs: Number(evCost.toFixed(2)),
        waitMinutes,
        trajectory: socInfo.trajectory
      });
    }

    const avgWaitingMin = evsNeedingCharge > 0 ? totalWaitMinutes / evsNeedingCharge : 0;
    const fullyChargedPct = params.evs.length > 0 ? (fullyChargedCount / params.evs.length) * 100 : 100;
    const unmetEnergyKwh = Math.max(0, totalReqGridKwh - totalGridEnergyKwh);

    return {
      algorithmId,
      algorithmName,
      baseLoad,
      evLoad,
      totalLoad,
      priceSlots,
      activePorts,
      evPowerMatrix,
      evSummaries,
      metrics: {
        peakLoadKw: Number(peakLoadKw.toFixed(2)),
        basePeakKw: Number(basePeakKw.toFixed(2)),
        avgLoadKw: Number(avgLoadKw.toFixed(2)),
        loadFactor: Number(loadFactor.toFixed(4)),
        peakReductionPct: Number(peakReductionPct.toFixed(2)),
        totalGridEnergyKwh: Number(totalGridEnergyKwh.toFixed(2)),
        totalBatteryEnergyKwh: Number((totalGridEnergyKwh * params.efficiency).toFixed(2)),
        unmetEnergyKwh: Number(unmetEnergyKwh.toFixed(2)),
        totalCostRs: Number(totalCostRs.toFixed(2)),
        avgWaitingMin: Number(avgWaitingMin.toFixed(1)),
        fullyChargedCount,
        totalEvs: params.evs.length,
        fullyChargedPct: Number(fullyChargedPct.toFixed(1)),
        overloadSlots,
        overloadHours: Number((overloadSlots * DT).toFixed(2)),
        maxOverloadKw: Number(maxOverloadKw.toFixed(2)),
        maxPortsUsed: Math.max(0, ...activePorts)
      }
    };
  }

  EVLab.constants = {
    SLOTS_PER_DAY,
    DT,
    MIN_SLOT_POWER_KW
  };
  EVLab.utils = {
    slotToTimeStr,
    timeStrToSlot,
    expandHourlyToSlots,
    buildPriceSlots,
    getEligibleSlots,
    getRequiredEnergies,
    validateInputs,
    generateRandomEVs,
    computeEvSocTrajectory,
    evaluateSchedule
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = EVLab;
  }
})(typeof window !== 'undefined' ? window : globalThis);
