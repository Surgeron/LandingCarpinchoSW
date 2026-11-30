(() => {
  'use strict';

  const usdEl = document.getElementById('patio-game-usd');
  const bestEl = document.getElementById('patio-game-best');
  const timeEl = document.getElementById('patio-game-time');
  const carsEl = document.getElementById('patio-game-cars');
  const soundBtn = document.getElementById('patio-game-sound');

  const boardEl = document.getElementById('patio-board');
  const roadTruckEl = document.getElementById('patio-road-truck');
  const meterBarEl = document.getElementById('patio-meter-bar');
  const meterStatusEl = document.getElementById('patio-meter-status');
  const lotsGridEl = document.getElementById('patio-lots-grid');
  const feedbackEl = document.getElementById('patio-feedback');

  const overlayEl = document.getElementById('patio-overlay');
  const overlayTitleEl = document.getElementById('patio-overlay-title');
  const overlaySummaryEl = document.getElementById('patio-overlay-summary');
  const rulesEl = document.getElementById('patio-rules');
  const startBtn = document.getElementById('btn-patio-start');

  if (!lotsGridEl || !startBtn) {
    return;
  }

  const arcade = window.NexoArcade || null;
  const BEST_KEY = 'nz_arcade_patio_best';
  const DURATION = 45;
  const MAX_CARS = 50;

  const LOT_TEMPLATES = [
    { id: 'A-14', name: 'Lote A-14', drainage: 'Drenaje lento', isReserve: false },
    { id: 'C-08', name: 'Lote C-08', drainage: 'Drenaje lento', isReserve: false },
    { id: 'A-21', name: 'Lote A-21', drainage: 'Drenaje medio', isReserve: false },
    { id: 'D-11', name: 'Lote D-11', drainage: 'Drenaje medio', isReserve: false },
    { id: 'B-04', name: 'Lote B-04', drainage: 'Reserva · Bien drenado', isReserve: true },
    { id: 'B-09', name: 'Lote B-09', drainage: 'Reserva · Bien drenado', isReserve: true },
  ];

  let rafId = null;
  let lastTime = 0;

  const state = {
    running: false,
    usdSaved: 0,
    bestUsd: 0,
    timeLeft: DURATION,
    elapsed: 0,
    cars: 36,
    carsSent: 0,
    urgentSaved: 0,
    eventTimer: 1.6,
    lots: [],
  };

  const lotEls = [];

  function loadBest() {
    try {
      const val = Number(window.localStorage.getItem(BEST_KEY));
      return Number.isFinite(val) && val > 0 ? val : 0;
    } catch {
      return 0;
    }
  }

  function saveBest(val) {
    try {
      window.localStorage.setItem(BEST_KEY, String(val));
    } catch {
      // Ignora
    }
  }

  function playSfx(kind) {
    if (!arcade || !arcade.isSoundEnabled()) return;
    if (kind === 'send') {
      arcade.playTone(460, 680, 0.1, 'triangle', 0.07);
    } else if (kind === 'urgent') {
      arcade.playTone(580, 960, 0.14, 'sine', 0.08);
      arcade.playTone(840, 1220, 0.14, 'triangle', 0.07, 0.06);
    } else if (kind === 'reserve') {
      arcade.playTone(390, 620, 0.12, 'sine', 0.08);
    } else if (kind === 'blocked') {
      arcade.playTone(170, 95, 0.18, 'sawtooth', 0.08);
    }
  }

  function buildLotElements() {
    lotsGridEl.replaceChildren();
    lotEls.length = 0;

    LOT_TEMPLATES.forEach((tpl, index) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'nz-lot-tile';
      btn.setAttribute('data-lot-index', String(index));

      const head = document.createElement('div');
      head.className = 'nz-lot-head';

      const title = document.createElement('span');
      title.className = 'nz-lot-title';
      title.textContent = tpl.name;

      const badge = document.createElement('span');
      badge.className = 'nz-lot-badge';

      head.append(title, badge);

      const sub = document.createElement('div');
      sub.className = 'small opacity-75';
      sub.textContent = tpl.drainage;

      const status = document.createElement('div');
      status.className = 'nz-lot-status';

      const track = document.createElement('div');
      track.className = 'nz-lot-timer-track';
      const bar = document.createElement('div');
      bar.className = 'nz-lot-timer-bar';
      track.appendChild(bar);

      btn.append(head, sub, status, track);
      btn.addEventListener('click', () => handleLotClick(index));

      lotsGridEl.appendChild(btn);
      lotEls.push({ btn, badge, status, track, bar });
    });
  }

  function resetLots() {
    state.lots = LOT_TEMPLATES.map((tpl) => ({
      ...tpl,
      status: tpl.isReserve ? 'reserve' : 'ready',
      timer: 0,
      maxTimer: 1,
    }));
  }

  function dispatchRoadTruck() {
    if (!roadTruckEl) return;
    roadTruckEl.classList.remove('is-dispatching');
    void roadTruckEl.offsetWidth;
    roadTruckEl.classList.add('is-dispatching');
  }

  function renderLots() {
    let hasStorm = false;

    state.lots.forEach((lot, idx) => {
      const ui = lotEls[idx];
      if (!ui) return;

      ui.btn.className = 'nz-lot-tile';
      ui.btn.disabled = false;

      if (lot.status === 'ready') {
        ui.btn.classList.add('lot-ready');
        ui.badge.textContent = '+6 carros';
        ui.status.innerHTML = '<i class="bi bi-check-circle-fill me-1"></i>Listo para cosechar';
        ui.track.style.visibility = 'hidden';
      } else if (lot.status === 'urgent') {
        hasStorm = true;
        ui.btn.classList.add('lot-urgent');
        ui.badge.textContent = '+9 · +USD 450';
        ui.status.innerHTML = '<i class="bi bi-cloud-rain-heavy-fill me-1"></i>¡Lluvia! Adelantar ya';
        ui.track.style.visibility = 'visible';
        const pct = Math.max(0, Math.min(100, (lot.timer / lot.maxTimer) * 100));
        ui.bar.style.width = `${pct}%`;
      } else if (lot.status === 'flooded') {
        hasStorm = true;
        ui.btn.classList.add('lot-flooded');
        ui.badge.textContent = 'Bloqueado';
        ui.status.innerHTML = `<i class="bi bi-slash-circle-fill me-1"></i>Sin piso (${Math.ceil(lot.timer)} s)`;
        ui.track.style.visibility = 'visible';
        const pct = Math.max(0, Math.min(100, (lot.timer / lot.maxTimer) * 100));
        ui.bar.style.width = `${pct}%`;
      } else if (lot.status === 'reserve') {
        ui.btn.classList.add('lot-reserve');
        ui.badge.textContent = '+5 carros';
        ui.status.innerHTML = '<i class="bi bi-shield-check me-1"></i>Reserva habilitada';
        ui.track.style.visibility = 'hidden';
      } else {
        ui.btn.classList.add('lot-cooldown');
        ui.btn.disabled = true;
        ui.badge.textContent = 'Enviando';
        ui.status.innerHTML = '<i class="bi bi-truck me-1"></i>Cosechando...';
        ui.track.style.visibility = 'visible';
        const pct = Math.max(0, Math.min(100, (lot.timer / lot.maxTimer) * 100));
        ui.bar.style.width = `${pct}%`;
      }
    });

    if (boardEl) {
      boardEl.classList.toggle('is-stormy', state.running && hasStorm);
    }
  }

  function updateHudAndMeter() {
    const roundedUsd = Math.round(state.usdSaved);
    const roundedCars = Math.max(0, Math.round(state.cars));

    if (usdEl) usdEl.textContent = `USD ${roundedUsd.toLocaleString('es-AR')}`;
    if (bestEl) bestEl.textContent = `USD ${Math.round(state.bestUsd).toLocaleString('es-AR')}`;
    if (timeEl) timeEl.textContent = `${Math.max(0, Math.ceil(state.timeLeft))} s`;
    if (carsEl) carsEl.textContent = String(roundedCars);

    if (meterBarEl) {
      const pct = Math.max(0, Math.min(100, (state.cars / MAX_CARS) * 100));
      meterBarEl.style.width = `${pct}%`;
      meterBarEl.classList.remove('meter-safe', 'meter-warn', 'meter-danger');
      if (state.cars >= 30) {
        meterBarEl.classList.add('meter-safe');
      } else if (state.cars >= 16) {
        meterBarEl.classList.add('meter-warn');
      } else {
        meterBarEl.classList.add('meter-danger');
      }
    }

    if (meterStatusEl) {
      if (state.cars >= 30) {
        meterStatusEl.textContent = 'Patio cubierto · Ahorrando USD 1.563/h';
        meterStatusEl.style.color = '#86efac';
      } else if (state.cars >= 15) {
        meterStatusEl.textContent = 'Alerta: por debajo de 30 carros';
        meterStatusEl.style.color = '#fde047';
      } else {
        meterStatusEl.textContent = '¡Crítico! Riesgo de parada de fábrica';
        meterStatusEl.style.color = '#fda4af';
      }
    }
  }

  function handleLotClick(index) {
    if (!state.running) return;
    const lot = state.lots[index];
    if (!lot) return;

    if (lot.status === 'flooded') {
      playSfx('blocked');
      if (feedbackEl) {
        feedbackEl.textContent = `${lot.name} quedó sin piso por la lluvia. ¡Usá un lote de Reserva!`;
      }
      return;
    }

    if (lot.status === 'cooldown') {
      return;
    }

    if (lot.status === 'urgent') {
      state.cars = Math.min(MAX_CARS, state.cars + 9);
      state.usdSaved += 450;
      state.carsSent += 9;
      state.urgentSaved += 1;
      lot.status = 'cooldown';
      lot.maxTimer = 3.0;
      lot.timer = 3.0;
      playSfx('urgent');
      if (feedbackEl) {
        feedbackEl.textContent = `¡Corte adelantado en ${lot.name}! +9 carros y +USD 450 evitados.`;
      }
    } else if (lot.status === 'reserve') {
      state.cars = Math.min(MAX_CARS, state.cars + 5);
      state.carsSent += 5;
      lot.status = 'cooldown';
      lot.maxTimer = 2.6;
      lot.timer = 2.6;
      playSfx('reserve');
      if (feedbackEl) {
        feedbackEl.textContent = `${lot.name} (Reserva bien drenada): +5 carros estables a patio.`;
      }
    } else {
      state.cars = Math.min(MAX_CARS, state.cars + 6);
      state.carsSent += 6;
      lot.status = 'cooldown';
      lot.maxTimer = 2.8;
      lot.timer = 2.8;
      playSfx('send');
      if (feedbackEl) {
        feedbackEl.textContent = `Envío desde ${lot.name}: +6 carros rumbo al patio.`;
      }
    }

    if (state.usdSaved > state.bestUsd) {
      state.bestUsd = Math.round(state.usdSaved);
      saveBest(state.bestUsd);
    }

    dispatchRoadTruck();
    updateHudAndMeter();
    renderLots();
  }

  function triggerRainWarning() {
    const candidates = state.lots.filter((l) => !l.isReserve && l.status === 'ready');
    if (candidates.length === 0) return;

    const chosen = candidates[Math.floor(Math.random() * candidates.length)];
    chosen.status = 'urgent';
    chosen.maxTimer = Math.max(3.2, 4.8 - state.elapsed * 0.03);
    chosen.timer = chosen.maxTimer;
  }

  function step(dt) {
    state.elapsed += dt;
    state.timeLeft -= dt;

    // Consumo constante de molienda (acelera gradualmente)
    const drainRate = 2.1 + (state.elapsed / DURATION) * 1.45;
    state.cars = Math.max(0, state.cars - drainRate * dt);

    if (state.cars >= 30) {
      state.usdSaved += 310 * dt;
      if (state.usdSaved > state.bestUsd) {
        state.bestUsd = Math.round(state.usdSaved);
        saveBest(state.bestUsd);
      }
    }

    state.eventTimer -= dt;
    if (state.eventTimer <= 0) {
      triggerRainWarning();
      state.eventTimer = Math.max(1.5, 2.8 - state.elapsed * 0.025);
    }

    state.lots.forEach((lot) => {
      if (lot.status === 'urgent') {
        lot.timer -= dt;
        if (lot.timer <= 0) {
          lot.status = 'flooded';
          lot.maxTimer = 5.5;
          lot.timer = 5.5;
          if (feedbackEl) {
            feedbackEl.textContent = `Llovió en ${lot.name}: quedó sin piso. Cubrí con Reserva.`;
          }
        }
      } else if (lot.status === 'flooded' || lot.status === 'cooldown') {
        lot.timer -= dt;
        if (lot.timer <= 0) {
          lot.status = lot.isReserve ? 'reserve' : 'ready';
          lot.timer = 0;
          lot.maxTimer = 1;
        }
      }
    });

    updateHudAndMeter();
    renderLots();

    if (state.cars <= 0) {
      endGame('parada');
      return;
    }

    if (state.timeLeft <= 0) {
      state.timeLeft = 0;
      endGame('completado');
    }
  }

  function loop(timestamp) {
    if (!state.running) return;
    if (!lastTime) lastTime = timestamp;
    const dt = Math.min(0.05, Math.max(0.001, (timestamp - lastTime) / 1000));
    lastTime = timestamp;

    step(dt);

    if (state.running) {
      rafId = window.requestAnimationFrame(loop);
    }
  }

  function startGame() {
    if (arcade) arcade.ensureAudioContext();

    state.running = true;
    state.usdSaved = 0;
    state.timeLeft = DURATION;
    state.elapsed = 0;
    state.cars = 36;
    state.carsSent = 0;
    state.urgentSaved = 0;
    state.eventTimer = 1.4;

    resetLots();
    renderLots();
    updateHudAndMeter();

    if (feedbackEl) {
      feedbackEl.textContent = '¡Turno en marcha! Sostené el patio arriba de 30 carros.';
    }
    if (overlayEl) {
      overlayEl.classList.add('is-hidden');
    }

    lastTime = 0;
    if (rafId) window.cancelAnimationFrame(rafId);
    rafId = window.requestAnimationFrame(loop);
  }

  function endGame(reason) {
    state.running = false;
    if (rafId) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }

    const totalUsd = Math.round(state.usdSaved);
    if (totalUsd > state.bestUsd) {
      state.bestUsd = totalUsd;
      saveBest(state.bestUsd);
    }
    updateHudAndMeter();

    if (overlayTitleEl) {
      overlayTitleEl.textContent =
        reason === 'parada' ? '¡Se frenó la molienda!' : '¡Turno sostenido sin paradas!';
    }
    if (overlaySummaryEl) {
      overlaySummaryEl.innerHTML =
        `Ahorro estimado: <strong class="text-champagne">USD ${totalUsd.toLocaleString('es-AR')}</strong> · ` +
        `Carros enviados: <strong>${state.carsSent}</strong> · ` +
        `Cortes adelantados: <strong>${state.urgentSaved}</strong>`;
    }
    if (boardEl) {
      boardEl.classList.remove('is-stormy');
    }
    if (rulesEl) {
      rulesEl.classList.add('d-none');
    }
    if (startBtn) {
      startBtn.innerHTML =
        '<i class="bi bi-arrow-repeat me-2" aria-hidden="true"></i>Jugar otro turno';
    }
    if (overlayEl) {
      overlayEl.classList.remove('is-hidden');
    }
  }

  function stopGame() {
    if (!state.running) return;
    state.running = false;
    if (rafId) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
    resetLots();
    renderLots();
    if (boardEl) {
      boardEl.classList.remove('is-stormy');
    }
    if (overlayTitleEl) overlayTitleEl.textContent = 'Patio al Límite';
    if (overlaySummaryEl) {
      overlaySummaryEl.textContent =
        'Sostené el abastecimiento de caña durante 45 segundos para evitar paradas costosas de fábrica.';
    }
    if (rulesEl) {
      rulesEl.classList.remove('d-none');
    }
    if (startBtn) {
      startBtn.innerHTML = '<i class="bi bi-play-fill me-2" aria-hidden="true"></i>Iniciar turno';
    }
    if (overlayEl) overlayEl.classList.remove('is-hidden');
  }

  state.bestUsd = loadBest();
  buildLotElements();
  resetLots();
  renderLots();
  updateHudAndMeter();

  startBtn.addEventListener('click', startGame);

  if (arcade) {
    arcade.bindSoundButton(soundBtn);
    arcade.register('patio', {
      stop: stopGame,
      resize: updateHudAndMeter,
    });
  }
})();
