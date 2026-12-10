/**
 * simulation.js
 * Unified Interactive Virtual Lab Engine for:
 * "EV Charging Station Scheduling and Grid Loading Optimization"
 *
 * Architecture:
 * - Single unified `appState` object
 * - Single `requestAnimationFrame` loop driving the scene, all 11 instruments (eased),
 *   oscilloscope strip chart, Gantt timeline, and 24-hour load profile chart.
 * - Supports mouse & touch via Pointer Events (rotary knobs, drag-and-drop EVs,
 *   clickable chargers/cars, time scrubber, and draggable Gantt blocks).
 */

(function () {
  "use strict";

  if (typeof CanvasRenderingContext2D !== "undefined" && !CanvasRenderingContext2D.prototype.roundRect) {
    CanvasRenderingContext2D.prototype.roundRect = function (x, y, w, h, r) {
      var radius = typeof r === "number" ? r : 0;
      radius = Math.min(radius, w / 2, h / 2);
      this.moveTo(x + radius, y);
      this.arcTo(x + w, y, x + w, y + h, radius);
      this.arcTo(x + w, y + h, x, y + h, radius);
      this.arcTo(x, y + h, x, y, radius);
      this.arcTo(x, y, x + w, y, radius);
      this.closePath();
      return this;
    };
  }

  // =========================================================================
  // Constants
  // =========================================================================
  var SLOTS_PER_DAY = 96;
  var DELTA_T = 0.25;
  var EV_CAPACITY_KWH = 40;
  var EV_TARGET_SOC = 90;
  var CHARGER_EFFICIENCY = 0.92;
  var AMBIENT_TEMP_C = 35.0;

  var BASE_LOAD_HOURLY = [
    60, 55, 50, 48, 50, 60, 80, 100,
    110, 105, 100, 100, 105, 100, 100, 105,
    120, 150, 180, 190, 170, 140, 100, 75
  ];

  // =========================================================================
  // Utilities & Seeded PRNG
  // =========================================================================
  function createSeededRng(seed) {
    var s = seed >>> 0;
    return function () {
      s += 0x6d2b79f5;
      var t = Math.imul(s ^ (s >>> 15), 1 | s);
      t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function sampleNormal(rng, mean, sd) {
    var u1 = Math.max(1e-7, rng());
    var u2 = rng();
    var z = Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
    return mean + z * sd;
  }

  function clamp(val, min, max) {
    return Math.max(min, Math.min(max, val));
  }

  function formatTimeFromSlot(slot) {
    var totalMin = Math.round(slot * 15);
    var hh = Math.floor(totalMin / 60);
    var mm = totalMin % 60;
    return (hh < 10 ? "0" : "") + hh + ":" + (mm < 10 ? "0" : "") + mm;
  }

  function getTariffInfo(slot, tariffType) {
    if (tariffType === "flat") {
      return { rate: 6, label: "Flat" };
    }
    var hour = (slot * DELTA_T) % 24;
    if (hour >= 18 && hour < 22) {
      return { rate: 9, label: "Peak" };
    }
    if (hour >= 6 && hour < 18) {
      return { rate: 6, label: "Normal" };
    }
    return { rate: 4, label: "Off-peak" };
  }

  // =========================================================================
  // WebAudio Sound Synthesizer (Zero external files)
  // =========================================================================
  var audioCtx = null;
  var lastAlarmMs = 0;

  function ensureAudioCtx() {
    if (!audioCtx && typeof window !== "undefined") {
      var Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx) audioCtx = new Ctx();
    }
    if (audioCtx && audioCtx.state === "suspended") {
      audioCtx.resume().catch(function () {});
    }
    return audioCtx;
  }

  function playClickSound(enabled) {
    if (!enabled) return;
    var ctx = ensureAudioCtx();
    if (!ctx) return;
    try {
      var osc = ctx.createOscillator();
      var gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(520, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(220, ctx.currentTime + 0.045);
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.045);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.05);
    } catch (e) {}
  }

  function playAlarmBeep(enabled) {
    if (!enabled) return;
    var now = performance.now();
    if (now - lastAlarmMs < 1500) return;
    lastAlarmMs = now;
    var ctx = ensureAudioCtx();
    if (!ctx) return;
    try {
      var osc = ctx.createOscillator();
      var gain = ctx.createGain();
      osc.type = "square";
      osc.frequency.setValueAtTime(780, ctx.currentTime);
      gain.gain.setValueAtTime(0.045, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.14);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.15);
    } catch (e) {}
  }

  // =========================================================================
  // Responsive Canvas Helper
  // =========================================================================
  function setupResponsiveCanvas(canvas, drawFn) {
    var dpr = window.devicePixelRatio || 1;
    var width = 0;
    var height = 0;

    function updateSize() {
      var rect = canvas.getBoundingClientRect();
      if (rect.width < 10 || rect.height < 10) return;
      dpr = window.devicePixelRatio || 1;
      width = Math.floor(rect.width);
      height = Math.floor(rect.height);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      drawFn(width, height, dpr);
    }

    if (typeof ResizeObserver !== "undefined") {
      var ro = new ResizeObserver(function () {
        updateSize();
      });
      ro.observe(canvas);
    } else {
      window.addEventListener("resize", updateSize);
    }

    updateSize();

    return {
      redraw: function () {
        if (width === 0 || height === 0) updateSize();
        else drawFn(width, height, dpr);
      },
      getSize: function () {
        return { width: width, height: height, dpr: dpr };
      }
    };
  }

  // =========================================================================
  // Simulation Engine
  // =========================================================================
  function getEffectiveBaseLoad(slot, events) {
    var hourFloat = slot * DELTA_T;
    var h0 = Math.floor(hourFloat) % 24;
    var h1 = (h0 + 1) % 24;
    var frac = hourFloat - Math.floor(hourFloat);
    var base = BASE_LOAD_HOURLY[h0] * (1 - frac) + BASE_LOAD_HOURLY[h1] * frac;
    if (events && events.heatWave) {
      base *= 1.3;
    }
    if (events && events.solarBoost && hourFloat >= 10 && hourFloat < 16) {
      base = Math.max(10, base - 40);
    }
    return base;
  }

  function generateScenarioEVs(params) {
    var patternSeedMap = { morning: 101, evening: 202, random: 303 };
    var seed = 4200 + params.numEVs * 17 + (patternSeedMap[params.arrivalPattern] || 101);
    var rng = createSeededRng(seed);

    var evs = [];
    for (var i = 0; i < params.numEVs; i++) {
      var arrivalHour;
      if (params.arrivalPattern === "morning") {
        arrivalHour = sampleNormal(rng, 8.5, 1.2);
      } else if (params.arrivalPattern === "evening") {
        arrivalHour = sampleNormal(rng, 18.5, 1.5);
      } else {
        arrivalHour = rng() * 21.0;
      }

      var arrivalSlot = clamp(Math.round(arrivalHour * 4), 0, 84);
      var initialSoC = 20 + rng() * 30;
      var batteryNeededKwh = EV_CAPACITY_KWH * ((EV_TARGET_SOC - initialSoC) / 100);
      var minGridSlots = Math.ceil((batteryNeededKwh / (params.chargerPower * CHARGER_EFFICIENCY)) / DELTA_T);
      var stayHours = 4 + rng() * 6;
      var staySlots = Math.max(minGridSlots + 2, Math.round(stayHours * 4));
      var departureSlot = Math.min(SLOTS_PER_DAY, arrivalSlot + staySlots);

      evs.push({
        id: i + 1,
        arrivalSlot: arrivalSlot,
        departureSlot: departureSlot,
        initialSoC: initialSoC,
        targetSoC: EV_TARGET_SOC,
        capacityKwh: EV_CAPACITY_KWH,
        priority: false
      });
    }

    evs.sort(function (a, b) {
      if (a.arrivalSlot !== b.arrivalSlot) return a.arrivalSlot - b.arrivalSlot;
      return a.id - b.id;
    });
    return evs;
  }

  function createSimState(params, evTemplates, chargerSettings) {
    var evStates = evTemplates.map(function (tpl) {
      return {
        id: tpl.id,
        arrivalSlot: tpl.arrivalSlot,
        departureSlot: tpl.departureSlot,
        initialSoC: tpl.initialSoC,
        soc: tpl.initialSoC,
        targetSoC: tpl.targetSoC,
        capacityKwh: tpl.capacityKwh,
        priority: !!tpl.priority,
        status: "scheduled",
        chargerIndex: -1,
        plugInSlot: -1,
        waitSlots: 0,
        energyDeliveredGridKwh: 0,
        costSoFar: 0,
        currentPowerKw: 0,
        partiallyCharged: false,
        forcedLeave: false
      };
    });

    var chargers = [];
    for (var c = 0; c < params.numChargers; c++) {
      var cfg = chargerSettings && chargerSettings[c] ? chargerSettings[c] : null;
      chargers.push({
        index: c,
        evId: null,
        powerKw: 0,
        disabled: cfg ? !!cfg.disabled : false,
        powerCap: cfg ? cfg.powerCap : params.chargerPower,
        energyDeliveredKwh: 0,
        snapFlash: 0
      });
    }

    return {
      currentSlot: 0,
      evs: evStates,
      chargers: chargers,
      queue: [],
      slotLogs: [],
      planAllocations: {},
      manualBlockOverrides: {}, // evId -> { shiftSlots: n } or explicit alloc array
      planAllocationsSynced: false,
      departingGhosts: [],
      peakHoldKw: 0,
      tempC: AMBIENT_TEMP_C,
      lifePct: 100.0
    };
  }

  function findEvById(simState, id) {
    for (var i = 0; i < simState.evs.length; i++) {
      if (simState.evs[i].id === id) return simState.evs[i];
    }
    return null;
  }

  function getNeededGridEnergyKwh(ev) {
    var remainingBatteryKwh = ev.capacityKwh * Math.max(0, ev.targetSoC - ev.soc) / 100;
    return remainingBatteryKwh / CHARGER_EFFICIENCY;
  }

  function recomputeOptimizedPlan(simState, params, events, fromSlot) {
    simState.planAllocations = {};
    if (params.mode !== "optimized") return;

    var pluggedEvs = [];
    for (var i = 0; i < simState.chargers.length; i++) {
      var ch = simState.chargers[i];
      if (!ch.disabled && ch.evId !== null) {
        var ev = findEvById(simState, ch.evId);
        if (ev && ev.status === "charging") {
          pluggedEvs.push({ ev: ev, charger: ch });
        }
      }
    }

    // Priority VIP first, then Earliest Deadline First (EDF)
    pluggedEvs.sort(function (a, b) {
      if (a.ev.priority !== b.ev.priority) return a.ev.priority ? -1 : 1;
      if (a.ev.departureSlot !== b.ev.departureSlot) return a.ev.departureSlot - b.ev.departureSlot;
      return a.ev.id - b.ev.id;
    });

    var plannedLoad = new Array(SLOTS_PER_DAY);
    for (var s = fromSlot; s < SLOTS_PER_DAY; s++) {
      plannedLoad[s] = getEffectiveBaseLoad(s, events);
    }

    // Apply any user-dragged manual block overrides first so live load reflects user drag
    for (var k = 0; k < pluggedEvs.length; k++) {
      var item = pluggedEvs[k];
      var override = simState.manualBlockOverrides[item.ev.id];
      if (override && Array.isArray(override)) {
        var allocCopy = override.slice();
        simState.planAllocations[item.ev.id] = allocCopy;
        for (var ms = fromSlot; ms < SLOTS_PER_DAY; ms++) {
          plannedLoad[ms] += allocCopy[ms] || 0;
        }
      }
    }

    for (var idx = 0; idx < pluggedEvs.length; idx++) {
      var targetEv = pluggedEvs[idx].ev;
      if (simState.planAllocations[targetEv.id]) continue; // already manually placed

      var chargerCap = Math.min(params.chargerPower, pluggedEvs[idx].charger.powerCap || params.chargerPower);
      var alloc = new Array(SLOTS_PER_DAY).fill(0);
      var neededGridKwh = getNeededGridEnergyKwh(targetEv);
      var endSlot = Math.min(SLOTS_PER_DAY, targetEv.departureSlot);

      var candidateSlots = [];
      for (var slot = fromSlot; slot < endSlot; slot++) {
        candidateSlots.push(slot);
      }

      candidateSlots.sort(function (a, b) {
        var ta = getTariffInfo(a, params.tariff).rate;
        var tb = getTariffInfo(b, params.tariff).rate;
        if (ta !== tb) return ta - tb;
        var diffLoad = plannedLoad[a] - plannedLoad[b];
        if (Math.abs(diffLoad) > 1e-4) return diffLoad;
        return a - b;
      });

      for (var c = 0; c < candidateSlots.length && neededGridKwh > 1e-6; c++) {
        var sl = candidateSlots[c];
        var headroom = Math.max(0, params.gridLimit - plannedLoad[sl]);
        var maxEnergyThisSlot = Math.min(chargerCap, headroom) * DELTA_T;
        if (maxEnergyThisSlot <= 1e-6) continue;

        var usedEnergy = Math.min(neededGridKwh, maxEnergyThisSlot);
        var powerKw = usedEnergy / DELTA_T;
        alloc[sl] = powerKw;
        plannedLoad[sl] += powerKw;
        neededGridKwh -= usedEnergy;
      }

      simState.planAllocations[targetEv.id] = alloc;
    }
  }

  function stepSimulationSlot(simState, params, events, breakerOn) {
    var t = simState.currentSlot;
    if (t >= SLOTS_PER_DAY) return false;

    var newlyPlugged = false;
    var gridLive = breakerOn && !(events && events.powerCutSlotsLeft > 0);
    if (events && events.powerCutSlotsLeft > 0) {
      events.powerCutSlotsLeft -= 1;
    }

    // 1. Departures or completed EVs at chargers
    for (var i = 0; i < simState.chargers.length; i++) {
      var ch = simState.chargers[i];
      if (ch.evId !== null) {
        var activeEv = findEvById(simState, ch.evId);
        if (activeEv) {
          var isFull = activeEv.soc >= activeEv.targetSoC - 0.05;
          var isDeparting = t >= activeEv.departureSlot;
          if (isFull || isDeparting) {
            if (!isFull && isDeparting) activeEv.partiallyCharged = true;
            activeEv.status = "done";
            activeEv.currentPowerKw = 0;
            activeEv.chargerIndex = -1;
            simState.departingGhosts.push({ id: activeEv.id, soc: activeEv.soc, progress: 0 });
            ch.evId = null;
            ch.powerKw = 0;
          }
        }
      }
    }

    // Remove queued EVs whose departure passed
    var remainingQueue = [];
    for (var q = 0; q < simState.queue.length; q++) {
      var qEv = findEvById(simState, simState.queue[q]);
      if (qEv) {
        if (t >= qEv.departureSlot) {
          qEv.partiallyCharged = true;
          qEv.status = "done";
        } else {
          remainingQueue.push(qEv.id);
        }
      }
    }
    simState.queue = remainingQueue;

    // 2. Enqueue newly arriving EVs
    for (var e = 0; e < simState.evs.length; e++) {
      var ev = simState.evs[e];
      if (ev.status === "scheduled" && ev.arrivalSlot <= t) {
        if (t >= ev.departureSlot) {
          ev.partiallyCharged = true;
          ev.status = "done";
        } else {
          ev.status = "queued";
          if (ev.priority) simState.queue.unshift(ev.id);
          else simState.queue.push(ev.id);
        }
      }
    }

    // 3. Assign free enabled chargers (FIFO, respecting VIP priority at front)
    for (var c = 0; c < simState.chargers.length; c++) {
      var charger = simState.chargers[c];
      if (!charger.disabled && charger.evId === null && simState.queue.length > 0) {
        var nextId = simState.queue.shift();
        var nextEv = findEvById(simState, nextId);
        if (nextEv) {
          nextEv.status = "charging";
          nextEv.chargerIndex = c;
          nextEv.plugInSlot = t;
          charger.evId = nextEv.id;
          newlyPlugged = true;
        }
      }
    }

    // 4. Recompute optimized schedule if needed
    if (params.mode === "optimized" && (newlyPlugged || !simState.planAllocationsSynced)) {
      recomputeOptimizedPlan(simState, params, events, t);
      simState.planAllocationsSynced = true;
    }

    // 5. Execute slot charging
    var evLoadKw = 0;
    var activeChargersCount = 0;
    var tariffInfo = getTariffInfo(t, params.tariff);

    for (var ci = 0; ci < simState.chargers.length; ci++) {
      var cObj = simState.chargers[ci];
      cObj.powerKw = 0;
      if (gridLive && !cObj.disabled && cObj.evId !== null) {
        var cEv = findEvById(simState, cObj.evId);
        if (cEv && cEv.status === "charging") {
          var cap = Math.min(params.chargerPower, cObj.powerCap || params.chargerPower);
          var neededGridKwh = getNeededGridEnergyKwh(cEv);
          var powerKw = 0;

          if (params.mode === "uncoordinated") {
            powerKw = Math.min(cap, neededGridKwh / DELTA_T);
          } else {
            var alloc = simState.planAllocations[cEv.id];
            if (alloc) {
              powerKw = Math.min(alloc[t] || 0, cap, neededGridKwh / DELTA_T);
            }
          }

          if (powerKw > 1e-5) {
            var gridEnergy = powerKw * DELTA_T;
            var batteryEnergy = gridEnergy * CHARGER_EFFICIENCY;
            cEv.energyDeliveredGridKwh += gridEnergy;
            cEv.costSoFar += gridEnergy * tariffInfo.rate;
            cEv.soc = Math.min(cEv.targetSoC, cEv.soc + (batteryEnergy / cEv.capacityKwh) * 100);
            cEv.currentPowerKw = powerKw;
            cObj.powerKw = powerKw;
            cObj.energyDeliveredKwh += gridEnergy;
            evLoadKw += powerKw;
            activeChargersCount += 1;
          } else {
            cEv.currentPowerKw = 0;
          }
        }
      } else if (cObj.evId !== null) {
        var pausedEv = findEvById(simState, cObj.evId);
        if (pausedEv) pausedEv.currentPowerKw = 0;
      }
    }

    // Waiting time tracking
    for (var qi = 0; qi < simState.queue.length; qi++) {
      var queuedEv = findEvById(simState, simState.queue[qi]);
      if (queuedEv) queuedEv.waitSlots += 1;
    }

    var baseLoadKw = gridLive ? getEffectiveBaseLoad(t, events) : 0;
    var totalLoadKw = baseLoadKw + evLoadKw;
    var evCost = evLoadKw * tariffInfo.rate * DELTA_T;

    if (totalLoadKw > simState.peakHoldKw) {
      simState.peakHoldKw = totalLoadKw;
    }

    // First-order thermal & transformer life model
    var loadRatio = totalLoadKw / Math.max(1, params.gridLimit);
    var targetTemp = AMBIENT_TEMP_C;
    if (gridLive) {
      if (loadRatio > 0.8) {
        targetTemp = AMBIENT_TEMP_C + (loadRatio - 0.5) * 110;
      } else {
        targetTemp = AMBIENT_TEMP_C + loadRatio * 22;
      }
    }
    simState.tempC += (targetTemp - simState.tempC) * (gridLive && loadRatio > 0.8 ? 0.22 : 0.14);

    if (gridLive) {
      var wear = 0.02;
      if (loadRatio > 1.0 || simState.tempC > 90) {
        wear = 0.25 + Math.max(0, loadRatio - 1.0) * 1.4;
      }
      simState.lifePct = Math.max(0, simState.lifePct - wear);
    }

    simState.slotLogs.push({
      slot: t,
      timeLabel: formatTimeFromSlot(t),
      baseLoad: baseLoadKw,
      evLoad: evLoadKw,
      totalLoad: totalLoadKw,
      activeChargers: activeChargersCount,
      queueLength: simState.queue.length,
      tariff: tariffInfo.rate,
      tariffLabel: tariffInfo.label,
      cost: evCost,
      gridLimit: params.gridLimit
    });

    simState.currentSlot += 1;
    return true;
  }

  function runFullSimulation(paramsOverride, evTemplates, eventsOverride, chargerSettings) {
    var st = createSimState(paramsOverride, evTemplates, chargerSettings);
    var evCopy = eventsOverride ? { heatWave: !!eventsOverride.heatWave, solarBoost: !!eventsOverride.solarBoost, powerCutSlotsLeft: 0 } : null;
    while (st.currentSlot < SLOTS_PER_DAY) {
      stepSimulationSlot(st, paramsOverride, evCopy, true);
    }
    for (var i = 0; i < st.evs.length; i++) {
      if (st.evs[i].soc < st.evs[i].targetSoC - 0.1) {
        st.evs[i].partiallyCharged = true;
      }
    }
    return { state: st, metrics: computeMetrics(st, paramsOverride) };
  }

  function computeMetrics(simState, params) {
    var logs = simState.slotLogs;
    var n = logs.length;
    if (n === 0) {
      return {
        peakLoad: 0,
        avgLoad: 0,
        par: 0,
        totalEnergy: 0,
        totalCost: 0,
        avgWaitMin: 0,
        fullyCharged: 0,
        totalEVs: simState.evs.length,
        partiallyCharged: 0,
        overloadHours: 0
      };
    }

    var peak = 0;
    var sumLoad = 0;
    var sumEnergy = 0;
    var sumCost = 0;
    var overloadSlots = 0;

    for (var i = 0; i < n; i++) {
      var l = logs[i];
      if (l.totalLoad > peak) peak = l.totalLoad;
      sumLoad += l.totalLoad;
      sumEnergy += l.evLoad * DELTA_T;
      sumCost += l.cost;
      if (l.totalLoad > params.gridLimit + 0.01) overloadSlots += 1;
    }

    var avg = sumLoad / n;
    var par = avg > 0 ? peak / avg : 0;

    var totalWaitSlots = 0;
    var arrivedCount = 0;
    var fullyCharged = 0;
    var partiallyCharged = 0;

    for (var e = 0; e < simState.evs.length; e++) {
      var ev = simState.evs[e];
      if (ev.status !== "scheduled") {
        arrivedCount += 1;
        totalWaitSlots += ev.waitSlots;
      }
      if (ev.soc >= ev.targetSoC - 0.1) {
        fullyCharged += 1;
      } else if (ev.partiallyCharged || (simState.currentSlot >= SLOTS_PER_DAY && ev.soc < ev.targetSoC - 0.1)) {
        partiallyCharged += 1;
      }
    }

    return {
      peakLoad: peak,
      avgLoad: avg,
      par: par,
      totalEnergy: sumEnergy,
      totalCost: sumCost,
      avgWaitMin: arrivedCount > 0 ? (totalWaitSlots * 15) / arrivedCount : 0,
      fullyCharged: fullyCharged,
      totalEVs: simState.evs.length,
      partiallyCharged: partiallyCharged,
      overloadHours: overloadSlots * DELTA_T
    };
  }

  // =========================================================================
  // Analog Dial Drawing Helpers for Instruments
  // =========================================================================
  function drawSemicircleDial(ctx, w, h, opts) {
    ctx.clearRect(0, 0, w, h);
    var cx = w / 2;
    var cy = h * 0.82;
    var radius = Math.min(w * 0.42, h * 0.68);
    var startAngle = Math.PI;
    var endAngle = 2 * Math.PI;

    function valToAngle(v) {
      var frac = clamp((v - opts.min) / Math.max(1e-6, opts.max - opts.min), 0, 1);
      return startAngle + frac * Math.PI;
    }

    // Background arc
    ctx.lineWidth = 10;
    ctx.lineCap = "butt";

    if (opts.zones) {
      opts.zones.forEach(function (z) {
        ctx.strokeStyle = z.color;
        ctx.beginPath();
        ctx.arc(cx, cy, radius, valToAngle(z.from), valToAngle(z.to));
        ctx.stroke();
      });
    } else {
      ctx.strokeStyle = "#cbd5e1";
      ctx.beginPath();
      ctx.arc(cx, cy, radius, startAngle, endAngle);
      ctx.stroke();
    }

    // Tick marks & min/max labels
    ctx.strokeStyle = "#475569";
    ctx.lineWidth = 1.2;
    for (var i = 0; i <= 4; i++) {
      var tickA = startAngle + (i / 4) * Math.PI;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(tickA) * (radius - 8), cy + Math.sin(tickA) * (radius - 8));
      ctx.lineTo(cx + Math.cos(tickA) * (radius + 6), cy + Math.sin(tickA) * (radius + 6));
      ctx.stroke();
    }

    ctx.fillStyle = "#64748b";
    ctx.font = "10px Arial, sans-serif";
    ctx.textAlign = "left";
    ctx.fillText(String(opts.min), cx - radius - 4, cy + 12);
    ctx.textAlign = "right";
    ctx.fillText(String(opts.max), cx + radius + 4, cy + 12);

    // Optional limit marker
    if (typeof opts.limitVal === "number") {
      var limA = valToAngle(opts.limitVal);
      ctx.strokeStyle = "#c92a2a";
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(limA) * (radius - 10), cy + Math.sin(limA) * (radius - 10));
      ctx.lineTo(cx + Math.cos(limA) * (radius + 9), cy + Math.sin(limA) * (radius + 9));
      ctx.stroke();
    }

    // Optional Max-Hold Peak Pointer
    if (typeof opts.peakHoldVal === "number" && opts.peakHoldVal > opts.min) {
      var pkA = valToAngle(opts.peakHoldVal);
      ctx.save();
      ctx.strokeStyle = "rgba(201, 42, 42, 0.78)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(pkA) * (radius - 3), cy + Math.sin(pkA) * (radius - 3));
      ctx.stroke();
      ctx.restore();
    }

    // Active Needle
    var needleA = valToAngle(opts.value);
    ctx.strokeStyle = opts.off ? "#94a3b8" : "#1e293b";
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(needleA) * (radius - 5), cy + Math.sin(needleA) * (radius - 5));
    ctx.stroke();

    // Pivot cap
    ctx.fillStyle = "#f26b0f";
    ctx.beginPath();
    ctx.arc(cx, cy, 4.5, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawTariffClock(ctx, w, h, slot, tariffInfo, breakerOn) {
    ctx.clearRect(0, 0, w, h);
    var cx = w / 2;
    var cy = h / 2;
    var r = Math.min(w, h) * 0.4;

    // Clock face
    ctx.fillStyle = "#ffffff";
    ctx.strokeStyle = "#94a3b8";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Hour marks
    ctx.strokeStyle = "#64748b";
    for (var i = 0; i < 12; i++) {
      var a = (i / 12) * Math.PI * 2 - Math.PI / 2;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * (r - 5), cy + Math.sin(a) * (r - 5));
      ctx.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
      ctx.stroke();
    }

    // 24h hand angle
    var hourFrac = (slot * DELTA_T) / 24;
    var handA = hourFrac * Math.PI * 2 - Math.PI / 2;
    ctx.strokeStyle = "#3a8fc4";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(handA) * (r * 0.72), cy + Math.sin(handA) * (r * 0.72));
    ctx.stroke();

    ctx.fillStyle = "#3b5a7a";
    ctx.beginPath();
    ctx.arc(cx, cy, 3.5, 0, Math.PI * 2);
    ctx.fill();

    // Coloured Tariff Lamp in corner
    var lampColor = "#cbd5e1";
    if (breakerOn) {
      if (tariffInfo.label === "Off-peak") lampColor = "#22c55e";
      else if (tariffInfo.label === "Peak") lampColor = "#ef4444";
      else lampColor = "#eab308";
    }
    ctx.fillStyle = lampColor;
    ctx.strokeStyle = "#64748b";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(w - 16, 16, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  function drawOscilloscope(ctx, w, h, history, gridLimit, breakerOn) {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(0, 0, w, h);

    // Subtle oscilloscope grid
    ctx.strokeStyle = "rgba(56, 189, 248, 0.14)";
    ctx.lineWidth = 1;
    for (var gx = 0; gx <= 8; gx++) {
      var x = (gx / 8) * w;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (var gy = 0; gy <= 4; gy++) {
      var y = (gy / 4) * h;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    var maxY = Math.max(gridLimit * 1.25, 250);
    for (var i = 0; i < history.length; i++) {
      if (history[i] > maxY) maxY = history[i] * 1.1;
    }

    // Limit line
    var limY = h - (gridLimit / maxY) * (h - 14) - 7;
    ctx.save();
    ctx.strokeStyle = "rgba(239, 68, 68, 0.8)";
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(0, limY);
    ctx.lineTo(w, limY);
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = "#94a3b8";
    ctx.font = "10px monospace";
    ctx.fillText("Limit " + gridLimit + " kW", 6, Math.max(12, limY - 4));

    if (!breakerOn || history.length < 2) return;

    // Live waveform trace
    ctx.strokeStyle = "#4ade80";
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (var k = 0; k < history.length; k++) {
      var px = (k / (history.length - 1)) * w;
      var py = h - (history[k] / maxY) * (h - 14) - 7;
      if (k === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
  }

  // =========================================================================
  // Main App Initialization
  // =========================================================================
  document.addEventListener("DOMContentLoaded", function () {
    var root = document.getElementById("sim-root");
    if (!root) return;

    // Single Unified State
    var appState = {
      params: {
        numEVs: 20,
        numChargers: 4,
        chargerPower: 11,
        arrivalPattern: "evening",
        gridLimit: 300,
        tariff: "tou",
        mode: "uncoordinated",
        speed: 2
      },
      events: {
        heatWave: false,
        solarBoost: false,
        powerCutSlotsLeft: 0
      },
      chargerSettings: [],
      evTemplates: [],
      sim: null,
      breakerOn: true,
      soundOn: false,
      showScheduler: false,
      isRunning: false,
      isComparing: false,
      comparisonResults: null,
      selectedChargerIdx: 0,
      inspectedChargerIdx: null,
      inspectedEvId: null,
      notebook: [],
      eventLog: [{ time: "00:00", text: "Lab bench initialized. Ready to start simulation." }],
      instruments: {
        loadNeedle: 0,
        peakHoldNeedle: 0,
        voltNeedle: 415,
        ampNeedle: 0,
        wattDisplay: 0,
        energyDisplay: 0,
        costDisplay: 0,
        tempDisplay: AMBIENT_TEMP_C,
        lifeDisplay: 100,
        oscHistory: new Array(40).fill(0)
      },
      anim: {
        dashOffset: 0,
        blinkPhase: 0,
        chargerHitboxes: [],
        evHitboxes: [],
        queueHitboxes: [],
        dragState: null
      },
      gantt: {
        hitBlocks: [],
        dragBlock: null
      },
      lastStepTime: 0
    };

    function syncChargerSettingsCount() {
      var list = [];
      for (var i = 0; i < appState.params.numChargers; i++) {
        var existing = appState.chargerSettings[i];
        list.push({
          disabled: existing ? !!existing.disabled : false,
          powerCap: existing ? existing.powerCap : appState.params.chargerPower
        });
      }
      appState.chargerSettings = list;
      if (appState.selectedChargerIdx >= appState.params.numChargers) {
        appState.selectedChargerIdx = 0;
      }
    }

    syncChargerSettingsCount();
    appState.evTemplates = generateScenarioEVs(appState.params);
    appState.sim = createSimState(appState.params, appState.evTemplates, appState.chargerSettings);

    // Build mechanical odometer drums once
    var odoContainer = document.getElementById("inst-odometer");
    var odoStrips = [];
    function initOdometer() {
      if (!odoContainer) return;
      odoContainer.innerHTML = "";
      odoStrips = [];
      for (var d = 0; d < 5; d++) {
        if (d === 4) {
          var dot = document.createElement("span");
          dot.className = "odo-dot";
          dot.textContent = ".";
          odoContainer.appendChild(dot);
        }
        var drum = document.createElement("div");
        drum.className = "odo-drum" + (d === 4 ? " decimal" : "");
        var strip = document.createElement("div");
        strip.className = "odo-strip";
        var html = "";
        for (var n = 0; n <= 9; n++) {
          html += "<div>" + n + "</div>";
        }
        strip.innerHTML = html;
        drum.appendChild(strip);
        odoContainer.appendChild(drum);
        odoStrips.push(strip);
      }
    }
    initOdometer();

    function updateOdometerDigits(kwhVal) {
      var clamped = clamp(kwhVal, 0, 9999.9);
      var tenths = Math.round(clamped * 10);
      var str = String(tenths).padStart(5, "0");
      for (var i = 0; i < odoStrips.length; i++) {
        var digit = parseInt(str[i], 10) || 0;
        var h = odoStrips[i].parentElement.clientHeight || 36;
        odoStrips[i].style.transform = "translateY(" + (-digit * h) + "px)";
      }
    }

    // Event Logging helper
    var elEventLog = document.getElementById("event-log");
    var elEventBanner = document.getElementById("event-banner");
    function addEventLog(text) {
      var timeStr = formatTimeFromSlot(appState.sim.currentSlot);
      appState.eventLog.unshift({ time: timeStr, text: text });
      if (appState.eventLog.length > 30) appState.eventLog.pop();
      if (elEventLog) {
        elEventLog.innerHTML = appState.eventLog
          .map(function (item) {
            return '<div class="event-log-item"><strong>[' + item.time + ']</strong> ' + item.text + "</div>";
          })
          .join("");
      }
    }

    function showEventBanner(msg) {
      if (!elEventBanner) return;
      if (msg) {
        elEventBanner.textContent = msg;
        elEventBanner.classList.add("visible");
      } else {
        elEventBanner.textContent = "";
        elEventBanner.classList.remove("visible");
      }
    }

    // =========================================================================
    // DOM Element References & Sync Helpers
    // =========================================================================
    var elEvsSlider = document.getElementById("ctrl-evs");
    var elEvsVal = document.getElementById("val-evs");
    var elChargersSlider = document.getElementById("ctrl-chargers");
    var elChargersVal = document.getElementById("val-chargers");
    var elPowerSelect = document.getElementById("ctrl-power");
    var elLimitSlider = document.getElementById("ctrl-limit");
    var elLimitVal = document.getElementById("val-limit");
    var elClock = document.getElementById("sim-clock");
    var elProgress = document.getElementById("sim-progress");
    var elScrubber = document.getElementById("time-scrubber");
    var elScrubberLbl = document.getElementById("scrubber-time-label");
    var elStatusBanner = document.getElementById("sim-status-banner");
    var elObsBox = document.getElementById("sim-observation");
    var elComparePanel = document.getElementById("compare-panel");
    var elCompareBody = document.getElementById("compare-table-body");
    var elReadingsBody = document.getElementById("readings-table-body");

    var btnStart = document.getElementById("btn-start");
    var btnPause = document.getElementById("btn-pause");
    var btnStopEmerg = document.getElementById("btn-emergency-stop");
    var btnReset = document.getElementById("btn-reset");
    var btnStep = document.getElementById("btn-step");
    var btnStepBack = document.getElementById("btn-step-back");
    var btnCompare = document.getElementById("btn-compare");
    var btnCsv = document.getElementById("btn-csv");

    var mobStart = document.getElementById("mob-start");
    var mobPause = document.getElementById("mob-pause");
    var mobStop = document.getElementById("mob-stop");

    var btnBreaker = document.getElementById("btn-breaker");
    var elBreakerText = document.getElementById("breaker-state-text");
    var btnSound = document.getElementById("btn-sound");
    var btnToggleScheduler = document.getElementById("btn-toggle-scheduler");
    var elSchedulerPanel = document.getElementById("scheduler-panel");

    // Rotary Knob Elements
    var knobLimit = document.getElementById("knob-limit");
    var knobLimitDial = document.getElementById("knob-limit-dial");
    var knobLimitReadout = document.getElementById("knob-limit-readout");
    var knobPower = document.getElementById("knob-power");
    var knobPowerDial = document.getElementById("knob-power-dial");
    var knobPowerReadout = document.getElementById("knob-power-readout");

    function updateKnobsVisual() {
      var limFrac = (appState.params.gridLimit - 150) / (500 - 150);
      var limDeg = -135 + limFrac * 270;
      if (knobLimitDial) knobLimitDial.style.transform = "rotate(" + limDeg + "deg)";
      if (knobLimitReadout) knobLimitReadout.textContent = appState.params.gridLimit + " kW";
      if (knobLimit) knobLimit.setAttribute("aria-valuenow", String(appState.params.gridLimit));
      if (elLimitSlider) elLimitSlider.value = String(appState.params.gridLimit);
      if (elLimitVal) elLimitVal.textContent = appState.params.gridLimit + " kW";

      var pwrIdx = appState.params.chargerPower === 7 ? 0 : appState.params.chargerPower === 11 ? 1 : 2;
      var pwrDeg = -90 + pwrIdx * 90;
      if (knobPowerDial) knobPowerDial.style.transform = "rotate(" + pwrDeg + "deg)";
      if (knobPowerReadout) knobPowerReadout.textContent = appState.params.chargerPower + " kW";
      if (knobPower) knobPower.setAttribute("aria-valuenow", String(appState.params.chargerPower));
      if (elPowerSelect) elPowerSelect.value = String(appState.params.chargerPower);
    }

    function syncPlayButtons() {
      btnStart.disabled = appState.isRunning;
      btnPause.disabled = !appState.isRunning;
      if (mobStart) mobStart.disabled = appState.isRunning;
      if (mobPause) mobPause.disabled = !appState.isRunning;
    }

    function updateSegmentedButtons(groupId, value) {
      var group = document.getElementById(groupId);
      if (!group) return;
      group.querySelectorAll("button[data-val]").forEach(function (b) {
        var active = b.getAttribute("data-val") === String(value);
        b.classList.toggle("active", active);
        b.setAttribute("aria-pressed", String(active));
      });
    }

    // =========================================================================
    // Canvas Renderers: Live Scene, 24h Chart, Instruments, Gantt, Results
    // =========================================================================
    var animCanvas = document.getElementById("sim-anim-canvas");
    var animController = setupResponsiveCanvas(animCanvas, drawLiveScene);

    function drawCar(ctx, x, y, w, h, color, soc, label, isVip, highlightRing) {
      ctx.save();
      if (highlightRing) {
        ctx.strokeStyle = "#f26b0f";
        ctx.lineWidth = 2.5;
        ctx.strokeRect(x - 3, y - 14, w + 6, h + 18);
      }
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.roundRect(x, y + h * 0.35, w, h * 0.45, 4);
      ctx.fill();
      ctx.beginPath();
      ctx.roundRect(x + w * 0.18, y + h * 0.08, w * 0.62, h * 0.34, 3);
      ctx.fill();
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(x + w * 0.24, y + h * 0.14, w * 0.5, h * 0.2);
      ctx.fillStyle = "#222222";
      ctx.beginPath();
      ctx.arc(x + w * 0.24, y + h * 0.84, h * 0.15, 0, Math.PI * 2);
      ctx.arc(x + w * 0.76, y + h * 0.84, h * 0.15, 0, Math.PI * 2);
      ctx.fill();

      if (typeof soc === "number") {
        var barW = w;
        var barH = 6;
        var barY = y - 10;
        ctx.fillStyle = "#e6e9ed";
        ctx.fillRect(x, barY, barW, barH);
        ctx.fillStyle = soc >= 85 ? "#2e8540" : "#3a8fc4";
        ctx.fillRect(x, barY, barW * clamp(soc / 100, 0, 1), barH);
        ctx.strokeStyle = "#888888";
        ctx.lineWidth = 0.8;
        ctx.strokeRect(x, barY, barW, barH);

        ctx.fillStyle = "#222222";
        ctx.font = "bold 10px Arial, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText((isVip ? "VIP " : "") + Math.round(soc) + "%", x + barW / 2, barY - 3);
      }

      if (label) {
        ctx.fillStyle = "#ffffff";
        ctx.font = "bold 9px Arial, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(label, x + w / 2, y + h * 0.66);
      }
      ctx.restore();
    }

    function drawLiveScene(width, height, dpr) {
      var ctx = animCanvas.getContext("2d");
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      var state = appState.sim;
      var params = appState.params;
      var gridLive = appState.breakerOn && appState.events.powerCutSlotsLeft === 0;
      var lastLog = state.slotLogs.length > 0 ? state.slotLogs[state.slotLogs.length - 1] : null;
      var totalLoad = gridLive ? (lastLog ? lastLog.totalLoad : getEffectiveBaseLoad(state.currentSlot, appState.events)) : 0;
      var baseLoad = gridLive ? (lastLog ? lastLog.baseLoad : getEffectiveBaseLoad(state.currentSlot, appState.events)) : 0;
      var evLoad = gridLive && lastLog ? lastLog.evLoad : 0;
      var tariffInfo = getTariffInfo(Math.min(95, state.currentSlot), params.tariff);
      var loadRatio = totalLoad / Math.max(1, params.gridLimit);
      var isOverload = gridLive && totalLoad > params.gridLimit + 0.01;

      var lineColor = !gridLive ? "#94a3b8" : loadRatio > 1 ? "#c92a2a" : loadRatio >= 0.7 ? "#f26b0f" : "#2e8540";

      appState.anim.chargerHitboxes = [];
      appState.anim.evHitboxes = [];
      appState.anim.queueHitboxes = [];

      // Clock & Tariff Badge (responsive sizing for narrow 390px mobile canvas)
      var isNarrow = width < 460;
      var clkX = isNarrow ? 8 : 12;
      var clkW = isNarrow ? 120 : 148;
      ctx.fillStyle = "#f4f7fa";
      ctx.strokeStyle = "#d0d7de";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(clkX, 10, clkW, 48, 4);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = "#3a8fc4";
      ctx.font = isNarrow ? "bold 12px Arial, sans-serif" : "bold 15px Arial, sans-serif";
      ctx.textAlign = "left";
      ctx.fillText("Time: " + formatTimeFromSlot(state.currentSlot), clkX + 8, 30);

      var badgeColor = !gridLive ? "#64748b" : tariffInfo.label === "Off-peak" ? "#2e8540" : tariffInfo.label === "Peak" ? "#c92a2a" : "#3b5a7a";
      ctx.fillStyle = badgeColor;
      ctx.font = isNarrow ? "bold 9.5px Arial, sans-serif" : "bold 11px Arial, sans-serif";
      ctx.fillText(tariffInfo.label + " (Rs " + tariffInfo.rate + "/kWh)", clkX + 8, 47);

      // Transformer Box (glows red on overload)
      var txW = isNarrow ? Math.max(150, width - clkW - 24) : Math.min(265, Math.max(185, width * 0.36));
      var txH = 62;
      var txX = isNarrow ? clkX + clkW + 8 : Math.max(170, (width - txW) / 2);
      var txY = 10;

      ctx.save();
      if (isOverload) {
        ctx.shadowColor = "rgba(201, 42, 42, 0.55)";
        ctx.shadowBlur = 14;
      }
      ctx.fillStyle = !gridLive ? "#e2e8f0" : isOverload ? "#fff5f5" : "#f8f9fa";
      ctx.strokeStyle = isOverload ? "#c92a2a" : "#3b5a7a";
      ctx.lineWidth = isOverload ? 2.2 : 1.5;
      ctx.beginPath();
      ctx.roundRect(txX, txY, txW, txH, 5);
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      ctx.strokeStyle = gridLive ? "#3a8fc4" : "#94a3b8";
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(txX + 18, txY + 24, 7, 0, Math.PI * 2);
      ctx.arc(txX + 28, txY + 24, 7, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = "#222222";
      ctx.font = isNarrow ? "bold 10.5px Arial, sans-serif" : "bold 12px Arial, sans-serif";
      ctx.textAlign = "left";
      ctx.fillText("Grid / Transformer", txX + (isNarrow ? 34 : 42), txY + 21);

      ctx.fillStyle = isOverload ? "#c92a2a" : "#3b5a7a";
      ctx.font = isNarrow ? "bold 9.5px Arial, sans-serif" : "bold 11px Arial, sans-serif";
      ctx.fillText(
        Math.round(totalLoad) + " / " + params.gridLimit + " kW" + (isNarrow ? "" : " (Base: " + Math.round(baseLoad) + ")"),
        txX + (isNarrow ? 34 : 42),
        txY + 37
      );

      var lbX = txX + 12;
      var lbY = txY + 46;
      var lbW = txW - 24;
      ctx.fillStyle = "#e0e0e0";
      ctx.fillRect(lbX, lbY, lbW, 8);
      ctx.fillStyle = lineColor;
      ctx.fillRect(lbX, lbY, lbW * clamp(loadRatio, 0, 1), 8);

      var showBlink = Math.floor(appState.anim.blinkPhase / 18) % 2 === 0;
      if (isOverload && showBlink) {
        ctx.fillStyle = "#c92a2a";
        ctx.beginPath();
        ctx.roundRect(txX + txW - 82, txY - 4, 80, 18, 3);
        ctx.fill();
        ctx.fillStyle = "#ffffff";
        ctx.font = "bold 10px Arial, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText("OVERLOAD", txX + txW - 42, txY + 9);
      } else if (gridLive && params.mode === "optimized" && !isOverload) {
        ctx.fillStyle = "#2e8540";
        ctx.beginPath();
        ctx.roundRect(txX + txW - 84, txY - 4, 82, 18, 3);
        ctx.fill();
        ctx.fillStyle = "#ffffff";
        ctx.font = "bold 10px Arial, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText("Within Limit", txX + txW - 43, txY + 9);
      }

      // Charging Stations Layout
      var nChargers = params.numChargers;
      var cols = width < 560 && nChargers > 5 ? Math.ceil(nChargers / 2) : nChargers;
      var stationAreaTop = 108;
      var stationAreaW = width - 40;
      var stW = Math.min(72, Math.max(40, (stationAreaW - (cols - 1) * 10) / cols));
      var stH = 44;
      var gapX = cols > 1 ? Math.min(18, (stationAreaW - cols * stW) / (cols - 1)) : 0;
      var totalRowW = cols * stW + (cols - 1) * gapX;
      var startX = (width - totalRowW) / 2;
      var busY = 88;

      ctx.strokeStyle = lineColor;
      ctx.lineWidth = gridLive ? Math.max(2, Math.min(6, 2 + (evLoad / Math.max(1, params.gridLimit)) * 5)) : 1.5;
      ctx.beginPath();
      ctx.moveTo(txX + txW / 2, txY + txH);
      ctx.lineTo(txX + txW / 2, busY);
      ctx.stroke();

      if (cols > 1) {
        ctx.beginPath();
        ctx.moveTo(startX + stW / 2, busY);
        ctx.lineTo(startX + (cols - 1) * (stW + gapX) + stW / 2, busY);
        ctx.stroke();
      }

      for (var c = 0; c < nChargers; c++) {
        var r = Math.floor(c / cols);
        var col = c % cols;
        var sx = startX + col * (stW + gapX);
        var sy = stationAreaTop + r * 90;

        var charger = state.chargers[c];
        var isDisabled = charger.disabled;
        var isCharging = gridLive && !isDisabled && charger.evId !== null;
        var activePower = gridLive && !isDisabled ? charger.powerKw : 0;
        var isFreeDropTarget = appState.anim.dragState && appState.anim.dragState.moved && !isDisabled && charger.evId === null;
        var isSelected = appState.selectedChargerIdx === c;

        // Feeder line
        ctx.save();
        ctx.strokeStyle = isCharging && activePower > 0.1 ? lineColor : "#cccccc";
        ctx.lineWidth = isCharging && activePower > 0.1 ? Math.max(2, 1.5 + (activePower / params.chargerPower) * 3) : 1.2;
        if (isCharging && activePower > 0.1) {
          ctx.setLineDash([6, 5]);
          ctx.lineDashOffset = -appState.anim.dashOffset;
        }
        ctx.beginPath();
        ctx.moveTo(sx + stW / 2, busY);
        ctx.lineTo(sx + stW / 2, sy);
        ctx.stroke();
        ctx.restore();

        // Drop zone / flash highlight
        if (isFreeDropTarget || charger.snapFlash > 0) {
          ctx.save();
          ctx.strokeStyle = "#2e8540";
          ctx.lineWidth = 2.5;
          ctx.setLineDash([4, 3]);
          ctx.strokeRect(sx - 4, sy - 4, stW + 8, stH + 8);
          ctx.restore();
          if (charger.snapFlash > 0) charger.snapFlash -= 1;
        }

        // Station Box
        ctx.fillStyle = isDisabled ? "#fee2e2" : charger.evId !== null ? "#eef6fc" : "#f8f9fa";
        ctx.strokeStyle = isDisabled ? "#c92a2a" : isSelected ? "#f26b0f" : charger.evId !== null ? "#3a8fc4" : "#bbbbbb";
        ctx.lineWidth = isSelected ? 2.4 : 1.5;
        ctx.beginPath();
        ctx.roundRect(sx, sy, stW, stH, 4);
        ctx.fill();
        ctx.stroke();

        appState.anim.chargerHitboxes.push({ index: c, x: sx, y: sy, w: stW, h: stH });

        ctx.fillStyle = isDisabled ? "#991b1b" : "#3b5a7a";
        ctx.font = "bold 10px Arial, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText("CS-" + (c + 1), sx + stW / 2, sy + 14);

        ctx.fillStyle = isDisabled ? "#c92a2a" : isCharging ? "#2e8540" : "#777777";
        ctx.font = "bold 8.5px Arial, sans-serif";
        ctx.fillText(
          isDisabled ? "OUT OF SVC" : charger.evId !== null ? activePower.toFixed(1) + " kW" : "FREE",
          sx + stW / 2,
          sy + 30
        );

        if (!isDisabled && charger.evId !== null) {
          var parkedEv = findEvById(state, charger.evId);
          if (parkedEv) {
            var carW = Math.min(46, stW - 4);
            var carH = 26;
            var cxPos = sx + (stW - carW) / 2;
            var cyPos = sy + stH + 14;
            drawCar(
              ctx,
              cxPos,
              cyPos,
              carW,
              carH,
              parkedEv.priority ? "#8b5cf6" : "#3a8fc4",
              parkedEv.soc,
              "#" + parkedEv.id,
              parkedEv.priority,
              appState.inspectedEvId === parkedEv.id
            );
            appState.anim.evHitboxes.push({ evId: parkedEv.id, x: cxPos, y: cyPos - 14, w: carW, h: carH + 18 });
          }
        }
      }

      // Queue & Departing Lane (clear vertical gap above SoC labels)
      var laneY = height - 38;
      ctx.strokeStyle = "#e0e0e0";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(12, laneY - 38);
      ctx.lineTo(width - 12, laneY - 38);
      ctx.stroke();

      ctx.fillStyle = "#555555";
      ctx.font = isNarrow ? "bold 10px Arial, sans-serif" : "bold 11px Arial, sans-serif";
      ctx.textAlign = "left";
      ctx.fillText(
        isNarrow ? "Queue (" + state.queue.length + ", drag to FREE):" : "Waiting Queue (" + state.queue.length + " - drag EV to FREE charger):",
        14,
        laneY - 24
      );

      var maxVisibleQueue = Math.min(state.queue.length, Math.floor((width * 0.58) / 48));
      for (var q = 0; q < maxVisibleQueue; q++) {
        var qEv = findEvById(state, state.queue[q]);
        if (qEv) {
          var qx = 16 + q * 48;
          var qy = laneY + 4;
          drawCar(
            ctx,
            qx,
            qy,
            38,
            22,
            qEv.priority ? "#8b5cf6" : "#f26b0f",
            qEv.soc,
            "#" + qEv.id,
            qEv.priority,
            appState.inspectedEvId === qEv.id
          );
          appState.anim.queueHitboxes.push({ evId: qEv.id, x: qx, y: qy - 14, w: 38, h: 36 });
          appState.anim.evHitboxes.push({ evId: qEv.id, x: qx, y: qy - 14, w: 38, h: 36 });
        }
      }

      if (state.queue.length > maxVisibleQueue) {
        ctx.fillStyle = "#f26b0f";
        ctx.font = "bold 11px Arial, sans-serif";
        ctx.fillText("+" + (state.queue.length - maxVisibleQueue) + " more", 20 + maxVisibleQueue * 48, laneY + 20);
      }

      ctx.fillStyle = "#555555";
      ctx.font = isNarrow ? "bold 10px Arial, sans-serif" : "bold 11px Arial, sans-serif";
      ctx.textAlign = "right";
      ctx.fillText("Departing / Charged", width - 14, laneY - 24);

      for (var d = state.departingGhosts.length - 1; d >= 0; d--) {
        var ghost = state.departingGhosts[d];
        var gx = width * 0.62 + ghost.progress * (width * 0.38);
        drawCar(ctx, gx, laneY + 4, 38, 22, "#2e8540", ghost.soc, "#" + ghost.id, false, false);
      }

      // Drag ghost car following pointer
      if (appState.anim.dragState && appState.anim.dragState.moved) {
        var dEv = findEvById(state, appState.anim.dragState.evId);
        if (dEv) {
          ctx.save();
          ctx.globalAlpha = 0.85;
          drawCar(ctx, appState.anim.dragState.curX - 20, appState.anim.dragState.curY - 12, 40, 22, "#f26b0f", dEv.soc, "#" + dEv.id, dEv.priority, true);
          ctx.restore();
        }
      }

      // Dimming overlay when Main Breaker OFF or Power Cut
      if (!gridLive) {
        ctx.fillStyle = "rgba(15, 23, 42, 0.42)";
        ctx.fillRect(0, 0, width, height);
        ctx.fillStyle = "#ffffff";
        ctx.font = "bold 15px Arial, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(
          !appState.breakerOn ? "MAIN BREAKER OPEN — GRID DISCONNECTED" : "POWER CUT ACTIVE — GRID OUTAGE",
          width / 2,
          height / 2
        );
      }
    }

    // Canvas Pointer Events: Click Charger / Click EV / Drag Waiting EV to Free Charger
    function getCanvasCoords(canvas, evt) {
      var rect = canvas.getBoundingClientRect();
      return { x: evt.clientX - rect.left, y: evt.clientY - rect.top };
    }

    function hitTestBox(pt, box) {
      return pt.x >= box.x && pt.x <= box.x + box.w && pt.y >= box.y && pt.y <= box.y + box.h;
    }

    animCanvas.addEventListener("pointerdown", function (e) {
      var pt = getCanvasCoords(animCanvas, e);
      // Check queued EV for drag or click
      for (var i = appState.anim.queueHitboxes.length - 1; i >= 0; i--) {
        if (hitTestBox(pt, appState.anim.queueHitboxes[i])) {
          appState.anim.dragState = {
            evId: appState.anim.queueHitboxes[i].evId,
            startX: pt.x,
            startY: pt.y,
            curX: pt.x,
            curY: pt.y,
            moved: false
          };
          try { animCanvas.setPointerCapture(e.pointerId); } catch (err) {}
          return;
        }
      }
    });

    animCanvas.addEventListener("pointermove", function (e) {
      if (!appState.anim.dragState) return;
      var pt = getCanvasCoords(animCanvas, e);
      appState.anim.dragState.curX = pt.x;
      appState.anim.dragState.curY = pt.y;
      if (Math.hypot(pt.x - appState.anim.dragState.startX, pt.y - appState.anim.dragState.startY) >= 6) {
        appState.anim.dragState.moved = true;
      }
    });

    animCanvas.addEventListener("pointerup", function (e) {
      var pt = getCanvasCoords(animCanvas, e);
      if (appState.anim.dragState) {
        var drag = appState.anim.dragState;
        appState.anim.dragState = null;

        if (drag.moved) {
          // Check drop onto a FREE enabled charger
          for (var c = 0; c < appState.anim.chargerHitboxes.length; c++) {
            var chBox = appState.anim.chargerHitboxes[c];
            if (hitTestBox(pt, chBox)) {
              var charger = appState.sim.chargers[chBox.index];
              if (charger && !charger.disabled && charger.evId === null) {
                var qIdx = appState.sim.queue.indexOf(drag.evId);
                if (qIdx !== -1) appState.sim.queue.splice(qIdx, 1);
                var ev = findEvById(appState.sim, drag.evId);
                if (ev) {
                  ev.status = "charging";
                  ev.chargerIndex = charger.index;
                  ev.plugInSlot = appState.sim.currentSlot;
                  charger.evId = ev.id;
                  charger.snapFlash = 14;
                  playClickSound(appState.soundOn);

                  if (appState.params.mode === "optimized") {
                    // Check if immediate plug-in at current slot would exceed limit
                    var curBase = getEffectiveBaseLoad(appState.sim.currentSlot, appState.events);
                    var curEvLoad = 0;
                    for (var ci = 0; ci < appState.sim.chargers.length; ci++) {
                      if (appState.sim.chargers[ci].evId !== null) curEvLoad += appState.sim.chargers[ci].powerKw;
                    }
                    var addCap = Math.min(appState.params.chargerPower, charger.powerCap || appState.params.chargerPower);
                    if (curBase + curEvLoad + addCap > appState.params.gridLimit) {
                      showEventBanner("Manual Plug-In Warning: Full-power charging EV #" + ev.id + " now would exceed the " + appState.params.gridLimit + " kW limit; scheduler will throttle or defer.");
                    }
                    recomputeOptimizedPlan(appState.sim, appState.params, appState.events, appState.sim.currentSlot);
                    appState.sim.planAllocationsSynced = true;
                  }
                  addEventLog("Manually plugged EV #" + ev.id + " into CS-" + (charger.index + 1) + ".");
                  refreshAllPanels();
                }
              }
              return;
            }
          }
          return;
        }
        // Not moved -> treat as click on queued EV
        openEvInspector(drag.evId);
        return;
      }

      // Click on parked/queued EV
      for (var ei = appState.anim.evHitboxes.length - 1; ei >= 0; ei--) {
        if (hitTestBox(pt, appState.anim.evHitboxes[ei])) {
          openEvInspector(appState.anim.evHitboxes[ei].evId);
          return;
        }
      }

      // Click on Charger Post
      for (var ci = 0; ci < appState.anim.chargerHitboxes.length; ci++) {
        if (hitTestBox(pt, appState.anim.chargerHitboxes[ci])) {
          openChargerInspector(appState.anim.chargerHitboxes[ci].index);
          return;
        }
      }
    });

    // =========================================================================
    // Charger & EV Inspectors
    // =========================================================================
    var elChargerInsp = document.getElementById("charger-inspector");
    var elEvInsp = document.getElementById("ev-inspector");

    function openChargerInspector(idx) {
      appState.selectedChargerIdx = idx;
      appState.inspectedChargerIdx = idx;
      appState.inspectedEvId = null;
      if (elEvInsp) elEvInsp.hidden = true;
      playClickSound(appState.soundOn);
      updateInspectorsUI();
    }

    function openEvInspector(evId) {
      appState.inspectedEvId = evId;
      appState.inspectedChargerIdx = null;
      if (elChargerInsp) elChargerInsp.hidden = true;
      playClickSound(appState.soundOn);
      updateInspectorsUI();
    }

    function updateInspectorsUI() {
      var selCsLabel = document.getElementById("inst-selected-cs");
      var ampCsLabel = document.getElementById("inst-amp-cs");
      if (selCsLabel) selCsLabel.textContent = "CS-" + (appState.selectedChargerIdx + 1);
      if (ampCsLabel) ampCsLabel.textContent = "Charger CS-" + (appState.selectedChargerIdx + 1);

      if (elChargerInsp) {
        if (appState.inspectedChargerIdx === null || !appState.sim.chargers[appState.inspectedChargerIdx]) {
          elChargerInsp.hidden = true;
        } else {
          elChargerInsp.hidden = false;
          var ch = appState.sim.chargers[appState.inspectedChargerIdx];
          var gridLive = appState.breakerOn && appState.events.powerCutSlotsLeft === 0;
          var volt = appState.instruments.voltNeedle;
          var pKw = gridLive && !ch.disabled ? ch.powerKw : 0;
          var curr = volt > 10 ? (pKw * 1000) / (Math.sqrt(3) * volt * 0.95) : 0;
          var connEv = ch.evId !== null ? findEvById(appState.sim, ch.evId) : null;

          document.getElementById("ci-title").textContent = "Charger CS-" + (ch.index + 1);
          document.getElementById("ci-status").textContent = ch.disabled ? "OUT OF SERVICE" : connEv ? "CHARGING" : "FREE";
          document.getElementById("ci-volt").textContent = volt.toFixed(1) + " V";
          document.getElementById("ci-amp").textContent = curr.toFixed(1) + " A";
          document.getElementById("ci-power").textContent = pKw.toFixed(1) + " kW";
          document.getElementById("ci-ev").textContent = connEv ? "EV #" + connEv.id : "None";
          document.getElementById("ci-soc").textContent = connEv ? connEv.soc.toFixed(1) + "%" : "-";
          document.getElementById("ci-rem").textContent = connEv
            ? Math.max(0, (connEv.departureSlot - appState.sim.currentSlot) * 15) + " min"
            : "-";
          document.getElementById("ci-energy").textContent = ch.energyDeliveredKwh.toFixed(1) + " kWh";

          var toggleBtn = document.getElementById("ci-toggle-enable");
          toggleBtn.textContent = ch.disabled ? "Enable Charger" : "Disable Charger";
          toggleBtn.className = "btn btn-sm btn-push " + (ch.disabled ? "btn-start-big" : "btn-stop-big");

          var capSlider = document.getElementById("ci-cap-slider");
          var capVal = document.getElementById("ci-cap-val");
          capSlider.value = String(ch.powerCap);
          capVal.textContent = String(ch.powerCap);
        }
      }

      if (elEvInsp) {
        var ev = appState.inspectedEvId !== null ? findEvById(appState.sim, appState.inspectedEvId) : null;
        if (!ev || ev.status === "done") {
          elEvInsp.hidden = true;
          appState.inspectedEvId = null;
        } else {
          elEvInsp.hidden = false;
          document.getElementById("ei-title").textContent = "EV #" + ev.id + (ev.priority ? " (VIP)" : "");
          document.getElementById("ei-cap").textContent = ev.capacityKwh + " kWh";
          document.getElementById("ei-init").textContent = ev.initialSoC.toFixed(1) + "%";
          document.getElementById("ei-soc").textContent = ev.soc.toFixed(1) + "%";
          document.getElementById("ei-target").textContent = ev.targetSoC + "%";
          document.getElementById("ei-arr").textContent = formatTimeFromSlot(ev.arrivalSlot);
          document.getElementById("ei-dep").textContent = formatTimeFromSlot(ev.departureSlot);

          var remSlots = Math.max(0, ev.departureSlot - appState.sim.currentSlot);
          var needSlots = Math.ceil(getNeededGridEnergyKwh(ev) / (appState.params.chargerPower * DELTA_T));
          var dlStatus = ev.soc >= ev.targetSoC - 0.1 ? "Completed" : remSlots >= needSlots ? "On Track" : "At Risk";
          document.getElementById("ei-deadline").textContent = dlStatus;
          document.getElementById("ei-cost").textContent = "Rs " + ev.costSoFar.toFixed(2);
        }
      }
    }

    document.getElementById("ci-close").addEventListener("click", function () {
      appState.inspectedChargerIdx = null;
      updateInspectorsUI();
    });

    document.getElementById("ci-toggle-enable").addEventListener("click", function () {
      var idx = appState.inspectedChargerIdx;
      if (idx === null) return;
      var ch = appState.sim.chargers[idx];
      ch.disabled = !ch.disabled;
      appState.chargerSettings[idx].disabled = ch.disabled;
      playClickSound(appState.soundOn);

      if (ch.disabled && ch.evId !== null) {
        var ev = findEvById(appState.sim, ch.evId);
        if (ev) {
          ev.status = "queued";
          ev.chargerIndex = -1;
          ev.currentPowerKw = 0;
          appState.sim.queue.unshift(ev.id);
        }
        ch.evId = null;
        ch.powerKw = 0;
        addEventLog("CS-" + (idx + 1) + " disabled (OUT OF SERVICE); connected EV returned to queue.");
      } else {
        addEventLog("CS-" + (idx + 1) + (ch.disabled ? " disabled." : " enabled."));
      }

      if (appState.params.mode === "optimized") {
        recomputeOptimizedPlan(appState.sim, appState.params, appState.events, appState.sim.currentSlot);
      }
      refreshAllPanels();
    });

    document.getElementById("ci-cap-slider").addEventListener("input", function (e) {
      var idx = appState.inspectedChargerIdx;
      if (idx === null) return;
      var val = parseInt(e.target.value, 10);
      appState.sim.chargers[idx].powerCap = val;
      appState.chargerSettings[idx].powerCap = val;
      if (appState.params.mode === "optimized") {
        recomputeOptimizedPlan(appState.sim, appState.params, appState.events, appState.sim.currentSlot);
      }
      refreshAllPanels();
    });

    document.getElementById("ei-close").addEventListener("click", function () {
      appState.inspectedEvId = null;
      updateInspectorsUI();
    });

    document.getElementById("ei-priority").addEventListener("click", function () {
      var ev = appState.inspectedEvId !== null ? findEvById(appState.sim, appState.inspectedEvId) : null;
      if (!ev) return;
      ev.priority = true;
      var tpl = appState.evTemplates.find(function (t) { return t.id === ev.id; });
      if (tpl) tpl.priority = true;
      var qi = appState.sim.queue.indexOf(ev.id);
      if (qi > 0) {
        appState.sim.queue.splice(qi, 1);
        appState.sim.queue.unshift(ev.id);
      }
      if (appState.params.mode === "optimized") {
        recomputeOptimizedPlan(appState.sim, appState.params, appState.events, appState.sim.currentSlot);
      }
      playClickSound(appState.soundOn);
      addEventLog("EV #" + ev.id + " marked Priority (VIP).");
      refreshAllPanels();
    });

    document.getElementById("ei-force-leave").addEventListener("click", function () {
      var ev = appState.inspectedEvId !== null ? findEvById(appState.sim, appState.inspectedEvId) : null;
      if (!ev) return;
      if (ev.chargerIndex >= 0 && appState.sim.chargers[ev.chargerIndex]) {
        appState.sim.chargers[ev.chargerIndex].evId = null;
        appState.sim.chargers[ev.chargerIndex].powerKw = 0;
      }
      var qi = appState.sim.queue.indexOf(ev.id);
      if (qi !== -1) appState.sim.queue.splice(qi, 1);
      if (ev.soc < ev.targetSoC - 0.1) ev.partiallyCharged = true;
      ev.status = "done";
      ev.forcedLeave = true;
      ev.currentPowerKw = 0;
      appState.sim.departingGhosts.push({ id: ev.id, soc: ev.soc, progress: 0 });
      appState.inspectedEvId = null;
      playClickSound(appState.soundOn);
      addEventLog("EV #" + ev.id + " forced to leave station.");
      refreshAllPanels();
    });

    // =========================================================================
    // Instrument Panel Canvases (Eased Needles & Digits)
    // =========================================================================
    var loadGaugeCtrl = setupResponsiveCanvas(document.getElementById("inst-load-gauge"), function (w, h, dpr) {
      var ctx = document.getElementById("inst-load-gauge").getContext("2d");
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      var lim = appState.params.gridLimit;
      drawSemicircleDial(ctx, w, h, {
        min: 0,
        max: 600,
        value: appState.instruments.loadNeedle,
        limitVal: lim,
        peakHoldVal: appState.instruments.peakHoldNeedle,
        off: !appState.breakerOn,
        zones: [
          { from: 0, to: lim * 0.7, color: "#22c55e" },
          { from: lim * 0.7, to: lim, color: "#f59e0b" },
          { from: lim, to: 600, color: "#ef4444" }
        ]
      });
    });

    var voltCtrl = setupResponsiveCanvas(document.getElementById("inst-voltmeter"), function (w, h, dpr) {
      var ctx = document.getElementById("inst-voltmeter").getContext("2d");
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawSemicircleDial(ctx, w, h, {
        min: 390,
        max: 430,
        value: clamp(appState.instruments.voltNeedle, 390, 430),
        off: !appState.breakerOn,
        zones: [
          { from: 390, to: 405, color: "#ef4444" },
          { from: 405, to: 425, color: "#22c55e" },
          { from: 425, to: 430, color: "#f59e0b" }
        ]
      });
    });

    var ampCtrl = setupResponsiveCanvas(document.getElementById("inst-ammeter"), function (w, h, dpr) {
      var ctx = document.getElementById("inst-ammeter").getContext("2d");
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawSemicircleDial(ctx, w, h, {
        min: 0,
        max: 40,
        value: appState.instruments.ampNeedle,
        off: !appState.breakerOn,
        zones: [
          { from: 0, to: 26, color: "#3a8fc4" },
          { from: 26, to: 34, color: "#f59e0b" },
          { from: 34, to: 40, color: "#ef4444" }
        ]
      });
    });

    var tariffClockCtrl = setupResponsiveCanvas(document.getElementById("inst-tariff-clock"), function (w, h, dpr) {
      var ctx = document.getElementById("inst-tariff-clock").getContext("2d");
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      var tInfo = getTariffInfo(Math.min(95, appState.sim.currentSlot), appState.params.tariff);
      drawTariffClock(ctx, w, h, appState.sim.currentSlot, tInfo, appState.breakerOn && appState.events.powerCutSlotsLeft === 0);
    });

    var oscCtrl = setupResponsiveCanvas(document.getElementById("inst-oscilloscope"), function (w, h, dpr) {
      var ctx = document.getElementById("inst-oscilloscope").getContext("2d");
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawOscilloscope(
        ctx,
        w,
        h,
        appState.instruments.oscHistory,
        appState.params.gridLimit,
        appState.breakerOn && appState.events.powerCutSlotsLeft === 0
      );
    });

    function updateInstrumentsFrame() {
      var state = appState.sim;
      var gridLive = appState.breakerOn && appState.events.powerCutSlotsLeft === 0;
      var lastLog = state.slotLogs.length > 0 ? state.slotLogs[state.slotLogs.length - 1] : null;
      var targetTotalLoad = gridLive ? (lastLog ? lastLog.totalLoad : 0) : 0;
      var targetEvLoad = gridLive ? (lastLog ? lastLog.evLoad : 0) : 0;
      var overloadKw = gridLive ? Math.max(0, targetTotalLoad - appState.params.gridLimit) : 0;
      var targetVolt = gridLive ? Math.max(380, 415 - 0.02 * overloadKw) : 0;

      var selCh = state.chargers[appState.selectedChargerIdx] || state.chargers[0];
      var selP = gridLive && selCh && !selCh.disabled ? selCh.powerKw : 0;
      var targetAmp = targetVolt > 10 ? (selP * 1000) / (Math.sqrt(3) * targetVolt * 0.95) : 0;

      var m = computeMetrics(state, appState.params);
      var inst = appState.instruments;

      // Eased smoothing (0.18 factor -> smooth 60fps needle sweep)
      inst.loadNeedle += (targetTotalLoad - inst.loadNeedle) * 0.18;
      inst.peakHoldNeedle += ((gridLive ? state.peakHoldKw : 0) - inst.peakHoldNeedle) * 0.2;
      inst.voltNeedle += (targetVolt - inst.voltNeedle) * 0.18;
      inst.ampNeedle += (targetAmp - inst.ampNeedle) * 0.18;
      inst.wattDisplay += (targetEvLoad - inst.wattDisplay) * 0.22;
      inst.energyDisplay += (m.totalEnergy - inst.energyDisplay) * 0.22;
      inst.costDisplay += (m.totalCost - inst.costDisplay) * 0.22;
      inst.tempDisplay += (state.tempC - inst.tempDisplay) * 0.18;
      inst.lifeDisplay += (state.lifePct - inst.lifeDisplay) * 0.18;

      if (gridLive && overloadKw > 0.5 && appState.isRunning) {
        playAlarmBeep(appState.soundOn);
      }

      // Redraw dial canvases
      loadGaugeCtrl.redraw();
      voltCtrl.redraw();
      ampCtrl.redraw();
      tariffClockCtrl.redraw();
      oscCtrl.redraw();

      // Update DOM readouts
      document.getElementById("inst-load-val").textContent = inst.loadNeedle.toFixed(1) + " kW";
      document.getElementById("inst-peak-hold-val").textContent = "Peak Hold: " + state.peakHoldKw.toFixed(1) + " kW";

      var wattEl = document.getElementById("inst-wattmeter");
      wattEl.textContent = inst.wattDisplay.toFixed(1).padStart(5, "0");
      wattEl.classList.toggle("off", !gridLive);
      document.getElementById("inst-active-evs").textContent = lastLog ? String(lastLog.activeChargers) : "0";

      updateOdometerDigits(inst.energyDisplay);
      document.getElementById("inst-energy-val").textContent = inst.energyDisplay.toFixed(1) + " kWh";

      document.getElementById("inst-volt-val").textContent = inst.voltNeedle.toFixed(1) + " V";
      document.getElementById("inst-amp-val").textContent = inst.ampNeedle.toFixed(1) + " A";

      var t = performance.now() * 0.004;
      var freq = gridLive ? (50 + Math.sin(t) * 0.02).toFixed(2) + " Hz" : "0.00 Hz";
      var pf = gridLive ? (0.95 + Math.cos(t * 0.7) * 0.003).toFixed(2) : "0.00";
      document.getElementById("inst-freq-val").textContent = freq;
      document.getElementById("inst-pf-val").textContent = pf;

      var tInfo = getTariffInfo(Math.min(95, state.currentSlot), appState.params.tariff);
      document.getElementById("inst-tariff-val").textContent = "Rs " + tInfo.rate + " / kWh";
      document.getElementById("inst-tariff-band").textContent = tInfo.label;

      var costEl = document.getElementById("inst-cost-lcd");
      costEl.textContent = "Rs " + inst.costDisplay.toFixed(2);
      costEl.classList.toggle("off", !gridLive);

      // Thermal & Life
      var tempPct = clamp(((inst.tempDisplay - 25) / 95) * 100, 8, 100);
      var thermoFill = document.getElementById("inst-thermo-fill");
      thermoFill.style.height = tempPct + "%";
      thermoFill.style.backgroundColor = inst.tempDisplay > 90 ? "#c92a2a" : inst.tempDisplay > 72 ? "#f59e0b" : "#2e8540";
      document.getElementById("inst-temp-val").textContent = inst.tempDisplay.toFixed(1) + " °C";

      var lifeFill = document.getElementById("inst-life-fill");
      lifeFill.style.width = clamp(inst.lifeDisplay, 0, 100) + "%";
      lifeFill.style.backgroundColor = inst.lifeDisplay < 50 ? "#c92a2a" : inst.lifeDisplay < 80 ? "#f59e0b" : "#2e8540";
      document.getElementById("inst-life-val").textContent = inst.lifeDisplay.toFixed(1) + "%";

      var badge = document.getElementById("inst-thermal-badge");
      if (inst.tempDisplay > 90) {
        badge.textContent = "Thermal Stress!";
        badge.className = "thermal-badge stress";
      } else {
        badge.textContent = "Normal";
        badge.className = "thermal-badge";
      }

      // Indicator Lamps (all off if breaker is OFF)
      var isOver = gridLive && overloadKw > 0.01;
      var isChargingAny = gridLive && lastLog && lastLog.activeChargers > 0;
      var isQueueWait = gridLive && state.queue.length > 0;
      var isOffPeak = gridLive && tInfo.label === "Off-peak";
      var isPeakTariff = gridLive && tInfo.label === "Peak";

      document.getElementById("lamp-grid-ok").className = "lamp-led" + (gridLive && !isOver ? " on-green" : "");
      document.getElementById("lamp-overload").className = "lamp-led" + (isOver ? " on-red blink" : "");
      document.getElementById("lamp-charging").className = "lamp-led" + (isChargingAny ? " on-blue" : "");
      document.getElementById("lamp-queue").className = "lamp-led" + (isQueueWait ? " on-amber" : "");
      document.getElementById("lamp-offpeak").className = "lamp-led" + (isOffPeak ? " on-green" : "");
      document.getElementById("lamp-peak").className = "lamp-led" + (isPeakTariff ? " on-red" : "");
    }

    function pushOscilloscopeSample() {
      var lastLog = appState.sim.slotLogs[appState.sim.slotLogs.length - 1];
      var val = lastLog ? lastLog.totalLoad : 0;
      appState.instruments.oscHistory.push(val);
      if (appState.instruments.oscHistory.length > 40) {
        appState.instruments.oscHistory.shift();
      }
    }

    // =========================================================================
    // 24-Hour Line Chart (Hover/Touch Tooltips)
    // =========================================================================
    var chartCanvas = document.getElementById("sim-chart-canvas");
    var chartTooltip = document.getElementById("chart-tooltip");
    var hoverSlot = null;
    var plotGeom = null;

    var lineChartCtrl = setupResponsiveCanvas(chartCanvas, function (width, height, dpr) {
      var ctx = chartCanvas.getContext("2d");
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      var pad = { top: 22, right: 20, bottom: 38, left: 52 };
      var plotW = Math.max(60, width - pad.left - pad.right);
      var plotH = Math.max(60, height - pad.top - pad.bottom);
      plotGeom = { pad: pad, plotW: plotW, plotH: plotH };

      var baseSeries = [];
      for (var s = 0; s < SLOTS_PER_DAY; s++) {
        baseSeries.push(getEffectiveBaseLoad(s, appState.events));
      }
      var primarySeries = appState.sim.slotLogs.map(function (l) { return l.totalLoad; });
      var uncoordSeries = appState.comparisonResults ? appState.comparisonResults.uncoord.state.slotLogs.map(function (l) { return l.totalLoad; }) : null;
      var optSeries = appState.comparisonResults ? appState.comparisonResults.opt.state.slotLogs.map(function (l) { return l.totalLoad; }) : null;

      var maxVal = Math.max(appState.params.gridLimit * 1.15, 220);
      function checkMax(arr) {
        if (!arr) return;
        for (var i = 0; i < arr.length; i++) if (arr[i] > maxVal) maxVal = arr[i];
      }
      checkMax(baseSeries);
      checkMax(primarySeries);
      checkMax(uncoordSeries);
      checkMax(optSeries);
      var yMax = Math.ceil(maxVal / 50) * 50;

      function xForSlot(sl) { return pad.left + (sl / (SLOTS_PER_DAY - 1)) * plotW; }
      function yForVal(v) { return pad.top + plotH - (v / yMax) * plotH; }

      if (appState.params.tariff === "tou") {
        ctx.fillStyle = "rgba(46, 133, 64, 0.08)";
        ctx.fillRect(xForSlot(0), pad.top, xForSlot(24) - xForSlot(0), plotH);
        ctx.fillStyle = "rgba(201, 42, 42, 0.08)";
        ctx.fillRect(xForSlot(72), pad.top, xForSlot(88) - xForSlot(72), plotH);
        ctx.fillStyle = "rgba(46, 133, 64, 0.08)";
        ctx.fillRect(xForSlot(88), pad.top, xForSlot(95) - xForSlot(88), plotH);
      }

      ctx.strokeStyle = "#e6e9ed";
      ctx.lineWidth = 1;
      ctx.fillStyle = "#555555";
      ctx.font = "11px Arial, sans-serif";
      ctx.textAlign = "right";
      for (var i = 0; i <= 5; i++) {
        var val = (yMax / 5) * i;
        var yy = yForVal(val);
        ctx.beginPath();
        ctx.moveTo(pad.left, yy);
        ctx.lineTo(pad.left + plotW, yy);
        ctx.stroke();
        ctx.fillText(Math.round(val), pad.left - 8, yy + 4);
      }

      ctx.textAlign = "center";
      for (var h = 0; h <= 24; h += 3) {
        var sl = h === 24 ? 95 : h * 4;
        var xx = xForSlot(sl);
        ctx.strokeStyle = "#e6e9ed";
        ctx.beginPath();
        ctx.moveTo(xx, pad.top);
        ctx.lineTo(xx, pad.top + plotH);
        ctx.stroke();
        ctx.fillStyle = "#555555";
        ctx.fillText((h < 10 ? "0" : "") + h + ":00", xx, pad.top + plotH + 18);
      }

      var limitY = yForVal(appState.params.gridLimit);
      ctx.save();
      ctx.strokeStyle = "#c92a2a";
      ctx.lineWidth = 1.8;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.moveTo(pad.left, limitY);
      ctx.lineTo(pad.left + plotW, limitY);
      ctx.stroke();
      ctx.restore();

      ctx.fillStyle = "#c92a2a";
      ctx.font = "bold 10px Arial, sans-serif";
      ctx.textAlign = "right";
      ctx.fillText("Limit: " + appState.params.gridLimit + " kW", pad.left + plotW - 4, limitY - 5);

      function drawCurve(series, color, lw) {
        if (!series || series.length === 0) return;
        ctx.save();
        ctx.strokeStyle = color;
        ctx.lineWidth = lw;
        ctx.beginPath();
        for (var idx = 0; idx < series.length; idx++) {
          var px = xForSlot(idx);
          var py = yForVal(series[idx]);
          if (idx === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();
        ctx.restore();
      }

      drawCurve(baseSeries, "#7f8c8d", 1.8);
      if (appState.isComparing && appState.comparisonResults) {
        drawCurve(uncoordSeries, "#f26b0f", 2.4);
        drawCurve(optSeries, "#3a8fc4", 2.4);
      } else {
        drawCurve(primarySeries, appState.params.mode === "optimized" ? "#3a8fc4" : "#f26b0f", 2.5);
      }

      ctx.strokeStyle = "#cccccc";
      ctx.lineWidth = 1;
      ctx.strokeRect(pad.left, pad.top, plotW, plotH);

      if (hoverSlot !== null && hoverSlot >= 0 && hoverSlot < SLOTS_PER_DAY) {
        var hx = xForSlot(hoverSlot);
        ctx.save();
        ctx.strokeStyle = "#555555";
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(hx, pad.top);
        ctx.lineTo(hx, pad.top + plotH);
        ctx.stroke();
        ctx.restore();
      }
    });

    function handleChartPointer(clientX, clientY) {
      if (!plotGeom) return;
      var rect = chartCanvas.getBoundingClientRect();
      var x = clientX - rect.left;
      var y = clientY - rect.top;
      if (x < plotGeom.pad.left || x > plotGeom.pad.left + plotGeom.plotW || y < plotGeom.pad.top || y > plotGeom.pad.top + plotGeom.plotH) {
        hoverSlot = null;
        chartTooltip.style.display = "none";
        lineChartCtrl.redraw();
        return;
      }
      var slot = clamp(Math.round(((x - plotGeom.pad.left) / plotGeom.plotW) * (SLOTS_PER_DAY - 1)), 0, SLOTS_PER_DAY - 1);
      hoverSlot = slot;
      lineChartCtrl.redraw();
      var baseVal = getEffectiveBaseLoad(slot, appState.events).toFixed(1);
      var tInfo = getTariffInfo(slot, appState.params.tariff);
      var html = "<strong>" + formatTimeFromSlot(slot) + "</strong> (" + tInfo.label + " Rs " + tInfo.rate + "/kWh)<br>Base: " + baseVal + " kW<br>";
      if (appState.isComparing && appState.comparisonResults) {
        html += "Uncoord: " + appState.comparisonResults.uncoord.state.slotLogs[slot].totalLoad.toFixed(1) + " kW<br>";
        html += "Optimized: " + appState.comparisonResults.opt.state.slotLogs[slot].totalLoad.toFixed(1) + " kW";
      } else {
        var log = appState.sim.slotLogs[slot];
        html += (appState.params.mode === "optimized" ? "Optimized" : "Uncoord") + ": " + (log ? log.totalLoad.toFixed(1) + " kW" : "Not simulated");
      }
      chartTooltip.innerHTML = html;
      chartTooltip.style.display = "block";
      chartTooltip.style.left = Math.min(rect.width - 170, Math.max(8, x + 12)) + "px";
      chartTooltip.style.top = Math.max(8, y - 55) + "px";
    }

    chartCanvas.addEventListener("mousemove", function (e) { handleChartPointer(e.clientX, e.clientY); });
    chartCanvas.addEventListener("touchstart", function (e) { if (e.touches[0]) handleChartPointer(e.touches[0].clientX, e.touches[0].clientY); }, { passive: true });
    chartCanvas.addEventListener("mouseleave", function () { hoverSlot = null; chartTooltip.style.display = "none"; lineChartCtrl.redraw(); });

    // =========================================================================
    // Smart Scheduler Gantt Timeline (Interactive Dragging in Optimized Mode)
    // =========================================================================
    var ganttCanvas = document.getElementById("gantt-canvas");
    var ganttGeom = null;

    function buildGanttPreview() {
      // Computes full-day slot-by-slot charger->EV power matrix for display
      var nC = appState.params.numChargers;
      var matrix = [];
      for (var c = 0; c < nC; c++) {
        matrix.push(new Array(SLOTS_PER_DAY).fill(null));
      }

      // Run a non-mutating copy from current slot to 95 so future planned blocks show cleanly
      var curSlot = appState.sim.currentSlot;
      var simCopy = JSON.parse(JSON.stringify(appState.sim));
      // Record already executed slots from simState? Better: build from current plugged-in allocations + past
      for (var chIdx = 0; chIdx < nC; chIdx++) {
        var ch = appState.sim.chargers[chIdx];
        if (ch.evId !== null) {
          var ev = findEvById(appState.sim, ch.evId);
          if (ev) {
            var alloc = appState.sim.planAllocations[ev.id];
            for (var s = Math.max(0, ev.plugInSlot); s < Math.min(SLOTS_PER_DAY, ev.departureSlot); s++) {
              var p = 0;
              if (appState.params.mode === "optimized" && alloc) {
                p = alloc[s] || 0;
              } else {
                p = Math.min(appState.params.chargerPower, ch.powerCap || appState.params.chargerPower);
              }
              if (p > 0.05) {
                matrix[chIdx][s] = { evId: ev.id, power: p, isPast: s < curSlot };
              }
            }
          }
        }
      }

      // Also show scheduled future EVs tentatively on available chargers so timeline is rich even at 00:00
      if (curSlot === 0) {
        var previewRun = runFullSimulation(appState.params, appState.evTemplates, appState.events, appState.chargerSettings);
        var pState = previewRun.state;
        for (var e = 0; e < pState.evs.length; e++) {
          var pev = pState.evs[e];
          if (pev.plugInSlot >= 0) {
            // Find which charger it used by checking pState.chargers or assign row round-robin
            var rowIdx = (pev.id - 1) % nC;
            var pAlloc = pState.planAllocations[pev.id];
            for (var sl = pev.plugInSlot; sl < pev.departureSlot; sl++) {
              var pw = appState.params.mode === "optimized" && pAlloc ? (pAlloc[sl] || 0) : appState.params.chargerPower;
              if (pw > 0.05 && !matrix[rowIdx][sl]) {
                matrix[rowIdx][sl] = { evId: pev.id, power: pw, isPast: false };
              }
            }
          }
        }
      }

      return matrix;
    }

    var ganttCtrl = setupResponsiveCanvas(ganttCanvas, function (width, height, dpr) {
      if (!appState.showScheduler) return;
      var ctx = ganttCanvas.getContext("2d");
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      var pad = { top: 24, right: 16, bottom: 28, left: 54 };
      var plotW = Math.max(80, width - pad.left - pad.right);
      var plotH = Math.max(80, height - pad.top - pad.bottom);
      var nC = appState.params.numChargers;
      var rowH = plotH / nC;
      var slotW = plotW / SLOTS_PER_DAY;
      ganttGeom = { pad: pad, plotW: plotW, plotH: plotH, rowH: rowH, slotW: slotW };

      var matrix = buildGanttPreview();
      appState.gantt.hitBlocks = [];

      // Compute slot total loads to highlight violations
      var slotTotalLoads = new Array(SLOTS_PER_DAY);
      for (var s = 0; s < SLOTS_PER_DAY; s++) {
        var sumEv = 0;
        for (var r = 0; r < nC; r++) {
          if (matrix[r][s]) sumEv += matrix[r][s].power;
        }
        slotTotalLoads[s] = getEffectiveBaseLoad(s, appState.events) + sumEv;
      }

      // Draw rows & labels
      for (var r = 0; r < nC; r++) {
        var ry = pad.top + r * rowH;
        ctx.fillStyle = r % 2 === 0 ? "#ffffff" : "#f8fafc";
        ctx.fillRect(pad.left, ry, plotW, rowH);
        ctx.strokeStyle = "#e2e8f0";
        ctx.strokeRect(pad.left, ry, plotW, rowH);

        ctx.fillStyle = "#3b5a7a";
        ctx.font = "bold 11px Arial, sans-serif";
        ctx.textAlign = "right";
        ctx.fillText("CS-" + (r + 1), pad.left - 8, ry + rowH / 2 + 4);

        // Group contiguous slots per EV into blocks
        var sIdx = 0;
        while (sIdx < SLOTS_PER_DAY) {
          var cell = matrix[r][sIdx];
          if (!cell) {
            sIdx++;
            continue;
          }
          var startS = sIdx;
          while (sIdx < SLOTS_PER_DAY && matrix[r][sIdx] && matrix[r][sIdx].evId === cell.evId) {
            sIdx++;
          }
          var endS = sIdx;
          var bx = pad.left + startS * slotW;
          var bw = Math.max(4, (endS - startS) * slotW - 1);
          var by = ry + 4;
          var bh = Math.max(12, rowH - 8);

          var hasViolation = false;
          for (var vs = startS; vs < endS; vs++) {
            if (slotTotalLoads[vs] > appState.params.gridLimit + 0.05) hasViolation = true;
          }
          var tInfo = getTariffInfo(startS, appState.params.tariff);
          var blkColor = hasViolation ? "#c92a2a" : tInfo.label === "Off-peak" ? "#2e8540" : tInfo.label === "Peak" ? "#f26b0f" : "#3a8fc4";

          ctx.fillStyle = blkColor;
          ctx.beginPath();
          ctx.roundRect(bx, by, bw, bh, 3);
          ctx.fill();

          if (bw > 24) {
            ctx.fillStyle = "#ffffff";
            ctx.font = "bold 9.5px Arial, sans-serif";
            ctx.textAlign = "center";
            ctx.fillText("#" + cell.evId, bx + bw / 2, by + bh / 2 + 3);
          }

          appState.gantt.hitBlocks.push({
            evId: cell.evId,
            row: r,
            startSlot: startS,
            endSlot: endS,
            power: cell.power,
            x: bx,
            y: by,
            w: bw,
            h: bh
          });
        }
      }

      // Time ticks
      ctx.fillStyle = "#555555";
      ctx.font = "10px Arial, sans-serif";
      ctx.textAlign = "center";
      for (var h = 0; h <= 24; h += 3) {
        var tx = pad.left + (h / 24) * plotW;
        ctx.fillText((h < 10 ? "0" : "") + h + ":00", tx, pad.top + plotH + 16);
      }

      // Current time cursor line
      var curX = pad.left + (appState.sim.currentSlot / SLOTS_PER_DAY) * plotW;
      ctx.strokeStyle = "#f26b0f";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(curX, pad.top);
      ctx.lineTo(curX, pad.top + plotH);
      ctx.stroke();
    });

    // Gantt block dragging (Optimized mode)
    ganttCanvas.addEventListener("pointerdown", function (e) {
      if (appState.params.mode !== "optimized") return;
      var pt = getCanvasCoords(ganttCanvas, e);
      for (var i = 0; i < appState.gantt.hitBlocks.length; i++) {
        var blk = appState.gantt.hitBlocks[i];
        if (hitTestBox(pt, blk)) {
          appState.gantt.dragBlock = {
            evId: blk.evId,
            origStart: blk.startSlot,
            length: blk.endSlot - blk.startSlot,
            power: blk.power,
            startX: pt.x
          };
          try { ganttCanvas.setPointerCapture(e.pointerId); } catch (err) {}
          return;
        }
      }
    });

    ganttCanvas.addEventListener("pointerup", function (e) {
      if (!appState.gantt.dragBlock || !ganttGeom) return;
      var drag = appState.gantt.dragBlock;
      appState.gantt.dragBlock = null;
      var pt = getCanvasCoords(ganttCanvas, e);
      var deltaSlots = Math.round((pt.x - drag.startX) / ganttGeom.slotW);
      if (deltaSlots === 0) return;

      var newStart = clamp(drag.origStart + deltaSlots, appState.sim.currentSlot, SLOTS_PER_DAY - drag.length);
      var newAlloc = new Array(SLOTS_PER_DAY).fill(0);
      var violation = false;
      for (var s = newStart; s < newStart + drag.length; s++) {
        newAlloc[s] = drag.power;
        if (getEffectiveBaseLoad(s, appState.events) + drag.power > appState.params.gridLimit) {
          violation = true;
        }
      }
      appState.sim.manualBlockOverrides[drag.evId] = newAlloc;
      recomputeOptimizedPlan(appState.sim, appState.params, appState.events, appState.sim.currentSlot);
      playClickSound(appState.soundOn);

      if (violation) {
        showEventBanner("Scheduler Override Warning: Dragging EV #" + drag.evId + " to " + formatTimeFromSlot(newStart) + " violates the " + appState.params.gridLimit + " kW grid limit (shown in red).");
      } else {
        showEventBanner("Rescheduled EV #" + drag.evId + " charging block to " + formatTimeFromSlot(newStart) + ".");
      }
      addEventLog("Dragged EV #" + drag.evId + " block to " + formatTimeFromSlot(newStart) + ".");
      refreshAllPanels();
    });

    // =========================================================================
    // Results Mini Bar Chart (Peak Load from Lab Notebook)
    // =========================================================================
    var resultsChartCanvas = document.getElementById("results-chart-canvas");
    var resultsChartCtrl = setupResponsiveCanvas(resultsChartCanvas, function (width, height, dpr) {
      var ctx = resultsChartCanvas.getContext("2d");
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      var rows = appState.notebook;
      if (rows.length === 0) {
        ctx.fillStyle = "#777777";
        ctx.font = "12px Arial, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText("Record readings in the Lab Notebook to plot Peak Load comparison", width / 2, height / 2);
        return;
      }

      var pad = { top: 20, right: 16, bottom: 32, left: 46 };
      var plotW = Math.max(60, width - pad.left - pad.right);
      var plotH = Math.max(60, height - pad.top - pad.bottom);

      var maxPeak = Math.max(appState.params.gridLimit * 1.1, 200);
      rows.forEach(function (r) { if (r.peak > maxPeak) maxPeak = r.peak * 1.1; });

      var barSlotW = plotW / rows.length;
      var barW = Math.min(36, barSlotW * 0.68);

      for (var i = 0; i < rows.length; i++) {
        var r = rows[i];
        var bh = (r.peak / maxPeak) * plotH;
        var bx = pad.left + i * barSlotW + (barSlotW - barW) / 2;
        var by = pad.top + plotH - bh;
        ctx.fillStyle = r.mode === "Optimized" ? "#3a8fc4" : "#f26b0f";
        ctx.fillRect(bx, by, barW, bh);

        ctx.fillStyle = "#333333";
        ctx.font = "9.5px Arial, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(String(Math.round(r.peak)), bx + barW / 2, by - 4);
        ctx.fillText("#" + (i + 1), bx + barW / 2, pad.top + plotH + 14);
      }

      // Limit dashed line
      var limY = pad.top + plotH - (appState.params.gridLimit / maxPeak) * plotH;
      ctx.save();
      ctx.strokeStyle = "#c92a2a";
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(pad.left, limY);
      ctx.lineTo(pad.left + plotW, limY);
      ctx.stroke();
      ctx.restore();

      ctx.strokeStyle = "#cccccc";
      ctx.strokeRect(pad.left, pad.top, plotW, plotH);
    });

    // =========================================================================
    // What-If Mini Predictor, Metrics, Tables, Notebook & Results
    // =========================================================================
    var elWhatIfEvs = document.getElementById("whatif-evs");
    var elWhatIfLimit = document.getElementById("whatif-limit");

    function updateWhatIfPredictor() {
      var curPeakEst = Math.round(190 * (appState.events.heatWave ? 1.3 : 1) + Math.min(appState.params.numEVs, appState.params.numChargers) * appState.params.chargerPower * 0.85);
      var wiEvs = parseInt(elWhatIfEvs.value, 10);
      var wiLim = parseInt(elWhatIfLimit.value, 10);
      document.getElementById("whatif-evs-val").textContent = String(wiEvs);
      document.getElementById("whatif-limit-val").textContent = String(wiLim);

      var wiPeakEst = Math.round(190 * (appState.events.heatWave ? 1.3 : 1) + Math.min(wiEvs, Math.max(appState.params.numChargers, Math.ceil(wiEvs / 4))) * appState.params.chargerPower * (appState.params.mode === "optimized" ? 0.35 : 0.85));
      if (appState.params.mode === "optimized") wiPeakEst = Math.min(wiPeakEst, wiLim);

      document.getElementById("whatif-before").textContent = curPeakEst + " kW";
      document.getElementById("whatif-after").textContent = wiPeakEst + " kW";
      document.getElementById("whatif-before-box").classList.toggle("over", curPeakEst > appState.params.gridLimit);
      document.getElementById("whatif-after-box").classList.toggle("over", wiPeakEst > wiLim);
    }

    elWhatIfEvs.addEventListener("input", updateWhatIfPredictor);
    elWhatIfLimit.addEventListener("input", updateWhatIfPredictor);

    function updateMetricsAndTables() {
      var m = computeMetrics(appState.sim, appState.params);
      document.getElementById("m-peak").textContent = m.peakLoad.toFixed(1) + " kW";
      document.getElementById("m-avg").textContent = m.avgLoad.toFixed(1) + " kW";
      document.getElementById("m-par").textContent = m.par.toFixed(2);
      document.getElementById("m-energy").textContent = m.totalEnergy.toFixed(1) + " kWh";
      document.getElementById("m-cost").textContent = "Rs " + m.totalCost.toFixed(0);
      document.getElementById("m-wait").textContent = m.avgWaitMin.toFixed(1) + " min";
      document.getElementById("m-charged").textContent = m.fullyCharged + " / " + m.totalEVs;
      document.getElementById("m-overload").textContent = m.overloadHours.toFixed(2) + " hrs";

      document.getElementById("card-peak").classList.toggle("alert", m.peakLoad > appState.params.gridLimit + 0.01);
      document.getElementById("card-overload").classList.toggle("alert", m.overloadHours > 0);

      // Clock & Scrubber
      var clockText = formatTimeFromSlot(appState.sim.currentSlot);
      elClock.textContent = clockText;
      elProgress.style.width = ((appState.sim.currentSlot / SLOTS_PER_DAY) * 100).toFixed(1) + "%";
      elScrubber.value = String(appState.sim.currentSlot);
      elScrubberLbl.textContent = clockText;

      // Infeasibility banner
      var msgs = [];
      if (appState.params.gridLimit < 190) {
        msgs.push("Base household load peaks at 190 kW around 19:00; limits below 190 kW cannot prevent base-load overload.");
      }
      if (m.partiallyCharged > 0) {
        msgs.push(m.partiallyCharged + " EV(s) left or are projected partially charged due to charger/limit capacity.");
      }
      elStatusBanner.textContent = msgs.join(" ");
      elStatusBanner.classList.toggle("visible", msgs.length > 0);

      // Observation
      if (!appState.isComparing) {
        if (appState.sim.slotLogs.length === 0) {
          elObsBox.textContent = 'Press "START" or "Step" to run the 24-hour simulation, or click "Compare Both Modes" for side-by-side results.';
        } else {
          var modeLabel = appState.params.mode === "optimized" ? "Optimized (EDF)" : "Uncoordinated";
          elObsBox.textContent =
            modeLabel + " up to " + clockText + ": Peak " + m.peakLoad.toFixed(1) + " kW (PAR " + m.par.toFixed(2) + "), Cost Rs " + m.totalCost.toFixed(0) +
            (m.overloadHours > 0 ? ". Grid limit exceeded for " + m.overloadHours.toFixed(2) + " hours." : ". Stayed within grid limit.");
        }
      }

      // Hourly Readings Table
      var rows = getHourlyReadings();
      if (rows.length === 0) {
        elReadingsBody.innerHTML = '<tr><td colspan="8" style="text-align:center;color:#777;">No simulated hours yet. Press START or Step.</td></tr>';
      } else {
        elReadingsBody.innerHTML = rows.map(function (r, idx) {
          return "<tr" + (idx === rows.length - 1 ? ' class="latest-row"' : "") + "><td>" + r.time + "</td><td>" + r.baseLoad + "</td><td>" + r.evLoad + "</td><td>" + r.totalLoad + "</td><td>" + r.activeEVs + "</td><td>" + r.queue + "</td><td>" + r.tariff + "</td><td>" + r.cost + "</td></tr>";
        }).join("");
      }

      // Legend swatch sync
      var legLive = document.getElementById("legend-live");
      var legCompare = document.getElementById("legend-compare");
      if (legLive && legCompare) {
        legLive.style.display = appState.isComparing ? "none" : "inline-flex";
        legCompare.style.display = appState.isComparing ? "inline-flex" : "none";
        var sw = legLive.querySelector(".legend-swatch");
        if (sw) sw.style.background = appState.params.mode === "optimized" ? "#3a8fc4" : "#f26b0f";
      }
    }

    function getHourlyReadings() {
      var rows = [];
      var logs = appState.sim.slotLogs;
      for (var h = 0; h < 24; h++) {
        var startIdx = h * 4;
        if (startIdx >= logs.length) break;
        var endIdx = Math.min(logs.length, startIdx + 4);
        var count = endIdx - startIdx;
        var sumBase = 0, sumEv = 0, maxTotal = 0, maxActive = 0, maxQueue = 0, sumCost = 0;
        var tariffRate = logs[startIdx].tariff;
        for (var i = startIdx; i < endIdx; i++) {
          var sl = logs[i];
          sumBase += sl.baseLoad;
          sumEv += sl.evLoad;
          if (sl.totalLoad > maxTotal) maxTotal = sl.totalLoad;
          if (sl.activeChargers > maxActive) maxActive = sl.activeChargers;
          if (sl.queueLength > maxQueue) maxQueue = sl.queueLength;
          sumCost += sl.cost;
        }
        rows.push({
          time: (h < 10 ? "0" : "") + h + ":00",
          baseLoad: (sumBase / count).toFixed(1),
          evLoad: (sumEv / count).toFixed(1),
          totalLoad: maxTotal.toFixed(1),
          activeEVs: maxActive,
          queue: maxQueue,
          tariff: "Rs " + tariffRate,
          cost: "Rs " + sumCost.toFixed(2)
        });
      }
      return rows;
    }

    function updateNotebookUI() {
      var nb = appState.notebook;
      document.getElementById("nb-count").textContent = String(nb.length);
      var tbody = document.getElementById("notebook-table-body");
      if (nb.length === 0) {
        tbody.innerHTML = '<tr><td colspan="13" style="text-align:center;color:#777;">No readings recorded yet. Run the simulation and click "Record Reading".</td></tr>';
      } else {
        tbody.innerHTML = nb.map(function (r, idx) {
          return (
            "<tr><td>" + (idx + 1) + "</td><td>" + r.time + "</td><td>" + r.mode + "</td><td>" + r.evs + "</td><td>" + r.chargers +
            "</td><td>" + r.limit + "</td><td>" + r.peak.toFixed(1) + "</td><td>" + r.avg.toFixed(1) + "</td><td>Rs " + r.cost.toFixed(0) +
            "</td><td>" + r.volt.toFixed(1) + "</td><td>" + r.curr.toFixed(1) + "</td><td>" + r.temp.toFixed(1) +
            '</td><td><button type="button" class="btn btn-outline btn-sm" data-del-nb="' + idx + '">Delete</button></td></tr>'
          );
        }).join("");

        tbody.querySelectorAll("button[data-del-nb]").forEach(function (btn) {
          btn.addEventListener("click", function () {
            var i = parseInt(btn.getAttribute("data-del-nb"), 10);
            appState.notebook.splice(i, 1);
            playClickSound(appState.soundOn);
            updateNotebookUI();
          });
        });
      }

      // Auto-generated Results Conclusion
      var resEl = document.getElementById("results-summary");
      var uncoordRows = nb.filter(function (r) { return r.mode === "Uncoordinated"; });
      var optRows = nb.filter(function (r) { return r.mode === "Optimized"; });

      if (nb.length === 0) {
        resEl.textContent = "Record at least one Uncoordinated and one Optimized reading in the Lab Notebook above to generate automatic comparative conclusions.";
      } else if (uncoordRows.length > 0 && optRows.length > 0) {
        var avgU = uncoordRows.reduce(function (a, b) { return a + b.peak; }, 0) / uncoordRows.length;
        var avgO = optRows.reduce(function (a, b) { return a + b.peak; }, 0) / optRows.length;
        var costU = uncoordRows.reduce(function (a, b) { return a + b.cost; }, 0) / uncoordRows.length;
        var costO = optRows.reduce(function (a, b) { return a + b.cost; }, 0) / optRows.length;
        var peakDiffPct = avgU > 0 ? ((avgU - avgO) / avgU) * 100 : 0;
        var costDiffPct = costU > 0 ? ((costU - costO) / costU) * 100 : 0;
        resEl.innerHTML =
          "<strong>Experimental Conclusion:</strong> Across your recorded Lab Notebook runs, <strong>Optimized</strong> mode achieved an average peak load of <strong>" +
          avgO.toFixed(1) + " kW</strong> compared to <strong>" + avgU.toFixed(1) + " kW</strong> in Uncoordinated mode (a peak change of <strong>" +
          peakDiffPct.toFixed(1) + "%</strong>) and reduced average recorded charging cost from Rs " + costU.toFixed(0) + " to Rs " + costO.toFixed(0) +
          " (<strong>" + costDiffPct.toFixed(1) + "%</strong> savings).";
      } else {
        var latest = nb[nb.length - 1];
        resEl.innerHTML =
          "<strong>" + nb.length + " reading(s) recorded</strong> (latest: " + latest.mode + " at " + latest.time + ", Peak " + latest.peak.toFixed(1) +
          " kW). Record a reading in the other scheduling mode to generate a full comparative conclusion.";
      }

      resultsChartCtrl.redraw();
    }

    function refreshAllPanels() {
      updateKnobsVisual();
      updateWhatIfPredictor();
      updateMetricsAndTables();
      updateInspectorsUI();
      animController.redraw();
      lineChartCtrl.redraw();
      if (appState.showScheduler) ganttCtrl.redraw();
      resultsChartCtrl.redraw();
    }

    // =========================================================================
    // Jump / Scrubber & Comparison Logic
    // =========================================================================
    function jumpToSlot(targetSlot) {
      var clamped = clamp(targetSlot, 0, SLOTS_PER_DAY);
      var preservedOverrides = appState.sim.manualBlockOverrides || {};
      appState.sim = createSimState(appState.params, appState.evTemplates, appState.chargerSettings);
      appState.sim.manualBlockOverrides = preservedOverrides;
      var evTmp = { heatWave: appState.events.heatWave, solarBoost: appState.events.solarBoost, powerCutSlotsLeft: 0 };
      while (appState.sim.currentSlot < clamped) {
        stepSimulationSlot(appState.sim, appState.params, evTmp, appState.breakerOn);
      }
      appState.instruments.oscHistory = [];
      var startOsc = Math.max(0, appState.sim.slotLogs.length - 40);
      for (var i = startOsc; i < appState.sim.slotLogs.length; i++) {
        appState.instruments.oscHistory.push(appState.sim.slotLogs[i].totalLoad);
      }
      while (appState.instruments.oscHistory.length < 40) {
        appState.instruments.oscHistory.unshift(0);
      }
      refreshAllPanels();
    }

    function runComparison() {
      var uParams = Object.assign({}, appState.params, { mode: "uncoordinated" });
      var oParams = Object.assign({}, appState.params, { mode: "optimized" });
      var resU = runFullSimulation(uParams, appState.evTemplates, appState.events, appState.chargerSettings);
      var resO = runFullSimulation(oParams, appState.evTemplates, appState.events, appState.chargerSettings);
      appState.comparisonResults = { uncoord: resU, opt: resO };
      appState.isComparing = true;

      var mu = resU.metrics;
      var mo = resO.metrics;
      function pctImp(oldVal, newVal, lowerIsBetter) {
        if (oldVal === 0) return newVal === 0 ? "0.0%" : "-";
        var diff = lowerIsBetter ? oldVal - newVal : newVal - oldVal;
        var pct = (diff / oldVal) * 100;
        return (pct > 0 ? "+" : "") + pct.toFixed(1) + "%";
      }

      var rows = [
        ["Peak Load (kW)", mu.peakLoad.toFixed(1), mo.peakLoad.toFixed(1), pctImp(mu.peakLoad, mo.peakLoad, true)],
        ["Average Load (kW)", mu.avgLoad.toFixed(1), mo.avgLoad.toFixed(1), pctImp(mu.avgLoad, mo.avgLoad, true)],
        ["Peak-to-Average Ratio (PAR)", mu.par.toFixed(2), mo.par.toFixed(2), pctImp(mu.par, mo.par, true)],
        ["Total Energy Delivered (kWh)", mu.totalEnergy.toFixed(1), mo.totalEnergy.toFixed(1), pctImp(mu.totalEnergy, mo.totalEnergy, false)],
        ["Total Charging Cost (Rs)", "Rs " + mu.totalCost.toFixed(0), "Rs " + mo.totalCost.toFixed(0), pctImp(mu.totalCost, mo.totalCost, true)],
        ["Average Waiting Time (min)", mu.avgWaitMin.toFixed(1), mo.avgWaitMin.toFixed(1), pctImp(mu.avgWaitMin, mo.avgWaitMin, true)],
        ["EVs Fully Charged", mu.fullyCharged + "/" + mu.totalEVs, mo.fullyCharged + "/" + mo.totalEVs, "-"],
        ["Overload Duration (hrs)", mu.overloadHours.toFixed(2), mo.overloadHours.toFixed(2), pctImp(mu.overloadHours, mo.overloadHours, true)]
      ];

      elCompareBody.innerHTML = rows.map(function (r) {
        return "<tr><td><strong>" + r[0] + "</strong></td><td>" + r[1] + "</td><td>" + r[2] + "</td><td>" + r[3] + "</td></tr>";
      }).join("");
      elComparePanel.hidden = false;

      var peakRed = mu.peakLoad > 0 ? ((mu.peakLoad - mo.peakLoad) / mu.peakLoad) * 100 : 0;
      var costRed = mu.totalCost > 0 ? ((mu.totalCost - mo.totalCost) / mu.totalCost) * 100 : 0;
      elObsBox.textContent =
        "Optimized scheduling reduced peak load by " + peakRed.toFixed(1) + "% and charging cost by " + costRed.toFixed(1) +
        "% compared to uncoordinated charging.";
      refreshAllPanels();
    }

    function regenerateScenario() {
      appState.isRunning = false;
      syncPlayButtons();
      syncChargerSettingsCount();
      appState.evTemplates = generateScenarioEVs(appState.params);
      appState.sim = createSimState(appState.params, appState.evTemplates, appState.chargerSettings);
      appState.instruments.oscHistory = new Array(40).fill(0);
      if (appState.isComparing) runComparison();
      refreshAllPanels();
    }

    function recomputeMidRun() {
      appState.sim.planAllocationsSynced = false;
      if (appState.params.mode === "optimized") {
        recomputeOptimizedPlan(appState.sim, appState.params, appState.events, appState.sim.currentSlot);
        appState.sim.planAllocationsSynced = true;
      }
      if (appState.isComparing) runComparison();
      refreshAllPanels();
    }

    // =========================================================================
    // Control Bindings: Rotary Knobs, Switches, Buttons, Presets, Events
    // =========================================================================
    // Mobile controls collapse
    var controlsToggleBtn = document.getElementById("sim-controls-toggle");
    var controlsBody = document.getElementById("sim-controls-body");
    if (controlsToggleBtn && controlsBody) {
      controlsToggleBtn.addEventListener("click", function () {
        var collapsed = controlsBody.classList.toggle("collapsed");
        controlsToggleBtn.textContent = collapsed ? "Show Controls" : "Hide Controls";
        controlsToggleBtn.setAttribute("aria-expanded", String(!collapsed));
      });
    }

    // Rotary Knob: Grid Limit (mouse & touch via Pointer Events)
    (function setupLimitKnob() {
      var dragging = false;
      var startY = 0;
      var startX = 0;
      var startVal = appState.params.gridLimit;
      knobLimit.addEventListener("pointerdown", function (e) {
        dragging = true;
        startY = e.clientY;
        startX = e.clientX;
        startVal = appState.params.gridLimit;
        try { knobLimit.setPointerCapture(e.pointerId); } catch (err) {}
      });
      knobLimit.addEventListener("pointermove", function (e) {
        if (!dragging) return;
        var delta = (startY - e.clientY) + (e.clientX - startX);
        var nextVal = clamp(Math.round((startVal + delta * 1.5) / 10) * 10, 150, 500);
        if (nextVal !== appState.params.gridLimit) {
          appState.params.gridLimit = nextVal;
          recomputeMidRun();
        }
      });
      knobLimit.addEventListener("pointerup", function () {
        if (dragging) {
          dragging = false;
          playClickSound(appState.soundOn);
        }
      });
      knobLimit.addEventListener("keydown", function (e) {
        if (e.key === "ArrowUp" || e.key === "ArrowRight") {
          e.preventDefault();
          appState.params.gridLimit = clamp(appState.params.gridLimit + 10, 150, 500);
          recomputeMidRun();
        } else if (e.key === "ArrowDown" || e.key === "ArrowLeft") {
          e.preventDefault();
          appState.params.gridLimit = clamp(appState.params.gridLimit - 10, 150, 500);
          recomputeMidRun();
        }
      });
    })();

    // Rotary Knob: Charger Power (7 / 11 / 22 kW)
    (function setupPowerKnob() {
      var levels = [7, 11, 22];
      var dragging = false;
      var startX = 0;
      var startY = 0;
      var startIdx = 1;

      function applyPower(pw) {
        appState.params.chargerPower = pw;
        appState.chargerSettings.forEach(function (cs, idx) {
          cs.powerCap = pw;
          if (appState.sim.chargers[idx]) appState.sim.chargers[idx].powerCap = pw;
        });
        recomputeMidRun();
      }

      knobPower.addEventListener("pointerdown", function (e) {
        dragging = true;
        startX = e.clientX;
        startY = e.clientY;
        startIdx = levels.indexOf(appState.params.chargerPower);
        if (startIdx < 0) startIdx = 1;
        try { knobPower.setPointerCapture(e.pointerId); } catch (err) {}
      });
      knobPower.addEventListener("pointermove", function (e) {
        if (!dragging) return;
        var delta = (e.clientX - startX) + (startY - e.clientY);
        var stepShift = Math.round(delta / 25);
        var nextIdx = clamp(startIdx + stepShift, 0, 2);
        if (levels[nextIdx] !== appState.params.chargerPower) {
          applyPower(levels[nextIdx]);
          playClickSound(appState.soundOn);
        }
      });
      knobPower.addEventListener("pointerup", function (e) {
        if (!dragging) return;
        dragging = false;
        if (Math.hypot(e.clientX - startX, e.clientY - startY) < 5) {
          var nextIdx = (levels.indexOf(appState.params.chargerPower) + 1) % 3;
          applyPower(levels[nextIdx]);
          playClickSound(appState.soundOn);
        }
      });
      knobPower.addEventListener("keydown", function (e) {
        var curIdx = levels.indexOf(appState.params.chargerPower);
        if (e.key === "ArrowUp" || e.key === "ArrowRight") {
          e.preventDefault();
          applyPower(levels[clamp(curIdx + 1, 0, 2)]);
        } else if (e.key === "ArrowDown" || e.key === "ArrowLeft") {
          e.preventDefault();
          applyPower(levels[clamp(curIdx - 1, 0, 2)]);
        }
      });
    })();

    // Main Breaker Toggle
    btnBreaker.addEventListener("click", function () {
      appState.breakerOn = !appState.breakerOn;
      btnBreaker.classList.toggle("on", appState.breakerOn);
      btnBreaker.classList.toggle("breaker-off", !appState.breakerOn);
      btnBreaker.setAttribute("aria-checked", String(appState.breakerOn));
      elBreakerText.textContent = appState.breakerOn ? "ON" : "OFF";
      playClickSound(appState.soundOn);
      if (!appState.breakerOn) {
        showEventBanner("MAIN BREAKER OFF: Grid disconnected. Chargers stopped and instruments zeroed.");
        addEventLog("Main Breaker switched OFF.");
      } else {
        showEventBanner("Main Breaker switched ON. Power restored.");
        addEventLog("Main Breaker switched ON.");
      }
      refreshAllPanels();
    });

    // Sound Toggle
    btnSound.addEventListener("click", function () {
      appState.soundOn = !appState.soundOn;
      btnSound.classList.toggle("on", appState.soundOn);
      btnSound.setAttribute("aria-checked", String(appState.soundOn));
      if (appState.soundOn) playClickSound(true);
    });

    // Smart Scheduler Toggle
    btnToggleScheduler.addEventListener("click", function () {
      appState.showScheduler = !appState.showScheduler;
      btnToggleScheduler.classList.toggle("on", appState.showScheduler);
      btnToggleScheduler.setAttribute("aria-checked", String(appState.showScheduler));
      elSchedulerPanel.hidden = !appState.showScheduler;
      playClickSound(appState.soundOn);
      if (appState.showScheduler) {
        ganttCtrl.redraw();
      }
    });

    // Standard Sliders & Selects
    elEvsSlider.addEventListener("input", function () {
      appState.params.numEVs = parseInt(elEvsSlider.value, 10);
      elEvsVal.textContent = String(appState.params.numEVs);
      regenerateScenario();
    });

    elChargersSlider.addEventListener("input", function () {
      appState.params.numChargers = parseInt(elChargersSlider.value, 10);
      elChargersVal.textContent = String(appState.params.numChargers);
      regenerateScenario();
    });

    elPowerSelect.addEventListener("change", function () {
      var pw = parseInt(elPowerSelect.value, 10);
      appState.params.chargerPower = pw;
      appState.chargerSettings.forEach(function (cs, idx) {
        cs.powerCap = pw;
        if (appState.sim.chargers[idx]) appState.sim.chargers[idx].powerCap = pw;
      });
      playClickSound(appState.soundOn);
      recomputeMidRun();
    });

    elLimitSlider.addEventListener("input", function () {
      appState.params.gridLimit = parseInt(elLimitSlider.value, 10);
      recomputeMidRun();
    });

    function bindSegmentedGroup(groupId, onSelect) {
      var group = document.getElementById(groupId);
      if (!group) return;
      group.querySelectorAll("button[data-val]").forEach(function (btn) {
        btn.addEventListener("click", function () {
          updateSegmentedButtons(groupId, btn.getAttribute("data-val"));
          playClickSound(appState.soundOn);
          onSelect(btn.getAttribute("data-val"));
        });
      });
    }

    bindSegmentedGroup("ctrl-arrival", function (val) {
      appState.params.arrivalPattern = val;
      regenerateScenario();
    });

    bindSegmentedGroup("ctrl-tariff", function (val) {
      appState.params.tariff = val;
      recomputeMidRun();
    });

    bindSegmentedGroup("ctrl-mode", function (val) {
      appState.params.mode = val;
      recomputeMidRun();
    });

    bindSegmentedGroup("ctrl-speed", function (val) {
      appState.params.speed = parseInt(val, 10);
    });

    // Presets
    document.querySelectorAll(".preset-btn[data-preset]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var p = btn.getAttribute("data-preset");
        if (p === "evening-rush") {
          Object.assign(appState.params, { numEVs: 20, numChargers: 4, chargerPower: 11, arrivalPattern: "evening", gridLimit: 300, tariff: "tou", mode: "uncoordinated" });
        } else if (p === "morning-commute") {
          Object.assign(appState.params, { numEVs: 25, numChargers: 6, chargerPower: 11, arrivalPattern: "morning", gridLimit: 280, tariff: "tou", mode: "optimized" });
        } else if (p === "stress-test") {
          Object.assign(appState.params, { numEVs: 40, numChargers: 8, chargerPower: 22, arrivalPattern: "evening", gridLimit: 250, tariff: "tou", mode: "uncoordinated" });
        } else if (p === "smart-valley") {
          Object.assign(appState.params, { numEVs: 30, numChargers: 6, chargerPower: 11, arrivalPattern: "evening", gridLimit: 260, tariff: "tou", mode: "optimized" });
        }
        elEvsSlider.value = String(appState.params.numEVs);
        elEvsVal.textContent = String(appState.params.numEVs);
        elChargersSlider.value = String(appState.params.numChargers);
        elChargersVal.textContent = String(appState.params.numChargers);
        updateSegmentedButtons("ctrl-arrival", appState.params.arrivalPattern);
        updateSegmentedButtons("ctrl-tariff", appState.params.tariff);
        updateSegmentedButtons("ctrl-mode", appState.params.mode);
        playClickSound(appState.soundOn);
        addEventLog("Loaded preset: " + btn.textContent + ".");
        regenerateScenario();
      });
    });

    // Transport Controls (Start / Pause / Emergency Stop / Reset / Step / Mobile Sticky)
    function handleStart() {
      if (appState.sim.currentSlot >= SLOTS_PER_DAY) {
        appState.sim = createSimState(appState.params, appState.evTemplates, appState.chargerSettings);
        appState.instruments.oscHistory = new Array(40).fill(0);
      }
      appState.isComparing = false;
      appState.isRunning = true;
      syncPlayButtons();
      playClickSound(appState.soundOn);
      appState.lastStepTime = performance.now();
    }

    function handlePause() {
      appState.isRunning = false;
      syncPlayButtons();
      playClickSound(appState.soundOn);
    }

    function handleEmergencyStop() {
      appState.isRunning = false;
      syncPlayButtons();
      playClickSound(appState.soundOn);
      showEventBanner("EMERGENCY STOP pressed: Simulation halted.");
      addEventLog("EMERGENCY STOP triggered.");
    }

    btnStart.addEventListener("click", handleStart);
    if (mobStart) mobStart.addEventListener("click", handleStart);
    btnPause.addEventListener("click", handlePause);
    if (mobPause) mobPause.addEventListener("click", handlePause);
    btnStopEmerg.addEventListener("click", handleEmergencyStop);
    if (mobStop) mobStop.addEventListener("click", handleEmergencyStop);

    btnStep.addEventListener("click", function () {
      appState.isRunning = false;
      appState.isComparing = false;
      syncPlayButtons();
      playClickSound(appState.soundOn);
      if (appState.sim.currentSlot < SLOTS_PER_DAY) {
        stepSimulationSlot(appState.sim, appState.params, appState.events, appState.breakerOn);
        pushOscilloscopeSample();
        refreshAllPanels();
      }
    });

    btnStepBack.addEventListener("click", function () {
      appState.isRunning = false;
      appState.isComparing = false;
      syncPlayButtons();
      playClickSound(appState.soundOn);
      if (appState.sim.currentSlot > 0) {
        jumpToSlot(appState.sim.currentSlot - 1);
      }
    });

    elScrubber.addEventListener("input", function () {
      appState.isRunning = false;
      appState.isComparing = false;
      syncPlayButtons();
      jumpToSlot(parseInt(elScrubber.value, 10));
    });

    btnReset.addEventListener("click", function () {
      appState.isRunning = false;
      appState.isComparing = false;
      appState.comparisonResults = null;
      appState.events = { heatWave: false, solarBoost: false, powerCutSlotsLeft: 0 };
      document.getElementById("evt-heatwave").classList.remove("active");
      document.getElementById("evt-solar").classList.remove("active");
      elComparePanel.hidden = true;
      showEventBanner("");
      syncPlayButtons();
      playClickSound(appState.soundOn);
      appState.sim = createSimState(appState.params, appState.evTemplates, appState.chargerSettings);
      appState.instruments.oscHistory = new Array(40).fill(0);
      addEventLog("Simulation reset to 00:00.");
      refreshAllPanels();
    });

    btnCompare.addEventListener("click", function () {
      appState.isRunning = false;
      syncPlayButtons();
      playClickSound(appState.soundOn);
      runComparison();
    });

    btnCsv.addEventListener("click", function () {
      var rows = getHourlyReadings();
      if (rows.length === 0) {
        alert("No simulated readings yet. Press START or Step first.");
        return;
      }
      var headers = ["Time", "Base Load (kW)", "EV Load (kW)", "Total Load (kW)", "Active EVs", "Queue", "Tariff", "Cost"];
      var lines = [headers.join(",")];
      rows.forEach(function (r) {
        lines.push([r.time, r.baseLoad, r.evLoad, r.totalLoad, r.activeEVs, r.queue, r.tariff, r.cost].join(","));
      });
      var blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url;
      a.download = "ev-charging-simulation-" + appState.params.mode + ".csv";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    });

    // Dynamic EV Add / Remove / Burst
    function spawnSingleEv(slotOffset) {
      var nextId = appState.evTemplates.reduce(function (mx, e) { return Math.max(mx, e.id); }, 0) + 1;
      var arrSlot = clamp(appState.sim.currentSlot + (slotOffset || 0), 0, 92);
      var depSlot = clamp(arrSlot + 16 + Math.floor(Math.random() * 16), arrSlot + 6, SLOTS_PER_DAY);
      var initSoc = 22 + Math.random() * 25;
      var tpl = { id: nextId, arrivalSlot: arrSlot, departureSlot: depSlot, initialSoC: initSoc, targetSoC: EV_TARGET_SOC, capacityKwh: EV_CAPACITY_KWH, priority: false };
      appState.evTemplates.push(tpl);

      var evObj = {
        id: tpl.id, arrivalSlot: tpl.arrivalSlot, departureSlot: tpl.departureSlot, initialSoC: tpl.initialSoC,
        soc: tpl.initialSoC, targetSoC: tpl.targetSoC, capacityKwh: tpl.capacityKwh, priority: false,
        status: "queued", chargerIndex: -1, plugInSlot: -1, waitSlots: 0, energyDeliveredGridKwh: 0, costSoFar: 0,
        currentPowerKw: 0, partiallyCharged: false, forcedLeave: false
      };
      appState.sim.evs.push(evObj);
      // Try immediate plug-in or queue
      var plugged = false;
      for (var c = 0; c < appState.sim.chargers.length; c++) {
        if (!appState.sim.chargers[c].disabled && appState.sim.chargers[c].evId === null) {
          evObj.status = "charging";
          evObj.chargerIndex = c;
          evObj.plugInSlot = appState.sim.currentSlot;
          appState.sim.chargers[c].evId = evObj.id;
          appState.sim.chargers[c].snapFlash = 10;
          plugged = true;
          break;
        }
      }
      if (!plugged) appState.sim.queue.push(evObj.id);
      return evObj.id;
    }

    document.getElementById("btn-add-ev").addEventListener("click", function () {
      var id = spawnSingleEv(0);
      if (appState.params.mode === "optimized") {
        recomputeOptimizedPlan(appState.sim, appState.params, appState.events, appState.sim.currentSlot);
      }
      playClickSound(appState.soundOn);
      addEventLog("Spawned new EV #" + id + " into station.");
      refreshAllPanels();
    });

    document.getElementById("btn-remove-ev").addEventListener("click", function () {
      if (appState.sim.queue.length > 0) {
        var remId = appState.sim.queue.pop();
        var ev = findEvById(appState.sim, remId);
        if (ev) ev.status = "done";
        addEventLog("Removed queued EV #" + remId + ".");
      } else {
        for (var i = appState.sim.evs.length - 1; i >= 0; i--) {
          if (appState.sim.evs[i].status === "scheduled") {
            var sid = appState.sim.evs[i].id;
            appState.sim.evs.splice(i, 1);
            addEventLog("Removed scheduled EV #" + sid + ".");
            break;
          }
        }
      }
      playClickSound(appState.soundOn);
      refreshAllPanels();
    });

    document.getElementById("btn-burst-ev").addEventListener("click", function () {
      var ids = [];
      for (var i = 0; i < 5; i++) ids.push("#" + spawnSingleEv(0));
      if (appState.params.mode === "optimized") {
        recomputeOptimizedPlan(appState.sim, appState.params, appState.events, appState.sim.currentSlot);
      }
      playClickSound(appState.soundOn);
      showEventBanner("Random Burst: 5 EVs arrived simultaneously (" + ids.join(", ") + ")!");
      addEventLog("Random Burst added 5 EVs: " + ids.join(", "));
      refreshAllPanels();
    });

    // Scenario Events
    document.getElementById("evt-heatwave").addEventListener("click", function () {
      appState.events.heatWave = !appState.events.heatWave;
      this.classList.toggle("active", appState.events.heatWave);
      playClickSound(appState.soundOn);
      if (appState.events.heatWave) {
        showEventBanner("Heat Wave Active: Residential base load increased by +30%!");
        addEventLog("Heat Wave triggered (+30% base load).");
      } else {
        showEventBanner("Heat Wave ended. Base load returned to normal.");
        addEventLog("Heat Wave cleared.");
      }
      recomputeMidRun();
    });

    document.getElementById("evt-powercut").addEventListener("click", function () {
      appState.events.powerCutSlotsLeft = 2; // 2 slots = 30 min
      playClickSound(appState.soundOn);
      showEventBanner("Power Cut Event: Grid disconnected for next 30 minutes (2 slots)!");
      addEventLog("Power Cut initiated (30 min / 2 slots).");
      refreshAllPanels();
    });

    document.getElementById("evt-solar").addEventListener("click", function () {
      appState.events.solarBoost = !appState.events.solarBoost;
      this.classList.toggle("active", appState.events.solarBoost);
      playClickSound(appState.soundOn);
      if (appState.events.solarBoost) {
        showEventBanner("Solar Boost Active: -40 kW net base load between 10:00 and 16:00!");
        addEventLog("Solar Boost activated (-40 kW, 10:00-16:00).");
      } else {
        showEventBanner("Solar Boost deactivated.");
        addEventLog("Solar Boost cleared.");
      }
      recomputeMidRun();
    });

    document.getElementById("evt-reducelimit").addEventListener("click", function () {
      var newLim = clamp(Math.round((appState.params.gridLimit * 0.8) / 10) * 10, 150, 500);
      appState.params.gridLimit = newLim;
      playClickSound(appState.soundOn);
      showEventBanner("Transformer Derating: Grid limit reduced by 20% to " + newLim + " kW!");
      addEventLog("Grid Limit reduced by 20% to " + newLim + " kW.");
      recomputeMidRun();
    });

    // Lab Notebook Recording & CSV
    document.getElementById("btn-record-reading").addEventListener("click", function () {
      if (appState.notebook.length >= 20) {
        alert("Lab Notebook is full (maximum 20 rows). Delete a row or clear to record more.");
        return;
      }
      var m = computeMetrics(appState.sim, appState.params);
      appState.notebook.push({
        time: formatTimeFromSlot(appState.sim.currentSlot),
        mode: appState.params.mode === "optimized" ? "Optimized" : "Uncoordinated",
        evs: appState.sim.evs.length,
        chargers: appState.params.numChargers,
        limit: appState.params.gridLimit,
        peak: m.peakLoad,
        avg: m.avgLoad,
        cost: m.totalCost,
        volt: appState.instruments.voltNeedle,
        curr: appState.instruments.ampNeedle,
        temp: appState.instruments.tempDisplay
      });
      playClickSound(appState.soundOn);
      addEventLog("Recorded reading #" + appState.notebook.length + " in Lab Notebook.");
      updateNotebookUI();
    });

    document.getElementById("btn-nb-clear").addEventListener("click", function () {
      appState.notebook = [];
      playClickSound(appState.soundOn);
      updateNotebookUI();
    });

    document.getElementById("btn-nb-csv").addEventListener("click", function () {
      if (appState.notebook.length === 0) {
        alert("No Lab Notebook readings recorded yet.");
        return;
      }
      var headers = ["#", "Time", "Mode", "EVs", "Chargers", "Limit (kW)", "Peak (kW)", "Avg (kW)", "Cost (Rs)", "Volt (V)", "Curr (A)", "Temp (C)"];
      var lines = [headers.join(",")];
      appState.notebook.forEach(function (r, idx) {
        lines.push([idx + 1, r.time, r.mode, r.evs, r.chargers, r.limit, r.peak.toFixed(1), r.avg.toFixed(1), r.cost.toFixed(2), r.volt.toFixed(1), r.curr.toFixed(1), r.temp.toFixed(1)].join(","));
      });
      var blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url;
      a.download = "ev-lab-notebook.csv";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    });

    // 5-Step Guided Tour
    var tourSteps = [
      {
        el: "tour-controls",
        title: "1. Experiment Setup & Physical Controls",
        desc: "Toggle the Main Breaker, turn the draggable rotary knobs for Grid Limit and Charger Power, load Quick Presets, or press START / STOP."
      },
      {
        el: "tour-scene",
        title: "2. Interactive Live Scene",
        desc: "Click any charger post or EV car to inspect/disable/prioritize it, drag waiting cars onto FREE chargers, or scrub through any time of day."
      },
      {
        el: "tour-instruments",
        title: "3. Virtual Instrument Panel",
        desc: "Observe real-time analog dials (Load, Voltmeter, Ammeter, Tariff Clock), 7-segment Wattmeter, rolling Energy Odometer, Thermal Stress, and LEDs."
      },
      {
        el: "btn-toggle-scheduler",
        title: "4. Smart Scheduler Gantt Timeline",
        desc: "Enable 'Show Smart Scheduler' at the top to view the 24-hour charger Gantt chart and drag charging blocks in Optimized mode."
      },
      {
        el: "tour-notebook",
        title: "5. Lab Notebook & Results",
        desc: "Click 'Record Reading' under different modes to log experimental observations and generate comparative conclusions and charts."
      }
    ];
    var tourIndex = 0;
    var elTourOverlay = document.getElementById("tour-overlay");

    function clearTourHighlight() {
      document.querySelectorAll(".tour-highlight").forEach(function (el) {
        el.classList.remove("tour-highlight");
      });
    }

    function renderTourStep() {
      clearTourHighlight();
      var step = tourSteps[tourIndex];
      document.getElementById("tour-step-badge").textContent = "Step " + (tourIndex + 1) + " of " + tourSteps.length;
      document.getElementById("tour-title").textContent = step.title;
      document.getElementById("tour-desc").textContent = step.desc;
      document.getElementById("tour-next").textContent = tourIndex === tourSteps.length - 1 ? "Finish" : "Next";
      var target = document.getElementById(step.el);
      if (target) {
        target.classList.add("tour-highlight");
        target.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    }

    document.getElementById("btn-help-tour").addEventListener("click", function () {
      tourIndex = 0;
      elTourOverlay.classList.add("open");
      renderTourStep();
    });

    document.getElementById("tour-next").addEventListener("click", function () {
      if (tourIndex < tourSteps.length - 1) {
        tourIndex += 1;
        renderTourStep();
      } else {
        clearTourHighlight();
        elTourOverlay.classList.remove("open");
      }
    });

    document.getElementById("tour-skip").addEventListener("click", function () {
      clearTourHighlight();
      elTourOverlay.classList.remove("open");
    });

    // =========================================================================
    // Single Unified requestAnimationFrame Loop (60 fps)
    // =========================================================================
    function mainLoop(now) {
      if (appState.isRunning) {
        var intervalMs = Math.max(30, 450 / appState.params.speed);
        if (now - appState.lastStepTime >= intervalMs) {
          appState.lastStepTime = now;
          var advanced = stepSimulationSlot(appState.sim, appState.params, appState.events, appState.breakerOn);
          if (!advanced) {
            appState.isRunning = false;
            syncPlayButtons();
          } else {
            pushOscilloscopeSample();
            updateMetricsAndTables();
            updateInspectorsUI();
            lineChartCtrl.redraw();
            if (appState.showScheduler) ganttCtrl.redraw();
          }
        }
      }

      appState.anim.blinkPhase = (appState.anim.blinkPhase + 1) % 3600;
      if (appState.isRunning && appState.breakerOn && appState.events.powerCutSlotsLeft === 0) {
        appState.anim.dashOffset = (appState.anim.dashOffset + 0.8) % 22;
      }
      for (var d = appState.sim.departingGhosts.length - 1; d >= 0; d--) {
        appState.sim.departingGhosts[d].progress += appState.isRunning ? 0.035 : 0.018;
        if (appState.sim.departingGhosts[d].progress > 1.1) {
          appState.sim.departingGhosts.splice(d, 1);
        }
      }

      animController.redraw();
      updateInstrumentsFrame();
      requestAnimationFrame(mainLoop);
    }

    syncPlayButtons();
    updateNotebookUI();
    refreshAllPanels();
    requestAnimationFrame(mainLoop);
  });
})();
