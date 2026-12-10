/**
 * Algorithm 1: Uncontrolled (Immediate) EV Charging
 *
 * Behaviour:
 * - EVs begin charging immediately upon arrival at full rated charger power (P_chg).
 * - Respects physical charger/port count (N_ports) and departure deadline.
 * - Ignores transformer capacity limit (P_tx), base grid load, and Time-of-Use tariff.
 */
(function (global) {
  'use strict';

  const EVLab = (global.EVLab = global.EVLab || {});
  EVLab.algorithms = EVLab.algorithms || {};

  function runUncontrolled(params, baselinePeakKw = null) {
    const { SLOTS_PER_DAY, DT } = EVLab.constants;
    const { getEligibleSlots, getRequiredEnergies, evaluateSchedule } = EVLab.utils;

    const numEVs = params.evs.length;
    const evPowerMatrix = Array.from({ length: numEVs }, () => new Array(SLOTS_PER_DAY).fill(0));
    const activePorts = new Array(SLOTS_PER_DAY).fill(0);

    // Process EVs in arrival order (first plug-in occupies available port immediately)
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

        const p = Math.min(params.chargerPowerKw, remGridKwh / DT);
        if (p > 1e-6) {
          evPowerMatrix[index][t] = p;
          activePorts[t] += 1;
          remGridKwh -= p * DT;
        }
      }
    }

    return evaluateSchedule(
      'uncontrolled',
      'Uncontrolled (Immediate)',
      params,
      evPowerMatrix,
      baselinePeakKw
    );
  }

  EVLab.algorithms.uncontrolled = runUncontrolled;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { runUncontrolled };
  }
})(typeof window !== 'undefined' ? window : globalThis);
