/**
 * Algorithm 4: Smart Optimized Scheduling (Valley-Filling & Cost-Optimal Water-Filling)
 *
 * Mathematical Basis:
 * - Formulates EV charging as a convex quadratic + linear cost minimization problem:
 *     min  Sum_t [ (BaseLoad[t] + EVLoad[t])^2 + alpha * Price[t] * EVLoad[t] ]
 *   subject to:
 *     0 <= P_i[t] <= P_chg,  Sum_i 1(P_i[t] > 0) <= N_ports,
 *     BaseLoad[t] + Sum_i P_i[t] <= P_tx,  and arrival/departure/SOC constraints.
 * - Uses Least-Slack-First initialization followed by Iterative Coordinate-Descent
 *   Water-Filling (Gan-Topcu-Low style) with monotonic feasibility & objective checks.
 */
(function (global) {
  'use strict';

  const EVLab = (global.EVLab = global.EVLab || {});
  EVLab.algorithms = EVLab.algorithms || {};

  function runOptimized(params, baselinePeakKw = null) {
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

    // Weight balancing peak-shaving/valley-filling vs ToU electricity price
    // Scales smoothly with transformer limit so flat tariffs reduce purely to valley-filling.
    const priceWeight = params.tariff && params.tariff.mode === 'tou'
      ? Math.max(1.5, params.transformerLimitKw * 0.03)
      : 0;

    // Prepare EV metadata sorted by Least Slack First (tightest deadlines initialized first)
    const evMeta = params.evs
      .map((ev, index) => {
        const eligible = getEligibleSlots(ev);
        const { reqGridKwh } = getRequiredEnergies(ev, params.efficiency);
        const minSlotsNeeded = reqGridKwh / (params.chargerPowerKw * DT);
        const slack = eligible.length - minSlotsNeeded;
        return { ev, index, eligible, reqGridKwh, slack };
      })
      .sort((a, b) => a.slack - b.slack || a.ev.arrivalSlot - b.ev.arrivalSlot || a.index - b.index);

    /**
     * Computes total convex objective across all 96 slots.
     */
    function computeObjective() {
      let obj = 0;
      for (let t = 0; t < SLOTS_PER_DAY; t++) {
        const total = baseLoad[t] + evLoad[t];
        obj += total * total + 2 * priceWeight * priceSlots[t] * evLoad[t];
      }
      return obj;
    }

    /**
     * Water-filling solver for a single EV given current otherLoad and activePorts.
     * Returns { scheduleMap: Map<slot, power>, deliveredKwh: number }.
     */
    function solveWaterFillingForEv(eligible, reqGridKwh) {
      const candidates = [];
      let maxDeliverableKwh = 0;

      for (const t of eligible) {
        if (activePorts[t] >= params.numPorts) continue;
        const otherLoad = baseLoad[t] + evLoad[t];
        const headroom = Math.min(params.chargerPowerKw, Math.max(0, params.transformerLimitKw - otherLoad));
        if (headroom > 1e-4) {
          const marginalBase = otherLoad + priceWeight * priceSlots[t];
          candidates.push({ t, headroom, marginalBase });
          maxDeliverableKwh += headroom * DT;
        }
      }

      if (candidates.length === 0 || reqGridKwh <= 1e-6) {
        return { scheduleMap: new Map(), deliveredKwh: 0 };
      }

      const targetKwh = Math.min(reqGridKwh, maxDeliverableKwh);
      const scheduleMap = new Map();

      // If full capacity is needed, take full headroom in all candidate slots
      if (targetKwh >= maxDeliverableKwh - 1e-6) {
        let delivered = 0;
        for (const c of candidates) {
          if (c.headroom >= MIN_SLOT_POWER_KW || targetKwh - delivered <= c.headroom * DT + 1e-6) {
            scheduleMap.set(c.t, c.headroom);
            delivered += c.headroom * DT;
          }
        }
        return { scheduleMap, deliveredKwh: delivered };
      }

      // Binary search for optimal water level L
      let low = Infinity;
      let high = -Infinity;
      for (const c of candidates) {
        if (c.marginalBase < low) low = c.marginalBase;
        if (c.marginalBase + c.headroom > high) high = c.marginalBase + c.headroom;
      }

      for (let iter = 0; iter < 36; iter++) {
        const mid = 0.5 * (low + high);
        let energySum = 0;
        for (const c of candidates) {
          const p = Math.max(0, Math.min(c.headroom, mid - c.marginalBase));
          energySum += p * DT;
        }
        if (energySum < targetKwh) {
          low = mid;
        } else {
          high = mid;
        }
      }

      const optLevel = high;
      let delivered = 0;
      for (const c of candidates) {
        let p = Math.max(0, Math.min(c.headroom, optLevel - c.marginalBase));
        if (p >= MIN_SLOT_POWER_KW) {
          scheduleMap.set(c.t, p);
          delivered += p * DT;
        }
      }

      // Cleanly top up any tiny remainder discarded by MIN_SLOT_POWER_KW threshold
      let deficit = targetKwh - delivered;
      if (deficit > 1e-3) {
        candidates.sort((a, b) => a.marginalBase - b.marginalBase);
        for (const c of candidates) {
          if (deficit <= 1e-4) break;
          const cur = scheduleMap.get(c.t) || 0;
          if (cur === 0 && c.headroom < MIN_SLOT_POWER_KW && deficit / DT > c.headroom) continue;
          const add = Math.min(c.headroom - cur, deficit / DT);
          if (add > 1e-5 && (cur + add >= MIN_SLOT_POWER_KW || deficit / DT <= c.headroom)) {
            scheduleMap.set(c.t, cur + add);
            delivered += add * DT;
            deficit -= add * DT;
          }
        }
      }

      return { scheduleMap, deliveredKwh: delivered };
    }

    // Pass 0: Initial Least-Slack-First water-filling allocation
    for (const item of evMeta) {
      if (item.reqGridKwh <= 1e-6 || item.eligible.length === 0) continue;
      const { scheduleMap } = solveWaterFillingForEv(item.eligible, item.reqGridKwh);
      for (const [t, p] of scheduleMap.entries()) {
        evPowerMatrix[item.index][t] = p;
        evLoad[t] += p;
        activePorts[t] += 1;
      }
    }

    // Passes 1..15: Coordinate-descent water-filling refinement
    const MAX_PASSES = 15;
    for (let pass = 0; pass < MAX_PASSES; pass++) {
      let maxDelta = 0;

      for (const item of evMeta) {
        if (item.reqGridKwh <= 1e-6 || item.eligible.length === 0) continue;
        const idx = item.index;
        const oldObj = computeObjective();

        // Snapshot and remove EV's current schedule
        const oldSchedule = [];
        let oldDelivered = 0;
        for (const t of item.eligible) {
          const p = evPowerMatrix[idx][t];
          if (p > 0) {
            oldSchedule.push([t, p]);
            oldDelivered += p * DT;
            evPowerMatrix[idx][t] = 0;
            evLoad[t] -= p;
            activePorts[t] -= 1;
          }
        }

        // Solve water-filling against remaining load
        const { scheduleMap, deliveredKwh } = solveWaterFillingForEv(item.eligible, item.reqGridKwh);

        // Apply candidate schedule temporarily to check objective & feasibility
        for (const [t, p] of scheduleMap.entries()) {
          evPowerMatrix[idx][t] = p;
          evLoad[t] += p;
          activePorts[t] += 1;
        }
        const newObj = computeObjective();

        // Accept only if energy delivery is preserved/improved and objective decreases
        const accepts = deliveredKwh >= oldDelivered - 1e-3 &&
          (deliveredKwh > oldDelivered + 1e-3 || newObj < oldObj - 1e-4);

        if (accepts) {
          for (const [t, p] of oldSchedule) {
            const np = scheduleMap.get(t) || 0;
            maxDelta = Math.max(maxDelta, Math.abs(np - p));
          }
          for (const [t, np] of scheduleMap.entries()) {
            const op = oldSchedule.find((entry) => entry[0] === t)?.[1] || 0;
            maxDelta = Math.max(maxDelta, Math.abs(np - op));
          }
        } else {
          // Revert to old schedule
          for (const [t, p] of scheduleMap.entries()) {
            evPowerMatrix[idx][t] = 0;
            evLoad[t] -= p;
            activePorts[t] -= 1;
          }
          for (const [t, p] of oldSchedule) {
            evPowerMatrix[idx][t] = p;
            evLoad[t] += p;
            activePorts[t] += 1;
          }
        }
      }

      if (maxDelta < 1e-3) break;
    }

    return evaluateSchedule(
      'optimized',
      'Optimized (Valley-Filling & Cost)',
      params,
      evPowerMatrix,
      baselinePeakKw
    );
  }

  EVLab.algorithms.optimized = runOptimized;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { runOptimized };
  }
})(typeof window !== 'undefined' ? window : globalThis);
