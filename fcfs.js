/**
 * Algorithm 2: First-Come-First-Served (FCFS) Charging
 *
 * Behaviour:
 * - Processes EVs strictly in order of arrival time.
 * - Assigns each EV to the earliest available slots within its stay window.
 * - Enforces BOTH physical charger port limits (N_ports) AND station
 *   transformer capacity limits (BaseLoad[t] + EVLoad[t] <= P_tx).
 * - Does not optimize for Time-of-Use prices or valley-filling.
 */
(function (global) {
  'use strict';

  const EVLab = (global.EVLab = global.EVLab || {});
  EVLab.algorithms = EVLab.algorithms || {};

  function runFCFS(params, baselinePeakKw = null) {
    const { SLOTS_PER_DAY, DT, MIN_SLOT_POWER_KW } = EVLab.constants;
    const {
      expandHourlyToSlots,
      getEligibleSlots,
      getRequiredEnergies,
      evaluateSchedule
    } = EVLab.utils;

    const numEVs = params.evs.length;
    const baseLoad = expandHourlyToSlots(params.baseLoadHourly);
    const evPowerMatrix = Array.from({ length: numEVs }, () => new Array(SLOTS_PER_DAY).fill(0));
    const evLoad = new Array(SLOTS_PER_DAY).fill(0);
    const activePorts = new Array(SLOTS_PER_DAY).fill(0);

    // Strict First-Come-First-Served order by arrival slot
    const order = params.evs
      .map((ev, index) => ({ ev, index }))
      .sort((a, b) => a.ev.arrivalSlot - b.ev.arrivalSlot || a.index - b.index);

    for (const { ev, index } of order) {
      const { reqGridKwh } = getRequiredEnergies(ev, params.efficiency);
      if (reqGridKwh <= 1e-6) continue;

      const eligible = getEligibleSlots(ev);
      let remGridKwh = reqGridKwh;

      for (const t of eligible) {
        if (remGridKwh <= 1e-6) break;
        if (activePorts[t] >= params.numPorts) continue;

        const headroom = Math.max(0, params.transformerLimitKw - (baseLoad[t] + evLoad[t]));
        const neededPower = remGridKwh / DT;
        const p = Math.min(params.chargerPowerKw, headroom, neededPower);

        // Avoid occupying a port with negligible power unless finishing the final remainder
        if (p >= MIN_SLOT_POWER_KW || (neededPower <= headroom && neededPower > 1e-6 && neededPower <= params.chargerPowerKw)) {
          evPowerMatrix[index][t] = p;
          evLoad[t] += p;
          activePorts[t] += 1;
          remGridKwh -= p * DT;
        }
      }
    }

    return evaluateSchedule(
      'fcfs',
      'FCFS (First-Come-First-Served)',
      params,
      evPowerMatrix,
      baselinePeakKw
    );
  }

  EVLab.algorithms.fcfs = runFCFS;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { runFCFS };
  }
})(typeof window !== 'undefined' ? window : globalThis);
