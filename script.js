/**
 * Main UI Controller for the EV Charging Station Scheduling Virtual Lab.
 * Handles SPA tab navigation, quizzes (Pretest & Posttest), feedback form,
 * simulation inputs/EV table, Chart.js visualizations, inference text, and CSV export.
 */
(function (global) {
  'use strict';

  document.addEventListener('DOMContentLoaded', () => {
    const {
      SLOTS_PER_DAY,
      DT,
      MIN_SLOT_POWER_KW
    } = EVLab.constants;
    const {
      slotToTimeStr,
      timeStrToSlot,
      validateInputs,
      generateRandomEVs
    } = EVLab.utils;
    const {
      BASE_LOAD_PROFILES,
      PRETEST_QUESTIONS,
      POSTTEST_QUESTIONS
    } = EVLab.data;
    const { uncontrolled, fcfs, tou, optimized } = EVLab.algorithms;

    // ==================== Application State ====================
    const state = {
      activeTab: 'aim',
      evs: [],
      baseLoadHourly: [...BASE_LOAD_PROFILES.residential.hourly],
      selectedSocEvIds: [],
      ganttPage: 0,
      ganttPageSize: 15,
      lastSelectedResult: null,
      lastAllResults: null,
      lastParams: null,
      charts: {
        loadCurve: null,
        gantt: null,
        soc: null,
        comparison: null
      },
      feedbackRating: 5
    };

    // ==================== DOM References ====================
    const layoutEl = document.getElementById('vlLayout');
    const menuToggleBtn = document.getElementById('menuToggleBtn');
    const sidebarBackdrop = document.getElementById('sidebarBackdrop');
    const navBtns = Array.from(document.querySelectorAll('.vl-nav-btn'));
    const tabPanels = Array.from(document.querySelectorAll('.vl-tab-panel'));

    // Simulation inputs
    const numEvsRange = document.getElementById('numEvsRange');
    const numEvsInput = document.getElementById('numEvsInput');
    const numPortsRange = document.getElementById('numPortsRange');
    const numPortsInput = document.getElementById('numPortsInput');
    const chargerPowerSelect = document.getElementById('chargerPowerSelect');
    const efficiencyInput = document.getElementById('efficiencyInput');
    const minCapInput = document.getElementById('minCapInput');
    const maxCapInput = document.getElementById('maxCapInput');
    const minSocInput = document.getElementById('minSocInput');
    const maxSocInput = document.getElementById('maxSocInput');
    const targetSocInput = document.getElementById('targetSocInput');
    const baseProfileSelect = document.getElementById('baseProfileSelect');
    const profileDescText = document.getElementById('profileDescText');
    const transformerLimitInput = document.getElementById('transformerLimitInput');
    const toggleBaseLoadEditorBtn = document.getElementById('toggleBaseLoadEditorBtn');
    const baseLoadEditorWrap = document.getElementById('baseLoadEditorWrap');
    const baseLoadHourlyGrid = document.getElementById('baseLoadHourlyGrid');
    const tariffModeSelect = document.getElementById('tariffModeSelect');
    const algorithmSelect = document.getElementById('algorithmSelect');
    const flatTariffBox = document.getElementById('flatTariffBox');
    const touTariffBox = document.getElementById('touTariffBox');
    const flatPriceInput = document.getElementById('flatPriceInput');
    const offPeakPriceInput = document.getElementById('offPeakPriceInput');
    const normalPriceInput = document.getElementById('normalPriceInput');
    const peakPriceInput = document.getElementById('peakPriceInput');

    const evEntryRadios = Array.from(document.querySelectorAll('input[name="evEntryMode"]'));
    const toggleFleetTableBtn = document.getElementById('toggleFleetTableBtn');
    const fleetTableContainer = document.getElementById('fleetTableContainer');
    const evFleetTableBody = document.getElementById('evFleetTableBody');
    const fleetCountBadge = document.getElementById('fleetCountBadge');
    const addManualEvBtn = document.getElementById('addManualEvBtn');

    const generateEvsBtn = document.getElementById('generateEvsBtn');
    const runSimBtn = document.getElementById('runSimBtn');
    const compareAllBtn = document.getElementById('compareAllBtn');
    const resetSimBtn = document.getElementById('resetSimBtn');
    const downloadCsvBtn = document.getElementById('downloadCsvBtn');
    const simErrorBox = document.getElementById('simErrorBox');

    const ganttPrevBtn = document.getElementById('ganttPrevBtn');
    const ganttNextBtn = document.getElementById('ganttNextBtn');
    const ganttPageLabel = document.getElementById('ganttPageLabel');
    const socEvCheckboxes = document.getElementById('socEvCheckboxes');

    // ==================== 1. SPA Tab & Sidebar Navigation ====================
    function switchTab(tabId) {
      const targetPanel = document.getElementById(`tab-${tabId}`);
      if (!targetPanel) return;

      state.activeTab = tabId;
      navBtns.forEach((btn) => {
        const isActive = btn.dataset.tab === tabId;
        btn.classList.toggle('active', isActive);
        btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
      });

      tabPanels.forEach((panel) => {
        panel.classList.toggle('active', panel.id === `tab-${tabId}`);
      });

      if (global.history && global.history.replaceState) {
        global.history.replaceState(null, '', `#${tabId}`);
      }

      // Close mobile drawer after selecting a tab
      layoutEl.classList.remove('mobile-sidebar-open');

      // Ensure Chart.js canvases resize properly when Simulation tab becomes visible
      if (tabId === 'simulation') {
        setTimeout(() => {
          Object.values(state.charts).forEach((ch) => {
            if (ch && typeof ch.resize === 'function') ch.resize();
          });
        }, 50);
      }
    }

    navBtns.forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    menuToggleBtn.addEventListener('click', () => {
      if (global.innerWidth <= 900) {
        const opened = layoutEl.classList.toggle('mobile-sidebar-open');
        menuToggleBtn.setAttribute('aria-expanded', opened ? 'true' : 'false');
      } else {
        const collapsed = layoutEl.classList.toggle('sidebar-collapsed');
        menuToggleBtn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
        setTimeout(() => {
          Object.values(state.charts).forEach((ch) => {
            if (ch && typeof ch.resize === 'function') ch.resize();
          });
        }, 260);
      }
    });

    sidebarBackdrop.addEventListener('click', () => {
      layoutEl.classList.remove('mobile-sidebar-open');
      menuToggleBtn.setAttribute('aria-expanded', 'false');
    });

    // Support direct hash links (e.g., #simulation) on initial load
    const initialHash = (global.location.hash || '').replace('#', '').toLowerCase();
    if (initialHash && document.getElementById(`tab-${initialHash}`)) {
      switchTab(initialHash);
    }

    // ==================== 2. Pretest & Posttest Quiz Engine ====================
    function renderQuiz(formId, questions, prefix) {
      const formEl = document.getElementById(formId);
      formEl.innerHTML = '';

      questions.forEach((q, qIdx) => {
        const card = document.createElement('div');
        card.className = 'vl-question-card';
        card.id = `${prefix}-card-${qIdx}`;

        const title = document.createElement('p');
        title.className = 'vl-q-title';
        title.textContent = `Q${qIdx + 1}. ${q.question}`;
        card.appendChild(title);

        const optsWrap = document.createElement('div');
        optsWrap.className = 'vl-q-options';

        q.options.forEach((optText, optIdx) => {
          const label = document.createElement('label');
          label.className = 'vl-q-option';
          label.id = `${prefix}-opt-${qIdx}-${optIdx}`;

          const radio = document.createElement('input');
          radio.type = 'radio';
          radio.name = `${prefix}-q-${qIdx}`;
          radio.value = String(optIdx);

          const span = document.createElement('span');
          span.textContent = optText;

          label.appendChild(radio);
          label.appendChild(span);
          optsWrap.appendChild(label);
        });

        const exp = document.createElement('div');
        exp.className = 'vl-q-explanation hidden';
        exp.id = `${prefix}-exp-${qIdx}`;
        exp.innerHTML = `<strong>Explanation:</strong> ${q.explanation}`;

        card.appendChild(optsWrap);
        card.appendChild(exp);
        formEl.appendChild(card);
      });
    }

    function gradeQuiz(formId, bannerId, questions, prefix, isPosttest) {
      let score = 0;
      let answered = 0;

      questions.forEach((q, qIdx) => {
        const card = document.getElementById(`${prefix}-card-${qIdx}`);
        const exp = document.getElementById(`${prefix}-exp-${qIdx}`);
        const selected = document.querySelector(`input[name="${prefix}-q-${qIdx}"]:checked`);

        card.classList.remove('q-correct', 'q-wrong');
        q.options.forEach((_, optIdx) => {
          const optEl = document.getElementById(`${prefix}-opt-${qIdx}-${optIdx}`);
          optEl.classList.remove('opt-correct', 'opt-wrong');
        });

        const correctOptEl = document.getElementById(`${prefix}-opt-${qIdx}-${q.correctIndex}`);
        correctOptEl.classList.add('opt-correct');

        if (selected) {
          answered += 1;
          const chosenIdx = parseInt(selected.value, 10);
          if (chosenIdx === q.correctIndex) {
            score += 1;
            card.classList.add('q-correct');
          } else {
            card.classList.add('q-wrong');
            document.getElementById(`${prefix}-opt-${qIdx}-${chosenIdx}`).classList.add('opt-wrong');
          }
        } else {
          card.classList.add('q-wrong');
        }

        exp.classList.remove('hidden');
      });

      const total = questions.length;
      const pct = Math.round((score / total) * 100);
      const banner = document.getElementById(bannerId);
      banner.classList.remove('hidden', 'vl-alert-success', 'vl-alert-warning', 'vl-alert-error');

      if (isPosttest) {
        const passed = pct >= 60;
        banner.classList.add(passed ? 'vl-alert-success' : 'vl-alert-error');
        banner.innerHTML = `Posttest Score: <strong>${score} / ${total} (${pct}%)</strong> &mdash; Status: <strong>${passed ? 'PASS' : 'FAIL (Minimum 60% required)'}</strong>. (${answered}/${total} answered)`;
      } else {
        banner.classList.add(pct >= 60 ? 'vl-alert-success' : 'vl-alert-warning');
        banner.innerHTML = `Pretest Score: <strong>${score} / ${total} (${pct}%)</strong>. Review the explanations below before running the simulator. (${answered}/${total} answered)`;
      }

      banner.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }

    function resetQuiz(formId, bannerId, questions, prefix) {
      document.getElementById(formId).reset();
      const banner = document.getElementById(bannerId);
      banner.classList.add('hidden');
      questions.forEach((q, qIdx) => {
        document.getElementById(`${prefix}-card-${qIdx}`).classList.remove('q-correct', 'q-wrong');
        document.getElementById(`${prefix}-exp-${qIdx}`).classList.add('hidden');
        q.options.forEach((_, optIdx) => {
          document.getElementById(`${prefix}-opt-${qIdx}-${optIdx}`).classList.remove('opt-correct', 'opt-wrong');
        });
      });
    }

    renderQuiz('pretestForm', PRETEST_QUESTIONS, 'pre');
    renderQuiz('posttestForm', POSTTEST_QUESTIONS, 'post');

    document.getElementById('submitPretestBtn').addEventListener('click', () => {
      gradeQuiz('pretestForm', 'pretestScoreBanner', PRETEST_QUESTIONS, 'pre', false);
    });
    document.getElementById('resetPretestBtn').addEventListener('click', () => {
      resetQuiz('pretestForm', 'pretestScoreBanner', PRETEST_QUESTIONS, 'pre');
    });

    document.getElementById('submitPosttestBtn').addEventListener('click', () => {
      gradeQuiz('posttestForm', 'posttestScoreBanner', POSTTEST_QUESTIONS, 'post', true);
    });
    document.getElementById('resetPosttestBtn').addEventListener('click', () => {
      resetQuiz('posttestForm', 'posttestScoreBanner', POSTTEST_QUESTIONS, 'post');
    });

    // ==================== 3. Feedback Form ====================
    const starBtns = Array.from(document.querySelectorAll('#starRatingGroup .star-btn'));
    const starLabelText = document.getElementById('starLabelText');
    const feedbackForm = document.getElementById('feedbackForm');
    const fbErrorMsg = document.getElementById('fbErrorMsg');
    const fbSuccessCard = document.getElementById('fbSuccessCard');
    const fbThankYouText = document.getElementById('fbThankYouText');

    function setStarRating(val) {
      state.feedbackRating = val;
      starBtns.forEach((b) => {
        const v = parseInt(b.dataset.value, 10);
        b.classList.toggle('active', v <= val);
      });
      starLabelText.textContent = `${val} / 5`;
    }

    starBtns.forEach((btn) => {
      btn.addEventListener('click', () => setStarRating(parseInt(btn.dataset.value, 10)));
    });

    feedbackForm.addEventListener('submit', (e) => {
      e.preventDefault();
      fbErrorMsg.classList.add('hidden');

      const name = document.getElementById('fbName').value.trim();
      const email = document.getElementById('fbEmail').value.trim();
      const usefulPart = document.getElementById('fbUsefulPart').value;
      const comments = document.getElementById('fbComments').value.trim();

      if (!name || !email || !usefulPart || !comments) {
        fbErrorMsg.textContent = 'Please complete all required feedback fields.';
        fbErrorMsg.classList.remove('hidden');
        return;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        fbErrorMsg.textContent = 'Please enter a valid email address.';
        fbErrorMsg.classList.remove('hidden');
        return;
      }

      fbThankYouText.innerHTML = `Thank you, <strong>${escapeHtml(name)}</strong>! Your <strong>${state.feedbackRating}/5</strong> star rating and feedback highlighting <em>${escapeHtml(usefulPart)}</em> have been recorded.`;
      feedbackForm.classList.add('hidden');
      fbSuccessCard.classList.remove('hidden');
    });

    document.getElementById('fbNewBtn').addEventListener('click', () => {
      feedbackForm.reset();
      setStarRating(5);
      fbSuccessCard.classList.add('hidden');
      feedbackForm.classList.remove('hidden');
    });

    function escapeHtml(str) {
      return str.replace(/[&<>"']/g, (m) => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
      }[m]));
    }

    // ==================== 4. Simulation Inputs & EV Table Sync ====================
    function syncSliderAndInput(rangeEl, numEl, min, max) {
      rangeEl.addEventListener('input', () => {
        numEl.value = rangeEl.value;
      });
      numEl.addEventListener('change', () => {
        let v = parseInt(numEl.value, 10);
        if (Number.isNaN(v)) v = min;
        v = Math.max(min, Math.min(max, v));
        numEl.value = String(v);
        rangeEl.value = String(v);
      });
    }

    syncSliderAndInput(numEvsRange, numEvsInput, 5, 100);
    syncSliderAndInput(numPortsRange, numPortsInput, 1, 20);

    function handleNumEvsChange() {
      const mode = document.querySelector('input[name="evEntryMode"]:checked')?.value;
      if (mode === 'random' && state.evs.length !== parseInt(numEvsInput.value, 10)) {
        generateFleetFromUI();
      }
    }
    numEvsRange.addEventListener('change', handleNumEvsChange);
    numEvsInput.addEventListener('change', handleNumEvsChange);

    function renderBaseLoadHourlyEditor() {
      baseLoadHourlyGrid.innerHTML = '';
      state.baseLoadHourly.forEach((val, hr) => {
        const cell = document.createElement('div');
        cell.className = 'sim-hour-cell';
        const lbl = document.createElement('label');
        lbl.textContent = `${String(hr).padStart(2, '0')}:00`;
        const inp = document.createElement('input');
        inp.type = 'number';
        inp.min = '0';
        inp.step = '1';
        inp.value = String(val);
        inp.addEventListener('change', () => {
          const parsed = Math.max(0, parseFloat(inp.value) || 0);
          inp.value = String(parsed);
          state.baseLoadHourly[hr] = parsed;
          if (baseProfileSelect.value !== 'custom') {
            baseProfileSelect.value = 'custom';
            profileDescText.textContent = BASE_LOAD_PROFILES.custom.description;
          }
        });
        cell.appendChild(lbl);
        cell.appendChild(inp);
        baseLoadHourlyGrid.appendChild(cell);
      });
    }

    function applyBaseProfile(profileKey) {
      const prof = BASE_LOAD_PROFILES[profileKey] || BASE_LOAD_PROFILES.residential;
      state.baseLoadHourly = [...prof.hourly];
      profileDescText.textContent = prof.description;
      renderBaseLoadHourlyEditor();
    }

    baseProfileSelect.addEventListener('change', () => {
      applyBaseProfile(baseProfileSelect.value);
      if (baseProfileSelect.value === 'custom') {
        baseLoadEditorWrap.classList.remove('hidden');
      }
    });

    toggleBaseLoadEditorBtn.addEventListener('click', () => {
      baseLoadEditorWrap.classList.toggle('hidden');
    });

    tariffModeSelect.addEventListener('change', () => {
      const isTou = tariffModeSelect.value === 'tou';
      touTariffBox.classList.toggle('hidden', !isTou);
      flatTariffBox.classList.toggle('hidden', isTou);
    });

    evEntryRadios.forEach((radio) => {
      radio.addEventListener('change', () => {
        if (radio.value === 'manual' && radio.checked) {
          fleetTableContainer.classList.remove('hidden');
        }
      });
    });

    toggleFleetTableBtn.addEventListener('click', () => {
      fleetTableContainer.classList.toggle('hidden');
    });

    function renderFleetTable() {
      fleetCountBadge.textContent = String(state.evs.length);
      evFleetTableBody.innerHTML = '';

      state.evs.forEach((ev, idx) => {
        const tr = document.createElement('tr');

        const tdId = document.createElement('td');
        tdId.innerHTML = `<strong>${ev.id}</strong>${ev.overnight ? '<span class="overnight-pill">Overnight</span>' : ''}`;

        const tdCap = document.createElement('td');
        const capInp = document.createElement('input');
        capInp.type = 'number';
        capInp.min = '10';
        capInp.max = '150';
        capInp.value = String(ev.batteryCapacity);
        capInp.addEventListener('change', () => {
          ev.batteryCapacity = Math.max(10, Math.min(150, parseFloat(capInp.value) || 40));
          capInp.value = String(ev.batteryCapacity);
        });
        tdCap.appendChild(capInp);

        const tdInit = document.createElement('td');
        const initInp = document.createElement('input');
        initInp.type = 'number';
        initInp.min = '0';
        initInp.max = '100';
        initInp.value = String(ev.initialSoc);
        initInp.addEventListener('change', () => {
          ev.initialSoc = Math.max(0, Math.min(100, parseFloat(initInp.value) || 0));
          initInp.value = String(ev.initialSoc);
        });
        tdInit.appendChild(initInp);

        const tdTarget = document.createElement('td');
        const targetInp = document.createElement('input');
        targetInp.type = 'number';
        targetInp.min = '0';
        targetInp.max = '100';
        targetInp.value = String(ev.targetSoc);
        targetInp.addEventListener('change', () => {
          ev.targetSoc = Math.max(0, Math.min(100, parseFloat(targetInp.value) || 80));
          targetInp.value = String(ev.targetSoc);
        });
        tdTarget.appendChild(targetInp);

        const tdArr = document.createElement('td');
        const arrInp = document.createElement('input');
        arrInp.type = 'time';
        arrInp.step = '900';
        arrInp.value = slotToTimeStr(ev.arrivalSlot === 96 ? 95 : ev.arrivalSlot);
        arrInp.addEventListener('change', () => {
          ev.arrivalSlot = Math.min(95, timeStrToSlot(arrInp.value));
          ev.overnight = ev.departureSlot < ev.arrivalSlot;
          tdId.innerHTML = `<strong>${ev.id}</strong>${ev.overnight ? '<span class="overnight-pill">Overnight</span>' : ''}`;
        });
        tdArr.appendChild(arrInp);

        const tdDep = document.createElement('td');
        const depInp = document.createElement('input');
        depInp.type = 'time';
        depInp.step = '900';
        depInp.value = ev.departureSlot === 96 ? '23:45' : slotToTimeStr(ev.departureSlot);
        depInp.addEventListener('change', () => {
          let s = timeStrToSlot(depInp.value);
          if (s === 0 && depInp.value === '23:59') s = 96;
          ev.departureSlot = s;
          ev.overnight = ev.departureSlot < ev.arrivalSlot;
          tdId.innerHTML = `<strong>${ev.id}</strong>${ev.overnight ? '<span class="overnight-pill">Overnight</span>' : ''}`;
        });
        tdDep.appendChild(depInp);

        const tdAct = document.createElement('td');
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'vl-btn vl-btn-xs vl-btn-danger';
        delBtn.textContent = 'Remove';
        delBtn.disabled = state.evs.length <= 1;
        delBtn.addEventListener('click', () => {
          if (state.evs.length <= 1) return;
          state.evs.splice(idx, 1);
          renumberEvs();
          renderFleetTable();
          syncSocSelectorFromFleet();
        });
        tdAct.appendChild(delBtn);

        tr.append(tdId, tdCap, tdInit, tdTarget, tdArr, tdDep, tdAct);
        evFleetTableBody.appendChild(tr);
      });
    }

    function renumberEvs() {
      state.evs.forEach((ev, idx) => {
        ev.id = 'EV-' + String(idx + 1).padStart(2, '0');
      });
      numEvsInput.value = String(Math.max(5, Math.min(100, state.evs.length)));
      numEvsRange.value = numEvsInput.value;
    }

    addManualEvBtn.addEventListener('click', () => {
      if (state.evs.length >= 100) {
        showSimError(['Maximum limit of 100 EVs reached.']);
        return;
      }
      clearSimError();
      state.evs.push({
        id: 'EV-' + String(state.evs.length + 1).padStart(2, '0'),
        batteryCapacity: 45,
        initialSoc: 25,
        targetSoc: 85,
        arrivalSlot: 72, // 18:00
        departureSlot: 28, // 07:00
        overnight: true
      });
      renumberEvs();
      renderFleetTable();
      syncSocSelectorFromFleet();
    });

    function generateFleetFromUI() {
      const evs = generateRandomEVs({
        numEVs: parseInt(numEvsInput.value, 10) || 20,
        minCap: parseFloat(minCapInput.value) || 30,
        maxCap: parseFloat(maxCapInput.value) || 65,
        minInitSoc: parseFloat(minSocInput.value) || 15,
        maxInitSoc: parseFloat(maxSocInput.value) || 40,
        targetSoc: parseFloat(targetSocInput.value) || 85,
        profileType: baseProfileSelect.value
      });
      state.evs = evs;
      state.ganttPage = 0;
      renderFleetTable();
      syncSocSelectorFromFleet();
    }

    function syncSocSelectorFromFleet() {
      const validIds = new Set(state.evs.map((e) => e.id));
      state.selectedSocEvIds = state.selectedSocEvIds.filter((id) => validIds.has(id));
      if (state.selectedSocEvIds.length === 0 && state.evs.length > 0) {
        // Pick up to 4 evenly spaced EVs across the fleet
        const step = Math.max(1, Math.floor(state.evs.length / 4));
        for (let i = 0; i < state.evs.length && state.selectedSocEvIds.length < 4; i += step) {
          state.selectedSocEvIds.push(state.evs[i].id);
        }
      }
      renderSocCheckboxes();
    }

    function renderSocCheckboxes() {
      socEvCheckboxes.innerHTML = '';
      state.evs.forEach((ev) => {
        const lbl = document.createElement('label');
        lbl.className = 'soc-checkbox-pill';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = state.selectedSocEvIds.includes(ev.id);
        cb.addEventListener('change', () => {
          if (cb.checked) {
            if (state.selectedSocEvIds.length >= 6) {
              cb.checked = false;
              return;
            }
            state.selectedSocEvIds.push(ev.id);
          } else {
            state.selectedSocEvIds = state.selectedSocEvIds.filter((id) => id !== ev.id);
          }
          if (state.lastSelectedResult) {
            renderSocChart(state.lastSelectedResult);
          }
        });
        const txt = document.createElement('span');
        txt.textContent = ev.id;
        lbl.appendChild(cb);
        lbl.appendChild(txt);
        socEvCheckboxes.appendChild(lbl);
      });
    }

    // ==================== 5. Simulation Execution Engine ====================
    function showSimError(errors) {
      simErrorBox.innerHTML = `<strong>Input Validation Error:</strong><ul style="margin:6px 0 0 18px;">${errors.map((e) => `<li>${escapeHtml(e)}</li>`).join('')}</ul>`;
      simErrorBox.classList.remove('hidden');
    }

    function clearSimError() {
      simErrorBox.classList.add('hidden');
      simErrorBox.innerHTML = '';
    }

    function collectParamsFromUI() {
      return {
        evs: state.evs.map((e) => ({ ...e })),
        numPorts: parseInt(numPortsInput.value, 10),
        chargerPowerKw: parseFloat(chargerPowerSelect.value),
        transformerLimitKw: parseFloat(transformerLimitInput.value),
        efficiency: (parseFloat(efficiencyInput.value) || 90) / 100,
        baseLoadHourly: [...state.baseLoadHourly],
        tariff: {
          mode: tariffModeSelect.value,
          flatPrice: parseFloat(flatPriceInput.value) || 7.0,
          offPeakPrice: parseFloat(offPeakPriceInput.value) || 4.5,
          normalPrice: parseFloat(normalPriceInput.value) || 7.5,
          peakPrice: parseFloat(peakPriceInput.value) || 12.0
        }
      };
    }

    function executeSimulation(scrollToComparison = false) {
      clearSimError();
      const params = collectParamsFromUI();
      const check = validateInputs(params);
      if (!check.valid) {
        showSimError(check.errors);
        return;
      }

      const resUnc = uncontrolled(params);
      const baselinePeak = resUnc.metrics.peakLoadKw;
      const resFcfs = fcfs(params, baselinePeak);
      const resTou = tou(params, baselinePeak);
      const resOpt = optimized(params, baselinePeak);

      const allResults = {
        uncontrolled: resUnc,
        fcfs: resFcfs,
        tou: resTou,
        optimized: resOpt
      };

      const selectedAlgo = algorithmSelect.value;
      const selectedResult = allResults[selectedAlgo] || resOpt;

      state.lastParams = params;
      state.lastAllResults = allResults;
      state.lastSelectedResult = selectedResult;

      updateKpiCards(selectedResult, resUnc, params);
      updateInferenceBox(selectedResult, allResults, params);
      renderLoadCurveChart(selectedResult, resUnc, params);
      renderGanttChart(selectedResult);
      renderSocChart(selectedResult);
      renderComparisonChartAndTable(allResults, selectedAlgo);

      if (scrollToComparison) {
        document.getElementById('comparisonChart').scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }

    // ==================== 6. KPI Cards & Automated Inference ====================
    function updateKpiCards(res, unc, params) {
      const m = res.metrics;
      const um = unc.metrics;

      document.getElementById('kpiPeakLoad').textContent = `${m.peakLoadKw.toFixed(1)} kW`;
      document.getElementById('kpiPeakLoadSub').textContent = `Base Peak: ${m.basePeakKw.toFixed(1)} kW | Unc: ${um.peakLoadKw.toFixed(1)} kW`;

      document.getElementById('kpiPeakReduction').textContent = `${m.peakReductionPct.toFixed(1)}%`;
      document.getElementById('kpiLoadFactor').textContent = m.loadFactor.toFixed(3);
      document.getElementById('kpiLoadFactorSub').textContent = `Uncontrolled LF: ${um.loadFactor.toFixed(3)}`;

      document.getElementById('kpiEnergy').textContent = `${m.totalGridEnergyKwh.toFixed(1)} kWh`;
      document.getElementById('kpiEnergySub').textContent = `Battery Stored: ${m.totalBatteryEnergyKwh.toFixed(1)} kWh`;

      const costSaved = um.totalCostRs - m.totalCostRs;
      document.getElementById('kpiCost').textContent = `₹ ${m.totalCostRs.toFixed(0)}`;
      document.getElementById('kpiCostSub').textContent = costSaved > 0.5
        ? `Saves ₹ ${costSaved.toFixed(0)} vs Uncontrolled`
        : `Baseline / Flat comparison`;

      document.getElementById('kpiWait').textContent = `${m.avgWaitingMin.toFixed(0)} min`;
      document.getElementById('kpiFullyCharged').textContent = `${m.fullyChargedPct.toFixed(1)}%`;
      document.getElementById('kpiFullyChargedSub').textContent = `${m.fullyChargedCount} / ${m.totalEvs} EVs met target SOC`;

      const txCard = document.getElementById('kpiTxCard');
      const txStatus = document.getElementById('kpiTxStatus');
      const txSub = document.getElementById('kpiTxSub');
      const warnBanner = document.getElementById('txWarningBanner');

      txCard.classList.remove('kpi-alert-danger', 'kpi-alert-safe');
      warnBanner.classList.remove('vl-alert-success', 'vl-alert-warning', 'vl-alert-error');

      const utilPct = ((m.peakLoadKw / params.transformerLimitKw) * 100).toFixed(1);
      if (m.overloadSlots > 0) {
        txCard.classList.add('kpi-alert-danger');
        txStatus.textContent = 'OVERLOAD';
        txSub.textContent = `+${m.maxOverloadKw.toFixed(1)} kW over (${m.overloadHours} hrs)`;
        warnBanner.classList.add('vl-alert-error');
        warnBanner.innerHTML = `<strong>Transformer Overload Warning (${res.algorithmName}):</strong> Total demand peaked at <strong>${m.peakLoadKw.toFixed(1)} kW</strong> (${utilPct}% of ${params.transformerLimitKw} kW rating), exceeding capacity by <strong>${m.maxOverloadKw.toFixed(1)} kW</strong> for <strong>${m.overloadHours} hours</strong>.`;
      } else {
        txCard.classList.add('kpi-alert-safe');
        txStatus.textContent = 'SAFE';
        txSub.textContent = `Max ${utilPct}% of ${params.transformerLimitKw} kW`;
        if (um.overloadSlots > 0) {
          warnBanner.classList.add('vl-alert-success');
          warnBanner.innerHTML = `<strong>Transformer Protected (${res.algorithmName}):</strong> Peak load kept within ${params.transformerLimitKw} kW rating (${utilPct}% utilization), eliminating the ${um.overloadHours}-hour overload seen under Uncontrolled charging.`;
        } else {
          warnBanner.classList.add('vl-alert-success');
          warnBanner.innerHTML = `<strong>Grid Status Normal (${res.algorithmName}):</strong> Peak utilization is ${utilPct}% of the ${params.transformerLimitKw} kW transformer capacity with zero thermal overload.`;
        }
      }
    }

    function updateInferenceBox(selected, allResults, params) {
      const list = Object.values(allResults);
      const bestPeak = [...list].sort((a, b) => a.metrics.peakLoadKw - b.metrics.peakLoadKw)[0];
      const bestCost = [...list].sort((a, b) => a.metrics.totalCostRs - b.metrics.totalCostRs)[0];
      const unc = allResults.uncontrolled;
      const opt = allResults.optimized;

      const lines = [];
      if (mIsBaseOverloaded(params)) {
        lines.push(`<strong>Note:</strong> The Base Grid Load peak (${opt.metrics.basePeakKw.toFixed(1)} kW) already meets or exceeds the ${params.transformerLimitKw} kW transformer limit, leaving zero headroom during peak hours.`);
      }

      lines.push(
        `<strong>Best Overall Grid Stability:</strong> <em>${bestPeak.algorithmName}</em> achieved the lowest peak demand at <strong>${bestPeak.metrics.peakLoadKw.toFixed(1)} kW</strong> (<strong>${bestPeak.metrics.peakReductionPct.toFixed(1)}%</strong> peak reduction vs. Uncontrolled) and highest Load Factor of <strong>${bestPeak.metrics.loadFactor.toFixed(3)}</strong>.`
      );

      if (params.tariff.mode === 'tou') {
        const savingsVsUnc = unc.metrics.totalCostRs - bestCost.metrics.totalCostRs;
        const pctSave = unc.metrics.totalCostRs > 0 ? (savingsVsUnc / unc.metrics.totalCostRs) * 100 : 0;
        lines.push(
          `<strong>Lowest Charging Cost:</strong> <em>${bestCost.algorithmName}</em> minimized total cost to <strong>₹ ${bestCost.metrics.totalCostRs.toFixed(0)}</strong>, saving <strong>₹ ${savingsVsUnc.toFixed(0)} (${pctSave.toFixed(1)}%)</strong> compared to Uncontrolled charging (₹ ${unc.metrics.totalCostRs.toFixed(0)}).`
        );
      } else {
        lines.push(`Under a Flat tariff, electricity cost remains proportional to total kWh delivered, so <strong>Optimized</strong> focuses purely on valley-filling to minimize peak load and distribution losses.`);
      }

      if (selected.metrics.unmetEnergyKwh > 0.5) {
        lines.push(
          `<strong>Capacity / Dwell Constraint Alert:</strong> Under <em>${selected.algorithmName}</em>, ${selected.metrics.totalEvs - selected.metrics.fullyChargedCount} EV(s) did not reach target SOC (${selected.metrics.unmetEnergyKwh.toFixed(1)} kWh unmet) due to short stay windows, port count (${params.numPorts}), or transformer headroom (${params.transformerLimitKw} kW).`
        );
      }

      document.getElementById('inferenceText').innerHTML = lines.join(' ');
    }

    function mIsBaseOverloaded(params) {
      return Math.max(...params.baseLoadHourly) >= params.transformerLimitKw;
    }

    // ==================== 7. Chart.js Visualizations ====================
    function destroyChartIfExists(key) {
      if (state.charts[key]) {
        state.charts[key].destroy();
        state.charts[key] = null;
      }
    }

    function hasChartJs() {
      return typeof global.Chart !== 'undefined';
    }

    const TIME_LABELS_96 = Array.from({ length: SLOTS_PER_DAY }, (_, t) => slotToTimeStr(t));
    const TIME_LABELS_97 = Array.from({ length: SLOTS_PER_DAY + 1 }, (_, t) => slotToTimeStr(t));

    function renderLoadCurveChart(selected, unc, params) {
      if (!hasChartJs()) return;
      destroyChartIfExists('loadCurve');

      const ctx = document.getElementById('loadCurveChart').getContext('2d');
      const txLine = new Array(SLOTS_PER_DAY).fill(params.transformerLimitKw);

      const datasets = [
        {
          label: 'Base Grid Load (kW)',
          data: selected.baseLoad,
          borderColor: '#64748b',
          backgroundColor: 'rgba(100, 116, 139, 0.12)',
          borderWidth: 2,
          borderDash: [4, 4],
          fill: true,
          pointRadius: 0,
          tension: 0.2
        },
        {
          label: 'Uncontrolled (Before Scheduling)',
          data: unc.totalLoad,
          borderColor: '#f26a00',
          backgroundColor: 'rgba(242, 106, 0, 0.08)',
          borderWidth: 2.5,
          fill: false,
          pointRadius: 0,
          tension: 0.15
        }
      ];

      if (selected.algorithmId !== 'uncontrolled') {
        datasets.push({
          label: `${selected.algorithmName} (After Scheduling)`,
          data: selected.totalLoad,
          borderColor: '#3a8fc1',
          backgroundColor: 'rgba(58, 143, 193, 0.14)',
          borderWidth: 3,
          fill: true,
          pointRadius: 0,
          tension: 0.15
        });
      }

      datasets.push({
        label: `Transformer Limit (${params.transformerLimitKw} kW)`,
        data: txLine,
        borderColor: '#c0392b',
        borderWidth: 2,
        borderDash: [8, 5],
        fill: false,
        pointRadius: 0
      });

      state.charts.loadCurve = new global.Chart(ctx, {
        type: 'line',
        data: {
          labels: TIME_LABELS_96,
          datasets
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          plugins: {
            legend: { position: 'top' },
            tooltip: {
              callbacks: {
                label: (item) => `${item.dataset.label}: ${Number(item.parsed.y).toFixed(1)} kW`
              }
            }
          },
          scales: {
            x: {
              ticks: {
                maxTicksLimit: 13,
                callback: (val, idx) => (idx % 8 === 0 ? TIME_LABELS_96[idx] : '')
              },
              title: { display: true, text: 'Time of Day (24-Hour Cycle)' }
            },
            y: {
              beginAtZero: true,
              title: { display: true, text: 'Power Demand (kW)' }
            }
          }
        }
      });
    }

    function renderGanttChart(res) {
      if (!hasChartJs()) return;
      destroyChartIfExists('gantt');

      const totalEvs = state.evs.length;
      const totalPages = Math.max(1, Math.ceil(totalEvs / state.ganttPageSize));
      state.ganttPage = Math.max(0, Math.min(totalPages - 1, state.ganttPage));

      const startIdx = state.ganttPage * state.ganttPageSize;
      const endIdx = Math.min(totalEvs, startIdx + state.ganttPageSize);
      ganttPageLabel.textContent = `EVs ${startIdx + 1}–${endIdx} of ${totalEvs}`;
      ganttPrevBtn.disabled = state.ganttPage === 0;
      ganttNextBtn.disabled = state.ganttPage >= totalPages - 1;

      const yLabels = [];
      const bars = [];

      for (let i = startIdx; i < endIdx; i++) {
        const ev = state.evs[i];
        yLabels.push(ev.id);
        const row = res.evPowerMatrix[i];

        // Extract contiguous active charging segments on [0..95]
        let segStart = -1;
        let segEnergy = 0;
        for (let t = 0; t <= SLOTS_PER_DAY; t++) {
          const p = t < SLOTS_PER_DAY ? row[t] : 0;
          const active = p > MIN_SLOT_POWER_KW;
          if (active && segStart === -1) {
            segStart = t;
            segEnergy = p * DT;
          } else if (active && segStart !== -1) {
            segEnergy += p * DT;
          } else if (!active && segStart !== -1) {
            const durHrs = (t - segStart) * DT;
            bars.push({
              x: [segStart * DT, t * DT],
              y: ev.id,
              avgPowerKw: segEnergy / durHrs,
              energyKwh: segEnergy,
              timeRange: `${slotToTimeStr(segStart)} – ${slotToTimeStr(t)}`
            });
            segStart = -1;
            segEnergy = 0;
          }
        }
      }

      const ctx = document.getElementById('ganttChart').getContext('2d');
      state.charts.gantt = new global.Chart(ctx, {
        type: 'bar',
        data: {
          labels: yLabels,
          datasets: [{
            label: 'Active Charging Window',
            data: bars,
            backgroundColor: 'rgba(58, 143, 193, 0.82)',
            borderColor: '#286e99',
            borderWidth: 1,
            borderRadius: 4,
            barPercentage: 0.65
          }]
        },
        options: {
          indexAxis: 'y',
          responsive: true,
          maintainAspectRatio: false,
          parsing: { xAxisKey: 'x', yAxisKey: 'y' },
          plugins: {
            legend: { display: false },
            tooltip: {
              callbacks: {
                label: (ctxItem) => {
                  const raw = ctxItem.raw;
                  return `${raw.y}: ${raw.timeRange} | Avg ${raw.avgPowerKw.toFixed(1)} kW (${raw.energyKwh.toFixed(1)} kWh)`;
                }
              }
            }
          },
          scales: {
            x: {
              min: 0,
              max: 24,
              ticks: {
                stepSize: 2,
                callback: (v) => `${String(v).padStart(2, '0')}:00`
              },
              title: { display: true, text: 'Time of Day (Hours)' }
            },
            y: {
              type: 'category',
              labels: yLabels,
              title: { display: true, text: 'Electric Vehicle' }
            }
          }
        }
      });
    }

    ganttPrevBtn.addEventListener('click', () => {
      if (state.ganttPage > 0) {
        state.ganttPage -= 1;
        if (state.lastSelectedResult) renderGanttChart(state.lastSelectedResult);
      }
    });
    ganttNextBtn.addEventListener('click', () => {
      state.ganttPage += 1;
      if (state.lastSelectedResult) renderGanttChart(state.lastSelectedResult);
    });

    function renderSocChart(res) {
      if (!hasChartJs()) return;
      destroyChartIfExists('soc');

      const palette = ['#3a8fc1', '#f26a00', '#1f8b4c', '#8e44ad', '#c0392b', '#00897b'];
      const datasets = [];

      state.selectedSocEvIds.forEach((evId, idx) => {
        const evIdx = state.evs.findIndex((e) => e.id === evId);
        if (evIdx === -1) return;
        const summary = res.evSummaries[evIdx];
        datasets.push({
          label: `${evId} (${summary.initialSoc}% → ${summary.finalSoc}%)`,
          data: summary.trajectory,
          borderColor: palette[idx % palette.length],
          backgroundColor: palette[idx % palette.length],
          borderWidth: 2.5,
          pointRadius: 0,
          spanGaps: false,
          tension: 0.1
        });
      });

      const ctx = document.getElementById('socChart').getContext('2d');
      state.charts.soc = new global.Chart(ctx, {
        type: 'line',
        data: {
          labels: TIME_LABELS_97,
          datasets
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          plugins: {
            legend: { position: 'top' },
            tooltip: {
              callbacks: {
                label: (item) => item.parsed.y === null ? null : `${item.dataset.label.split(' ')[0]}: ${item.parsed.y.toFixed(1)}%`
              }
            }
          },
          scales: {
            x: {
              ticks: {
                maxTicksLimit: 13,
                callback: (val, idx) => (idx % 8 === 0 ? TIME_LABELS_97[idx] : '')
              },
              title: { display: true, text: 'Time of Day' }
            },
            y: {
              min: 0,
              max: 100,
              title: { display: true, text: 'State of Charge (SOC %)' }
            }
          }
        }
      });
    }

    function renderComparisonChartAndTable(allResults, selectedAlgo) {
      const order = ['uncontrolled', 'fcfs', 'tou', 'optimized'];
      const labels = order.map((id) => allResults[id].algorithmName.split(' (')[0]);
      const peaks = order.map((id) => allResults[id].metrics.peakLoadKw);
      const costs = order.map((id) => allResults[id].metrics.totalCostRs);
      const waits = order.map((id) => allResults[id].metrics.avgWaitingMin);

      // Render Summary Table
      const tbody = document.getElementById('comparisonTableBody');
      tbody.innerHTML = '';
      order.forEach((id) => {
        const r = allResults[id];
        const m = r.metrics;
        const tr = document.createElement('tr');
        if (id === selectedAlgo) tr.classList.add('row-highlight');
        tr.innerHTML = `
          <td>${escapeHtml(r.algorithmName)}</td>
          <td>${m.peakLoadKw.toFixed(1)}</td>
          <td>${m.peakReductionPct.toFixed(1)}%</td>
          <td>${m.loadFactor.toFixed(3)}</td>
          <td>${m.totalGridEnergyKwh.toFixed(1)}</td>
          <td>₹ ${m.totalCostRs.toFixed(0)}</td>
          <td>${m.avgWaitingMin.toFixed(1)}</td>
          <td>${m.fullyChargedPct.toFixed(1)}%</td>
          <td>${m.overloadHours > 0 ? `<span style="color:#c0392b;font-weight:700;">${m.overloadHours} h</span>` : '<span style="color:#1f8b4c;font-weight:700;">0 h</span>'}</td>
        `;
        tbody.appendChild(tr);
      });

      if (!hasChartJs()) return;
      destroyChartIfExists('comparison');

      const ctx = document.getElementById('comparisonChart').getContext('2d');
      state.charts.comparison = new global.Chart(ctx, {
        type: 'bar',
        data: {
          labels,
          datasets: [
            {
              label: 'Peak Load (kW)',
              data: peaks,
              backgroundColor: 'rgba(58, 143, 193, 0.85)',
              yAxisID: 'yPeak'
            },
            {
              label: 'Total Cost (₹)',
              data: costs,
              backgroundColor: 'rgba(242, 106, 0, 0.85)',
              yAxisID: 'yCost'
            },
            {
              label: 'Avg Wait Time (min)',
              data: waits,
              backgroundColor: 'rgba(44, 62, 80, 0.78)',
              yAxisID: 'yWait'
            }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          plugins: {
            legend: { position: 'top' }
          },
          scales: {
            yPeak: {
              type: 'linear',
              position: 'left',
              beginAtZero: true,
              title: { display: true, text: 'Peak Load (kW)', color: '#286e99' }
            },
            yCost: {
              type: 'linear',
              position: 'right',
              beginAtZero: true,
              grid: { drawOnChartArea: false },
              title: { display: true, text: 'Total Cost (₹)', color: '#d15a00' }
            },
            yWait: {
              type: 'linear',
              position: 'right',
              beginAtZero: true,
              grid: { drawOnChartArea: false },
              title: { display: true, text: 'Wait (min)', color: '#2c3e50' }
            }
          }
        }
      });
    }

    // ==================== 8. CSV Export ====================
    function downloadResultsCsv() {
      if (!state.lastAllResults || !state.lastParams || !state.lastSelectedResult) {
        return;
      }
      const params = state.lastParams;
      const all = state.lastAllResults;
      const sel = state.lastSelectedResult;

      const rows = [];
      rows.push(['EV Charging Station Scheduling & Grid Loading Optimization - Export']);
      rows.push(['Selected Algorithm', sel.algorithmName]);
      rows.push(['Number of EVs', params.evs.length]);
      rows.push(['Number of Chargers/Ports', params.numPorts]);
      rows.push(['Charger Power Rating (kW)', params.chargerPowerKw]);
      rows.push(['Transformer Capacity Limit (kW)', params.transformerLimitKw]);
      rows.push(['Charging Efficiency (%)', (params.efficiency * 100).toFixed(0)]);
      rows.push(['Tariff Mode', params.tariff.mode.toUpperCase()]);
      rows.push([]);

      rows.push(['ALGORITHM COMPARISON SUMMARY']);
      rows.push(['Algorithm', 'Peak Load (kW)', 'Peak Reduction (%)', 'Load Factor', 'Grid Energy (kWh)', 'Total Cost (Rs)', 'Avg Wait (min)', 'Fully Charged (%)', 'Overload Hours']);
      ['uncontrolled', 'fcfs', 'tou', 'optimized'].forEach((id) => {
        const r = all[id];
        const m = r.metrics;
        rows.push([r.algorithmName, m.peakLoadKw, m.peakReductionPct, m.loadFactor, m.totalGridEnergyKwh, m.totalCostRs, m.avgWaitingMin, m.fullyChargedPct, m.overloadHours]);
      });
      rows.push([]);

      rows.push([`15-MIN GRID LOAD PROFILE (${sel.algorithmName})`]);
      rows.push(['Time', 'Base Load (kW)', 'Uncontrolled Total (kW)', 'Selected EV Load (kW)', 'Selected Total Load (kW)', 'Tariff (Rs/kWh)']);
      for (let t = 0; t < SLOTS_PER_DAY; t++) {
        rows.push([
          slotToTimeStr(t),
          sel.baseLoad[t].toFixed(2),
          all.uncontrolled.totalLoad[t].toFixed(2),
          sel.evLoad[t].toFixed(2),
          sel.totalLoad[t].toFixed(2),
          sel.priceSlots[t].toFixed(2)
        ]);
      }
      rows.push([]);

      rows.push([`PER-EV SCHEDULE SUMMARY (${sel.algorithmName})`]);
      rows.push(['EV ID', 'Battery (kWh)', 'Initial SOC (%)', 'Target SOC (%)', 'Final SOC (%)', 'Arrival', 'Departure', 'Grid Energy (kWh)', 'Cost (Rs)', 'Wait (min)', 'Fully Charged']);
      sel.evSummaries.forEach((s, i) => {
        const ev = params.evs[i];
        rows.push([
          s.id,
          ev.batteryCapacity,
          ev.initialSoc,
          ev.targetSoc,
          s.finalSoc,
          slotToTimeStr(ev.arrivalSlot),
          slotToTimeStr(ev.departureSlot),
          s.deliveredGridKwh,
          s.costRs,
          s.waitMinutes,
          s.fullyCharged ? 'Yes' : 'No'
        ]);
      });

      const csvContent = rows
        .map((r) => r.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(','))
        .join('\r\n');

      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `ev_charging_${sel.algorithmId}_results.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }

    // ==================== 9. Button Event Wiring & Initial Run ====================
    generateEvsBtn.addEventListener('click', () => {
      generateFleetFromUI();
      executeSimulation(false);
    });

    runSimBtn.addEventListener('click', () => {
      executeSimulation(false);
    });

    compareAllBtn.addEventListener('click', () => {
      executeSimulation(true);
    });

    downloadCsvBtn.addEventListener('click', downloadResultsCsv);

    function resetSimulationDefaults() {
      numEvsInput.value = '20';
      numEvsRange.value = '20';
      numPortsInput.value = '8';
      numPortsRange.value = '8';
      chargerPowerSelect.value = '7.2';
      efficiencyInput.value = '90';
      minCapInput.value = '30';
      maxCapInput.value = '65';
      minSocInput.value = '15';
      maxSocInput.value = '40';
      targetSocInput.value = '85';
      baseProfileSelect.value = 'residential';
      applyBaseProfile('residential');
      transformerLimitInput.value = '130';
      tariffModeSelect.value = 'tou';
      touTariffBox.classList.remove('hidden');
      flatTariffBox.classList.add('hidden');
      flatPriceInput.value = '7.0';
      offPeakPriceInput.value = '4.5';
      normalPriceInput.value = '7.5';
      peakPriceInput.value = '12.0';
      algorithmSelect.value = 'optimized';
      document.querySelector('input[name="evEntryMode"][value="random"]').checked = true;
      fleetTableContainer.classList.add('hidden');
      baseLoadEditorWrap.classList.add('hidden');
      state.selectedSocEvIds = [];

      generateFleetFromUI();
      executeSimulation(false);
    }

    resetSimBtn.addEventListener('click', resetSimulationDefaults);

    // Initialize default Simulation state on load
    resetSimulationDefaults();
  });
})(window);
