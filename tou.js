/**
 * Algorithm 3: Time-of-Use (ToU) Tariff-Based Scheduling
 *
 * Behaviour:
 * - Minimizes charging electricity cost by ranking each EV's eligible time slots
 *   from lowest to highest tariff (Off-Peak -> Normal -> Peak).
 * - Processes EVs in Least-Slack-First order so tight-deadline vehicles are served
 *   before flexible vehicles shift to off-peak hours.
 * - Strictly enforces charger rating (P_chg), port count (N_ports), and
 *   transformer capacity limit (P_tx).
 */
(function (global) {
  'use strict';

  const EVLab = (global.EVLab = global.EVLab || {});
  EVLab.algorithms = EVLab.algorithms || {};

  function runToU(params, baselinePeakKw = null) {
    const { SLOTS_PER_DAY, DT, MIN_SLOT_POWER_KW } = EVLab.constants;
    const {
      expandHourlyToSlots,
      buildPriceSlots,
      getEligibleSlots,
      getRequiredEnergies,
      evaluateSchedule
    } = EVLab.utils;

    const numEVs = params.evs.length;
    const baseLoad = expandHourlyToSlots(params.baseLoadHourly);
    const priceSlots = buildPriceSlots(params.tariff);
    const evPowerMatrix = Array.from({ length: numEVs }, () => new Array(SLOTS_PER_DAY).fill(0));
    const evLoad = new Array(SLOTS_PER_DAY).fill(0);
    const activePorts = new Array(SLOTS_PER_DAY).fill(0);

    // Order EVs by Least Slack (eligible slots - required full-power slots) ascending
    const order = params.evs
      .map((ev, index) => {
        const eligible = getEligibleSlots(ev);
        const { reqGridKwh } = getRequiredEnergies(ev, params.efficiency);
        const minSlotsNeeded = reqGridKwh / (params.chargerPowerKw * DT);
        const slack = eligible.length - minSlotsNeeded;
        return { ev, index, eligible, reqGridKwh, slack };
      })
      .sort((a, b) => a.slack - b.slack || a.ev.arrivalSlot - b.ev.arrivalSlot || a.index - b.index);

    for (const item of order) {
      const { index, eligible, reqGridKwh } = item;
      if (reqGridKwh <= 1e-6 || eligible.length === 0) continue;

      // Rank eligible slots by lowest electricity price, then earliest in dwell window
      const rankedSlots = eligible
        .map((t, dwellIdx) => ({ t, dwellIdx, price: priceSlots[t] }))
        .sort((a, b) => a.price - b.price || a.dwellIdx - b.dwellIdx);

      let remGridKwh = reqGridKwh;
      for (const { t } of rankedSlots) {
        if (remGridKwh <= 1e-6) break;
        if (activePorts[t] >= params.numPorts) continue;

        const headroom = Math.max(0, params.transformerLimitKw - (baseLoad[t] + evLoad[t]));
        const neededPower = remGridKwh / DT;
        const p = Math.min(params.chargerPowerKw, headroom, neededPower);

        if (p >= MIN_SLOT_POWER_KW || (neededPower <= headroom && neededPower > 1e-6 && neededPower <= params.chargerPowerKw)) {
          evPowerMatrix[index][t] = p;
          evLoad[t] += p;
          activePorts[t] += 1;
          remGridKwh -= p * DT;
        }
      }
    }

    return evaluateSchedule(
      'tou',
      'ToU-Based (Tariff-Aware)',
      params,
      evPowerMatrix,
      baselinePeakKw
    );
  }

  EVLab.algorithms.tou = runToU;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { runToU };
  }
})(typeof window !== 'undefined' ? window : globalThis);
