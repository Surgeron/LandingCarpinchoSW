(() => {
  'use strict';

  const canvas = document.getElementById('ruta-canvas');
  const stageEl = canvas ? canvas.closest('.nz-game-stage') : null;
  const overlayEl = document.getElementById('ruta-overlay');
  const overlayTitleEl = document.getElementById('ruta-overlay-title');
  const overlaySummaryEl = document.getElementById('ruta-overlay-summary');
  const rulesEl = document.getElementById('ruta-rules');
  const startBtn = document.getElementById('btn-ruta-start');
  const soundBtn = document.getElementById('ruta-sound');

  const scoreEl = document.getElementById('ruta-score');
  const bestEl = document.getElementById('ruta-best');
  const mudEl = document.getElementById('ruta-mud');
  const timeEl = document.getElementById('ruta-time');
  const livesEl = document.getElementById('ruta-lives');

  const btnLeft = document.getElementById('btn-ruta-left');
  const btnRight = document.getElementById('btn-ruta-right');

  if (!canvas || !stageEl) {
    return;
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return;
  }

  const arcade = window.NexoArcade || null;
  const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const BEST_KEY = 'nz_arcade_ruta_best';
  const DURATION = 40;
  const MAX_LIVES = 3;

  let width = 800;
  let height = 420;
  let dpr = 1;
  let rafId = null;
  let lastTime = 0;

  const state = {
    running: false,
    score: 0,
    best: 0,
    mudPct: 2,
    timeLeft: DURATION,
    lives: MAX_LIVES,
    lane: 1,
    truckX: 0.5,
    scrollOffset: 0,
    spawnTimer: 0.45,
    elapsed: 0,
    turboTime: 0,
    shakeTime: 0,
    canesCollected: 0,
    items: [],
    popups: [],
    swipeStartX: null,
  };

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
    if (kind === 'cane') {
      arcade.playTone(480, 740, 0.09, 'triangle', 0.07);
    } else if (kind === 'boost') {
      arcade.playTone(620, 1080, 0.14, 'sine', 0.08);
    } else if (kind === 'mud') {
      arcade.playTone(150, 62, 0.22, 'sawtooth', 0.1);
    }
  }

  function updateHud() {
    if (scoreEl) scoreEl.textContent = state.score.toLocaleString('es-AR');
    if (bestEl) bestEl.textContent = state.best.toLocaleString('es-AR');
    if (mudEl) {
      mudEl.textContent = `${state.mudPct} %`;
      mudEl.style.color = state.mudPct >= 10 ? '#fda4af' : '#86efac';
    }
    if (timeEl) timeEl.textContent = `${Math.max(0, Math.ceil(state.timeLeft))} s`;

    if (livesEl) {
      const icons = livesEl.querySelectorAll('.nz-life-icon');
      icons.forEach((icon, index) => {
        icon.classList.toggle('nz-life-lost', index >= state.lives);
      });
      livesEl.setAttribute('aria-label', `${state.lives} de ${MAX_LIVES} vidas restantes`);
    }
  }

  function getRoadGeometry() {
    const roadWidth = Math.min(width * 0.66, 460);
    const roadLeft = (width - roadWidth) * 0.5;
    const laneWidth = roadWidth / 3;
    return { roadWidth, roadLeft, laneWidth };
  }

  function laneCenterX(laneIndex) {
    const { roadLeft, laneWidth } = getRoadGeometry();
    return roadLeft + laneWidth * (laneIndex + 0.5);
  }

  function resizeCanvas() {
    const rect = stageEl.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    width = rect.width;
    height = rect.height;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    if (!state.running) {
      state.truckX = laneCenterX(state.lane);
      render();
    }
  }

  if ('ResizeObserver' in window) {
    const ro = new ResizeObserver(resizeCanvas);
    ro.observe(stageEl);
  } else {
    window.addEventListener('resize', resizeCanvas);
  }

  function moveLane(delta) {
    if (!state.running) return;
    state.lane = Math.max(0, Math.min(2, state.lane + delta));
  }

  function spawnRow() {
    const roll = Math.random();
    const lane = Math.floor(Math.random() * 3);
    let kind = 'cane';
    if (roll < 0.42) {
      kind = 'mud';
    } else if (roll < 0.56) {
      kind = 'boost';
    }

    state.items.push({
      lane,
      kind,
      y: -36,
      hit: false,
    });

    // Ocasionalmente agrega un segundo elemento en otro carril
    if (Math.random() < 0.45) {
      const otherLane = (lane + 1 + Math.floor(Math.random() * 2)) % 3;
      state.items.push({
        lane: otherLane,
        kind: kind === 'mud' ? 'cane' : (Math.random() < 0.65 ? 'mud' : 'cane'),
        y: -52,
        hit: false,
      });
    }
  }

  function addPopup(x, y, text, color) {
    state.popups.push({
      x,
      y,
      text,
      color,
      life: 0.78,
      maxLife: 0.78,
    });
  }

  function drawRoad() {
    // Banquinas verdes con cañaveral
    ctx.fillStyle = '#14532d';
    ctx.fillRect(0, 0, width, height);

    const { roadWidth, roadLeft, laneWidth } = getRoadGeometry();

    // Hileras de caña en movimiento a ambos lados
    ctx.fillStyle = '#22c55e';
    const stepY = 48;
    const offset = state.scrollOffset % stepY;
    for (let y = -stepY + offset; y < height + stepY; y += stepY) {
      ctx.beginPath();
      ctx.arc(roadLeft - 24, y, 10, 0, Math.PI * 2);
      ctx.arc(roadLeft + roadWidth + 24, y + 20, 10, 0, Math.PI * 2);
      ctx.fill();
    }

    // Camino de tierra/ripio
    const roadGrad = ctx.createLinearGradient(roadLeft, 0, roadLeft + roadWidth, 0);
    roadGrad.addColorStop(0, '#3e2723');
    roadGrad.addColorStop(0.5, '#52362a');
    roadGrad.addColorStop(1, '#3e2723');
    ctx.fillStyle = roadGrad;
    ctx.fillRect(roadLeft, 0, roadWidth, height);

    // Bordes del camino
    ctx.fillStyle = '#d97706';
    ctx.fillRect(roadLeft, 0, 5, height);
    ctx.fillRect(roadLeft + roadWidth - 5, 0, 5, height);

    // Líneas divisorias móviles entre 3 carriles
    ctx.strokeStyle = 'rgba(253, 230, 138, 0.55)';
    ctx.lineWidth = 3;
    ctx.setLineDash([22, 22]);
    ctx.lineDashOffset = -state.scrollOffset;
    [1, 2].forEach((divider) => {
      const lx = roadLeft + laneWidth * divider;
      ctx.beginPath();
      ctx.moveTo(lx, 0);
      ctx.lineTo(lx, height);
      ctx.stroke();
    });
    ctx.setLineDash([]);
  }

  function drawTruck(x, y) {
    ctx.save();
    ctx.translate(x, y);

    if (state.turboTime > 0) {
      ctx.shadowColor = '#38bdf8';
      ctx.shadowBlur = 18;
    }

    // Sombra
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.beginPath();
    ctx.roundRect(-24, -36, 48, 76, 10);
    ctx.fill();

    // Acoplado con carga de caña verde/dorada
    ctx.fillStyle = '#b81d38';
    ctx.beginPath();
    ctx.roundRect(-22, -16, 44, 50, 7);
    ctx.fill();

    ctx.fillStyle = '#a3e635';
    ctx.beginPath();
    ctx.roundRect(-17, -11, 34, 38, 4);
    ctx.fill();

    // Ataduras de caña
    ctx.strokeStyle = '#4d7c0f';
    ctx.lineWidth = 2;
    [-2, 10, 22].forEach((ly) => {
      ctx.beginPath();
      ctx.moveTo(-16, ly);
      ctx.lineTo(16, ly);
      ctx.stroke();
    });

    // Cabina delantera
    ctx.fillStyle = '#dc2626';
    ctx.beginPath();
    ctx.roundRect(-18, -38, 36, 24, 7);
    ctx.fill();

    // Parabrisas
    ctx.fillStyle = '#7dd3fc';
    ctx.beginPath();
    ctx.roundRect(-13, -33, 26, 9, 3);
    ctx.fill();

    ctx.shadowBlur = 0;
    ctx.restore();
  }

  function drawItem(item) {
    const x = laneCenterX(item.lane);
    const y = item.y;

    ctx.save();
    ctx.translate(x, y);

    if (item.kind === 'mud') {
      ctx.fillStyle = '#29150b';
      ctx.strokeStyle = '#f87171';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(0, 0, 28, 17, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#78350f';
      ctx.beginPath();
      ctx.ellipse(-6, -3, 12, 6, 0, 0, Math.PI * 2);
      ctx.fill();
    } else if (item.kind === 'boost') {
      ctx.fillStyle = 'rgba(56, 189, 248, 0.25)';
      ctx.beginPath();
      ctx.arc(0, 0, 24, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#38bdf8';
      ctx.strokeStyle = '#fef08a';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, -16);
      ctx.lineTo(14, 4);
      ctx.lineTo(5, 4);
      ctx.lineTo(5, 16);
      ctx.lineTo(-5, 16);
      ctx.lineTo(-5, 4);
      ctx.lineTo(-14, 4);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else {
      ctx.fillStyle = 'rgba(132, 204, 22, 0.22)';
      ctx.beginPath();
      ctx.arc(0, 0, 24, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#bef264';
      ctx.strokeStyle = '#15803d';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(-16, -10, 32, 20, 6);
      ctx.fill();
      ctx.stroke();

      ctx.strokeStyle = '#eab308';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(-6, -10);
      ctx.lineTo(-6, 10);
      ctx.moveTo(6, -10);
      ctx.lineTo(6, 10);
      ctx.stroke();
    }

    ctx.restore();
  }

  function render() {
    ctx.save();
    if (state.shakeTime > 0 && !prefersReducedMotion) {
      ctx.translate((Math.random() - 0.5) * 8, (Math.random() - 0.5) * 8);
    }

    drawRoad();
    state.items.forEach(drawItem);
    drawTruck(state.truckX, height - 66);

    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    state.popups.forEach((pop) => {
      ctx.globalAlpha = Math.max(0, pop.life / pop.maxLife);
      ctx.font = '700 16px "JetBrains Mono", Consolas, monospace';
      ctx.fillStyle = '#0f172a';
      ctx.fillText(pop.text, pop.x + 1, pop.y + 1);
      ctx.fillStyle = pop.color;
      ctx.fillText(pop.text, pop.x, pop.y);
    });
    ctx.restore();

    ctx.restore();
  }

  function step(dt) {
    state.elapsed += dt;
    state.timeLeft -= dt;

    if (state.turboTime > 0) state.turboTime = Math.max(0, state.turboTime - dt);
    if (state.shakeTime > 0) state.shakeTime = Math.max(0, state.shakeTime - dt);

    const speed = (225 + (state.elapsed / DURATION) * 155) * (state.turboTime > 0 ? 1.35 : 1);
    state.scrollOffset += speed * dt;

    const targetX = laneCenterX(state.lane);
    state.truckX += (targetX - state.truckX) * Math.min(1, dt * 16);

    state.spawnTimer -= dt;
    if (state.spawnTimer <= 0) {
      spawnRow();
      state.spawnTimer = Math.max(0.42, 0.85 - (state.elapsed / DURATION) * 0.35);
    }

    const truckY = height - 66;
    for (let i = state.items.length - 1; i >= 0; i -= 1) {
      const item = state.items[i];
      item.y += speed * dt;

      if (!item.hit && Math.abs(item.y - truckY) < 42 && item.lane === state.lane) {
        item.hit = true;
        const ix = laneCenterX(item.lane);

        if (item.kind === 'mud') {
          state.mudPct = Math.min(14, state.mudPct + 4);
          state.lives = Math.max(0, state.lives - 1);
          if (!prefersReducedMotion) state.shakeTime = 0.26;
          playSfx('mud');
          addPopup(ix, truckY - 38, '¡Barro! 14% riesgo', '#fda4af');
          if (state.lives <= 0) {
            updateHud();
            endGame('barro');
            return;
          }
        } else if (item.kind === 'boost') {
          state.score += 25;
          state.turboTime = 2.6;
          playSfx('boost');
          addPopup(ix, truckY - 38, 'Turbo +25', '#7dd3fc');
        } else {
          state.score += 15;
          state.canesCollected += 1;
          state.mudPct = Math.max(2, state.mudPct - 2);
          playSfx('cane');
          addPopup(ix, truckY - 38, '+15 caña seca', '#bef264');
        }

        if (state.score > state.best) {
          state.best = state.score;
          saveBest(state.best);
        }
      }

      if (item.hit || item.y > height + 50) {
        state.items.splice(i, 1);
      }
    }

    for (let i = state.popups.length - 1; i >= 0; i -= 1) {
      const pop = state.popups[i];
      pop.y -= 34 * dt;
      pop.life -= dt;
      if (pop.life <= 0) state.popups.splice(i, 1);
    }

    updateHud();

    if (state.timeLeft <= 0) {
      state.timeLeft = 0;
      endGame('llegada');
    }
  }

  function loop(timestamp) {
    if (!state.running) return;
    if (!lastTime) lastTime = timestamp;
    const dt = Math.min(0.05, Math.max(0.001, (timestamp - lastTime) / 1000));
    lastTime = timestamp;

    step(dt);
    render();

    if (state.running) {
      rafId = window.requestAnimationFrame(loop);
    }
  }

  function startGame() {
    if (arcade) arcade.ensureAudioContext();
    resizeCanvas();

    state.running = true;
    state.score = 0;
    state.mudPct = 2;
    state.timeLeft = DURATION;
    state.lives = MAX_LIVES;
    state.lane = 1;
    state.truckX = laneCenterX(1);
    state.spawnTimer = 0.35;
    state.elapsed = 0;
    state.turboTime = 0;
    state.shakeTime = 0;
    state.canesCollected = 0;
    state.items = [];
    state.popups = [];

    if (overlayEl) overlayEl.classList.add('is-hidden');
    updateHud();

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

    updateHud();
    render();

    if (overlayTitleEl) {
      overlayTitleEl.textContent =
        reason === 'barro' ? '¡Mucho barro en el envío!' : '¡Entrega en fábrica lograda!';
    }
    if (overlaySummaryEl) {
      overlaySummaryEl.innerHTML =
        `Puntaje: <strong class="text-champagne">${state.score.toLocaleString('es-AR')} pts</strong> · ` +
        `Cargas limpias: <strong>${state.canesCollected}</strong> · ` +
        `Impurezas finales: <strong>${state.mudPct} %</strong>`;
    }
    if (rulesEl) {
      rulesEl.classList.add('d-none');
    }
    if (startBtn) {
      startBtn.innerHTML =
        '<i class="bi bi-arrow-repeat me-2" aria-hidden="true"></i>Correr de nuevo';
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
    state.items = [];
    render();
    if (overlayTitleEl) overlayTitleEl.textContent = 'Ruta a Fábrica';
    if (overlaySummaryEl) {
      overlaySummaryEl.textContent =
        'Llevá el camión cañero hasta la fábrica en 40 segundos con la carga lo más limpia posible.';
    }
    if (rulesEl) {
      rulesEl.classList.remove('d-none');
    }
    if (startBtn) {
      startBtn.innerHTML = '<i class="bi bi-play-fill me-2" aria-hidden="true"></i>Salir a ruta';
    }
    if (overlayEl) overlayEl.classList.remove('is-hidden');
  }

  // Controles teclado + botones + swipe táctil
  document.addEventListener('keydown', (event) => {
    if (!state.running || (arcade && !arcade.isActive('ruta'))) return;
    if (event.key === 'ArrowLeft' || event.key === 'a' || event.key === 'A') {
      event.preventDefault();
      moveLane(-1);
    } else if (event.key === 'ArrowRight' || event.key === 'd' || event.key === 'D') {
      event.preventDefault();
      moveLane(1);
    }
  });

  if (btnLeft) btnLeft.addEventListener('click', () => moveLane(-1));
  if (btnRight) btnRight.addEventListener('click', () => moveLane(1));

  canvas.addEventListener('pointerdown', (event) => {
    if (!state.running) return;
    state.swipeStartX = event.clientX;
  });

  canvas.addEventListener('pointerup', (event) => {
    if (!state.running || state.swipeStartX === null) return;
    const dx = event.clientX - state.swipeStartX;
    state.swipeStartX = null;
    if (Math.abs(dx) >= 24) {
      moveLane(dx > 0 ? 1 : -1);
    } else {
      const rect = canvas.getBoundingClientRect();
      const relX = event.clientX - rect.left;
      moveLane(relX < rect.width * 0.5 ? -1 : 1);
    }
  });

  state.best = loadBest();
  updateHud();
  resizeCanvas();

  if (startBtn) {
    startBtn.addEventListener('click', startGame);
  }

  if (arcade) {
    arcade.bindSoundButton(soundBtn);
    arcade.register('ruta', {
      stop: stopGame,
      resize: resizeCanvas,
    });
  }
})();
