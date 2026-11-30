(() => {
  'use strict';

  const scoreEl = document.getElementById('rel-score');
  const bestEl = document.getElementById('rel-best');
  const comboEl = document.getElementById('rel-combo');
  const timeEl = document.getElementById('rel-time');
  const soundBtn = document.getElementById('rel-sound');

  const gridEl = document.getElementById('rel-grid');
  const overlayEl = document.getElementById('rel-overlay');
  const overlayTitleEl = document.getElementById('rel-overlay-title');
  const overlaySummaryEl = document.getElementById('rel-overlay-summary');
  const rulesEl = document.getElementById('rel-rules');
  const startBtn = document.getElementById('btn-rel-start');

  if (!gridEl || !startBtn) {
    return;
  }

  const arcade = window.NexoArcade || null;
  const BEST_KEY = 'nz_arcade_relampago_best';
  const DURATION = 30;
  const CELL_COUNT = 12;

  let rafId = null;
  let lastTime = 0;

  const state = {
    running: false,
    score: 0,
    best: 0,
    combo: 1,
    maxCombo: 1,
    timeLeft: DURATION,
    spawnTimer: 0.25,
    highSaved: 0,
    hits: 0,
    clicks: 0,
    cells: [],
  };

  const cellEls = [];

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

  function playSfx(kind, combo = 1) {
    if (!arcade || !arcade.isSoundEnabled()) return;
    if (kind === 'high') {
      const boost = Math.min(combo, 6) * 55;
      arcade.playTone(540 + boost, 920 + boost, 0.11, 'triangle', 0.08);
    } else if (kind === 'mature') {
      arcade.playTone(420, 640, 0.09, 'triangle', 0.07);
    } else {
      arcade.playTone(170, 75, 0.2, 'sawtooth', 0.09);
    }
  }

  function buildGrid() {
    gridEl.replaceChildren();
    cellEls.length = 0;

    for (let i = 0; i < CELL_COUNT; i += 1) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'nz-rel-cell cell-idle';

      const icon = document.createElement('i');
      icon.className = 'nz-rel-icon bi bi-grid';
      icon.setAttribute('aria-hidden', 'true');

      const label = document.createElement('span');
      label.className = 'nz-rel-label';
      label.textContent = `Lote ${i + 1}`;

      const sub = document.createElement('span');
      sub.className = 'nz-rel-sub';
      sub.textContent = 'En espera';

      const barWrap = document.createElement('div');
      barWrap.className = 'nz-rel-bar-wrap';
      const bar = document.createElement('div');
      bar.className = 'nz-rel-bar';
      barWrap.appendChild(bar);

      btn.append(icon, label, sub, barWrap);
      btn.addEventListener('click', () => handleCellClick(i));

      gridEl.appendChild(btn);
      cellEls.push({ btn, icon, label, sub, barWrap, bar });
    }
  }

  function resetCells() {
    state.cells = Array.from({ length: CELL_COUNT }, (_, i) => ({
      id: i + 1,
      type: 'idle',
      timer: 0,
      maxTimer: 1,
    }));
  }

  function renderCell(index) {
    const cell = state.cells[index];
    const ui = cellEls[index];
    if (!cell || !ui) return;

    ui.btn.classList.remove('cell-idle', 'cell-high', 'cell-mature', 'cell-immature', 'cell-mud');

    if (cell.type === 'high') {
      ui.btn.classList.add('cell-high');
      ui.icon.className = 'nz-rel-icon bi bi-cloud-lightning-rain-fill';
      ui.label.textContent = `Lote ${cell.id} · ¡Riesgo!`;
      ui.sub.textContent = '+25 pts';
      ui.barWrap.style.visibility = 'visible';
      ui.bar.style.width = `${Math.max(0, (cell.timer / cell.maxTimer) * 100)}%`;
    } else if (cell.type === 'mature') {
      ui.btn.classList.add('cell-mature');
      ui.icon.className = 'nz-rel-icon bi bi-check-circle-fill';
      ui.label.textContent = `Lote ${cell.id} · Maduro`;
      ui.sub.textContent = '+10 pts';
      ui.barWrap.style.visibility = 'visible';
      ui.bar.style.width = `${Math.max(0, (cell.timer / cell.maxTimer) * 100)}%`;
    } else if (cell.type === 'immature') {
      ui.btn.classList.add('cell-immature');
      ui.icon.className = 'nz-rel-icon bi bi-x-circle-fill';
      ui.label.textContent = `Lote ${cell.id} · Verde`;
      ui.sub.textContent = 'No cortar (-10)';
      ui.barWrap.style.visibility = 'visible';
      ui.bar.style.width = `${Math.max(0, (cell.timer / cell.maxTimer) * 100)}%`;
    } else if (cell.type === 'mud') {
      ui.btn.classList.add('cell-mud');
      ui.icon.className = 'nz-rel-icon bi bi-lock-fill';
      ui.label.textContent = `Lote ${cell.id} · Sin piso`;
      ui.sub.textContent = 'Bloqueado (-15)';
      ui.barWrap.style.visibility = 'visible';
      ui.bar.style.width = `${Math.max(0, (cell.timer / cell.maxTimer) * 100)}%`;
    } else {
      ui.btn.classList.add('cell-idle');
      ui.icon.className = 'nz-rel-icon bi bi-grid';
      ui.label.textContent = `Lote ${cell.id}`;
      ui.sub.textContent = 'En espera';
      ui.barWrap.style.visibility = 'hidden';
    }
  }

  function renderAllCells() {
    for (let i = 0; i < CELL_COUNT; i += 1) {
      renderCell(i);
    }
  }

  function flashCell(index, isHit) {
    const ui = cellEls[index];
    if (!ui) return;
    const cls = isHit ? 'flash-hit' : 'flash-miss';
    ui.btn.classList.add(cls);
    window.setTimeout(() => ui.btn.classList.remove(cls), 200);
  }

  function updateHud() {
    if (scoreEl) scoreEl.textContent = state.score.toLocaleString('es-AR');
    if (bestEl) bestEl.textContent = state.best.toLocaleString('es-AR');
    if (comboEl) comboEl.textContent = `x${state.combo}`;
    if (timeEl) timeEl.textContent = `${Math.max(0, Math.ceil(state.timeLeft))} s`;
  }

  function handleCellClick(index) {
    if (!state.running) return;
    const cell = state.cells[index];
    if (!cell || cell.type === 'idle') return;

    state.clicks += 1;

    if (cell.type === 'high') {
      const pts = 25 + Math.min(state.combo - 1, 5) * 3;
      state.score += pts;
      state.combo += 1;
      state.highSaved += 1;
      state.hits += 1;
      playSfx('high', state.combo);
      flashCell(index, true);
      cell.type = 'idle';
      cell.timer = 0;
    } else if (cell.type === 'mature') {
      const pts = 10 + Math.min(state.combo - 1, 5) * 2;
      state.score += pts;
      state.combo += 1;
      state.hits += 1;
      playSfx('mature');
      flashCell(index, true);
      cell.type = 'idle';
      cell.timer = 0;
    } else if (cell.type === 'immature') {
      state.score = Math.max(0, state.score - 10);
      state.combo = 1;
      playSfx('penalty');
      flashCell(index, false);
      cell.type = 'idle';
      cell.timer = 0;
    } else if (cell.type === 'mud') {
      state.score = Math.max(0, state.score - 15);
      state.combo = 1;
      playSfx('penalty');
      flashCell(index, false);
    }

    if (state.combo > state.maxCombo) {
      state.maxCombo = state.combo;
    }
    if (state.score > state.best) {
      state.best = state.score;
      saveBest(state.best);
    }

    updateHud();
    renderCell(index);
  }

  function spawnEvent() {
    const idleIndices = [];
    state.cells.forEach((c, idx) => {
      if (c.type === 'idle') idleIndices.push(idx);
    });
    if (idleIndices.length === 0) return;

    const chosenIdx = idleIndices[Math.floor(Math.random() * idleIndices.length)];
    const cell = state.cells[chosenIdx];
    const roll = Math.random();

    if (roll < 0.36) {
      cell.type = 'high';
      cell.maxTimer = 2.1;
    } else if (roll < 0.72) {
      cell.type = 'mature';
      cell.maxTimer = 2.4;
    } else if (roll < 0.88) {
      cell.type = 'immature';
      cell.maxTimer = 2.2;
    } else {
      cell.type = 'mud';
      cell.maxTimer = 2.5;
    }
    cell.timer = cell.maxTimer;
    renderCell(chosenIdx);
  }

  function step(dt) {
    state.timeLeft -= dt;

    state.spawnTimer -= dt;
    if (state.spawnTimer <= 0) {
      spawnEvent();
      const progress = 1 - state.timeLeft / DURATION;
      state.spawnTimer = Math.max(0.28, 0.58 - progress * 0.24);
    }

    state.cells.forEach((cell, idx) => {
      if (cell.type === 'idle') return;
      cell.timer -= dt;
      if (cell.timer <= 0) {
        if (cell.type === 'high') {
          cell.type = 'mud';
          cell.maxTimer = 2.0;
          cell.timer = 2.0;
        } else {
          cell.type = 'idle';
          cell.timer = 0;
        }
      }
      renderCell(idx);
    });

    updateHud();

    if (state.timeLeft <= 0) {
      state.timeLeft = 0;
      endGame();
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
    state.score = 0;
    state.combo = 1;
    state.maxCombo = 1;
    state.timeLeft = DURATION;
    state.spawnTimer = 0.15;
    state.highSaved = 0;
    state.hits = 0;
    state.clicks = 0;

    resetCells();
    renderAllCells();
    updateHud();

    if (overlayEl) overlayEl.classList.add('is-hidden');

    lastTime = 0;
    if (rafId) window.cancelAnimationFrame(rafId);
    rafId = window.requestAnimationFrame(loop);
  }

  function endGame() {
    state.running = false;
    if (rafId) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }

    const accuracy = state.clicks > 0 ? Math.round((state.hits / state.clicks) * 100) : 0;
    updateHud();

    if (overlayTitleEl) overlayTitleEl.textContent = '¡Tiempo cumplido!';
    if (overlaySummaryEl) {
      overlaySummaryEl.innerHTML =
        `Puntaje: <strong class="text-champagne">${state.score.toLocaleString('es-AR')} pts</strong> · ` +
        `Riesgo alto rescatado: <strong>${state.highSaved}</strong> · ` +
        `Combo máx.: <strong>x${state.maxCombo}</strong> · ` +
        `Precisión: <strong>${accuracy} %</strong>`;
    }
    if (rulesEl) {
      rulesEl.classList.add('d-none');
    }
    if (startBtn) {
      startBtn.innerHTML =
        '<i class="bi bi-arrow-repeat me-2" aria-hidden="true"></i>Jugar de nuevo';
    }
    if (overlayEl) overlayEl.classList.remove('is-hidden');
  }

  function stopGame() {
    if (!state.running) return;
    state.running = false;
    if (rafId) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
    resetCells();
    renderAllCells();
    if (overlayTitleEl) overlayTitleEl.textContent = 'Cosecha Relámpago';
    if (overlaySummaryEl) {
      overlaySummaryEl.textContent =
        'Priorizá en 30 segundos qué lote cosechar primero sobre un mapa de 12 parcelas activas.';
    }
    if (rulesEl) {
      rulesEl.classList.remove('d-none');
    }
    if (startBtn) {
      startBtn.innerHTML =
        '<i class="bi bi-lightning-fill me-2" aria-hidden="true"></i>Empezar 30 s';
    }
    if (overlayEl) overlayEl.classList.remove('is-hidden');
  }

  state.best = loadBest();
  buildGrid();
  resetCells();
  renderAllCells();
  updateHud();

  startBtn.addEventListener('click', startGame);

  if (arcade) {
    arcade.bindSoundButton(soundBtn);
    arcade.register('relampago', {
      stop: stopGame,
      resize: updateHud,
    });
  }
})();
