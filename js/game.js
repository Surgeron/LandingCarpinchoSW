(() => {
  'use strict';

  const canvas = document.getElementById('zafra-canvas');
  const stageEl = canvas ? canvas.closest('.nz-game-stage') : null;
  const overlayEl = document.getElementById('game-overlay');
  const overlayTitleEl = document.getElementById('game-overlay-title');
  const overlaySummaryEl = document.getElementById('game-overlay-summary');
  const rulesEl = document.getElementById('ninja-rules');
  const legendEl = document.getElementById('game-legend');
  const startBtn = document.getElementById('btn-game-start');
  const soundBtn = document.getElementById('btn-game-sound');

  const scoreEl = document.getElementById('game-score');
  const bestEl = document.getElementById('game-best');
  const timeEl = document.getElementById('game-time');
  const livesEl = document.getElementById('game-lives');

  if (!canvas || !stageEl) {
    return;
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return;
  }

  const arcade = window.NexoArcade || null;
  const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const BEST_STORAGE_KEY = 'nz_zafra_ninja_best';
  const GAME_DURATION = 40;
  const MAX_LIVES = 3;
  const COMBO_WINDOW_MS = 140;

  let width = 800;
  let height = 420;
  let dpr = 1;
  let rafId = null;
  let lastFrameTime = 0;

  // Fallback local si arcade.js no estuviera presente
  let localAudioCtx = null;
  let localSoundEnabled = true;

  const state = {
    running: false,
    score: 0,
    best: 0,
    timeLeft: GAME_DURATION,
    lives: MAX_LIVES,
    canesCut: 0,
    maxCombo: 0,
    comboCount: 0,
    comboTimer: 0,
    comboX: 0,
    comboY: 0,
    spawnTimer: 0.4,
    elapsed: 0,
    shakeTime: 0,
    shakeStrength: 0,
    entities: [],
    halves: [],
    particles: [],
    popups: [],
    trail: [],
    pointerDown: false,
    activePointerId: null,
    lastPointer: null,
  };

  /* =========================================================
     1. RÉCORD Y AUDIO
     ========================================================= */
  function loadBestScore() {
    try {
      const saved = Number(window.localStorage.getItem(BEST_STORAGE_KEY));
      return Number.isFinite(saved) && saved > 0 ? saved : 0;
    } catch {
      return 0;
    }
  }

  function saveBestScore(value) {
    try {
      window.localStorage.setItem(BEST_STORAGE_KEY, String(value));
    } catch {
      // Ignora restricciones de almacenamiento privado
    }
  }

  function ensureAudio() {
    if (arcade) {
      return arcade.ensureAudioContext();
    }
    if (!localSoundEnabled) {
      return null;
    }
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      if (!localAudioCtx) localAudioCtx = new AudioCtx();
      if (localAudioCtx.state === 'suspended') localAudioCtx.resume();
      return localAudioCtx;
    } catch {
      return null;
    }
  }

  function playTone(freqStart, freqEnd, duration, type = 'triangle', gainPeak = 0.08, delay = 0) {
    if (arcade) {
      arcade.playTone(freqStart, freqEnd, duration, type, gainPeak, delay);
      return;
    }
    const ac = ensureAudio();
    if (!ac) return;
    try {
      const now = ac.currentTime + delay;
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freqStart, now);
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), now + duration);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
      osc.connect(gain);
      gain.connect(ac.destination);
      osc.start(now);
      osc.stop(now + duration + 0.02);
    } catch {
      // Sin audio
    }
  }

  function playSliceSound(kind, comboLevel = 1) {
    if (arcade && !arcade.isSoundEnabled()) {
      return;
    }
    if (!arcade && !localSoundEnabled) {
      return;
    }
    if (kind === 'mud') {
      playTone(150, 58, 0.24, 'sawtooth', 0.11);
      return;
    }
    if (kind === 'golden') {
      playTone(620, 980, 0.14, 'sine', 0.09, 0);
      playTone(920, 1320, 0.18, 'triangle', 0.08, 0.06);
      return;
    }
    const pitchBoost = Math.min(comboLevel - 1, 5) * 75;
    playTone(420 + pitchBoost, 760 + pitchBoost, 0.11, 'triangle', 0.08);
  }

  /* =========================================================
     2. HUD Y OVERLAY
     ========================================================= */
  function updateLivesDisplay() {
    if (!livesEl) return;
    const icons = livesEl.querySelectorAll('.nz-life-icon');
    icons.forEach((icon, index) => {
      icon.classList.toggle('nz-life-lost', index >= state.lives);
    });
    livesEl.setAttribute('aria-label', `${state.lives} de ${MAX_LIVES} vidas restantes`);
  }

  function updateHud() {
    if (scoreEl) scoreEl.textContent = state.score.toLocaleString('es-AR');
    if (bestEl) bestEl.textContent = state.best.toLocaleString('es-AR');
    if (timeEl) timeEl.textContent = `${Math.max(0, Math.ceil(state.timeLeft))} s`;
    updateLivesDisplay();
  }

  /* =========================================================
     3. DIMENSIONAMIENTO HIDPI
     ========================================================= */
  function resizeCanvas() {
    const rect = stageEl.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return;
    }
    width = rect.width;
    height = rect.height;
    dpr = Math.min(window.devicePixelRatio || 1, 2);

    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    if (!state.running) {
      drawBackground();
    }
  }

  if ('ResizeObserver' in window) {
    const ro = new ResizeObserver(resizeCanvas);
    ro.observe(stageEl);
  } else {
    window.addEventListener('resize', resizeCanvas);
  }

  /* =========================================================
     4. GEOMETRÍA Y FÍSICA
     ========================================================= */
  function segmentCircleIntersects(ax, ay, bx, by, cx, cy, r) {
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    if (lenSq === 0) {
      const px = cx - ax;
      const py = cy - ay;
      return px * px + py * py <= r * r;
    }
    let t = ((cx - ax) * dx + (cy - ay) * dy) / lenSq;
    t = Math.max(0, Math.min(1, t));
    const closestX = ax + t * dx;
    const closestY = ay + t * dy;
    const distX = cx - closestX;
    const distY = cy - closestY;
    return distX * distX + distY * distY <= r * r;
  }

  function createEntity(forcedKind = null) {
    const roll = Math.random();
    let kind = forcedKind;
    if (!kind) {
      const mudChance = Math.min(0.28, 0.17 + state.elapsed * 0.0025);
      if (roll < mudChance) {
        kind = 'mud';
      } else if (roll < mudChance + 0.13) {
        kind = 'golden';
      } else {
        kind = 'cane';
      }
    }

    const radius = kind === 'mud' ? 30 : 32;
    const padding = Math.max(54, width * 0.1);
    const x = padding + Math.random() * Math.max(40, width - padding * 2);
    const y = height + radius + 10;

    const gravity = Math.max(660, height * 1.85);
    const apexHeight = height * (0.62 + Math.random() * 0.25);
    const vy = -Math.sqrt(2 * gravity * apexHeight);

    const centerBias = (width * 0.5 - x) * (0.35 + Math.random() * 0.35);
    const vx = centerBias + (Math.random() - 0.5) * 90;

    return {
      kind,
      x,
      y,
      vx,
      vy,
      gravity,
      radius,
      hitRadius: radius + 12,
      rot: (Math.random() - 0.5) * 0.8,
      vrot: (Math.random() - 0.5) * 2.8,
      sliced: false,
      pulsePhase: Math.random() * Math.PI * 2,
    };
  }

  function spawnWave() {
    const progress = state.elapsed / GAME_DURATION;
    const maxCount = progress > 0.55 ? 3 : 2;
    const count = 1 + Math.floor(Math.random() * maxCount);

    let mudInWave = 0;
    for (let i = 0; i < count; i += 1) {
      let kind = null;
      if (i === 0 && count > 1 && Math.random() < 0.7) {
        kind = Math.random() < 0.14 ? 'golden' : 'cane';
      }
      const entity = createEntity(kind);
      if (entity.kind === 'mud') {
        mudInWave += 1;
        if (mudInWave > 1) {
          entity.kind = 'cane';
        }
      }
      entity.y += i * 24;
      state.entities.push(entity);
    }
  }

  function spawnParticles(x, y, colors, count = 14) {
    const total = prefersReducedMotion ? Math.min(6, count) : count;
    for (let i = 0; i < total; i += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 70 + Math.random() * 210;
      state.particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 40,
        size: 2.5 + Math.random() * 3.5,
        life: 0.42 + Math.random() * 0.32,
        maxLife: 0.74,
        color: colors[i % colors.length],
      });
    }
  }

  function addPopup(x, y, text, color) {
    state.popups.push({
      x: Math.max(60, Math.min(width - 60, x)),
      y: Math.max(36, Math.min(height - 30, y)),
      text,
      color,
      life: 0.85,
      maxLife: 0.85,
    });
  }

  function flushComboBonus() {
    if (state.comboCount >= 2) {
      const bonus = state.comboCount * 5;
      state.score += bonus;
      if (state.comboCount > state.maxCombo) {
        state.maxCombo = state.comboCount;
      }
      addPopup(
        state.comboX,
        state.comboY - 26,
        `COMBO x${state.comboCount}! +${bonus}`,
        '#7dd3fc'
      );
      if (state.score > state.best) {
        state.best = state.score;
        saveBestScore(state.best);
      }
      updateHud();
    }
    state.comboCount = 0;
    state.comboTimer = 0;
  }

  function handleEntitySliced(entity, sliceAngle) {
    entity.sliced = true;

    if (entity.kind === 'mud') {
      state.comboCount = 0;
      state.comboTimer = 0;
      state.lives = Math.max(0, state.lives - 1);
      if (!prefersReducedMotion) {
        state.shakeTime = 0.28;
        state.shakeStrength = 8;
      }
      playSliceSound('mud');
      spawnParticles(entity.x, entity.y, ['#38bdf8', '#facc15', '#475569'], 18);
      addPopup(entity.x, entity.y - 12, '¡Tormenta! -1 vida', '#fda4af');
      updateHud();

      if (state.lives <= 0) {
        endGame('sin_vidas');
      }
      return;
    }

    state.canesCut += 1;
    const isGolden = entity.kind === 'golden';
    const points = isGolden ? 30 : 10;
    state.score += points;

    if (isGolden) {
      state.timeLeft = Math.min(GAME_DURATION + 12, state.timeLeft + 3);
    }

    state.comboCount += 1;
    state.comboTimer = COMBO_WINDOW_MS / 1000;
    state.comboX = entity.x;
    state.comboY = entity.y;
    if (state.comboCount > state.maxCombo) {
      state.maxCombo = state.comboCount;
    }

    if (state.score > state.best) {
      state.best = state.score;
      saveBestScore(state.best);
    }

    playSliceSound(entity.kind, state.comboCount);

    const perpX = Math.cos(sliceAngle + Math.PI * 0.5);
    const perpY = Math.sin(sliceAngle + Math.PI * 0.5);
    [-1, 1].forEach((dir) => {
      state.halves.push({
        kind: entity.kind,
        side: dir,
        x: entity.x + perpX * dir * 8,
        y: entity.y + perpY * dir * 8,
        vx: entity.vx + perpX * dir * 95,
        vy: Math.min(entity.vy * 0.45, -75) + perpY * dir * 40,
        gravity: entity.gravity,
        rot: entity.rot,
        vrot: dir * (3.2 + Math.random() * 2.2),
        life: 1.1,
      });
    });

    if (isGolden) {
      spawnParticles(entity.x, entity.y, ['#fde047', '#ffd166', '#ffffff'], 20);
      addPopup(entity.x, entity.y - 10, '+30 pts · +3 s', '#fde047');
    } else {
      spawnParticles(entity.x, entity.y, ['#d8f576', '#9ee347', '#4ade80'], 13);
      addPopup(entity.x, entity.y - 10, '+10', '#d8f576');
    }

    updateHud();
  }

  /* =========================================================
     5. DIBUJO VECTORIAL VIBRANTE EN CANVAS
     ========================================================= */
  function drawBackground() {
    const grad = ctx.createLinearGradient(0, 0, 0, height);
    grad.addColorStop(0, '#16213e');
    grad.addColorStop(0.45, '#193228');
    grad.addColorStop(1, '#11221b');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);

    const glow = ctx.createRadialGradient(
      width * 0.5,
      height * 0.38,
      20,
      width * 0.5,
      height * 0.38,
      Math.max(width, height) * 0.65
    );
    glow.addColorStop(0, 'rgba(56, 189, 248, 0.14)');
    glow.addColorStop(1, 'rgba(17, 34, 27, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, width, height);

    ctx.save();
    ctx.strokeStyle = 'rgba(190, 242, 100, 0.1)';
    ctx.lineWidth = 1.2;
    for (let i = 0; i < 4; i += 1) {
      const baseY = height * (0.26 + i * 0.18);
      ctx.beginPath();
      ctx.moveTo(0, baseY);
      ctx.bezierCurveTo(
        width * 0.3,
        baseY - 26 + i * 6,
        width * 0.68,
        baseY + 24 - i * 5,
        width,
        baseY - 8
      );
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawCaneStalk(isGolden, halfSide = 0) {
    const stalkW = 14;
    const stalkH = halfSide === 0 ? 74 : 36;
    const yOffset = halfSide === 0 ? 0 : halfSide * 18;

    ctx.save();
    ctx.translate(0, yOffset);

    if (isGolden) {
      ctx.shadowColor = 'rgba(255, 209, 102, 0.85)';
      ctx.shadowBlur = 18;
    }

    const bodyGrad = ctx.createLinearGradient(-stalkW * 0.5, 0, stalkW * 0.5, 0);
    if (isGolden) {
      bodyGrad.addColorStop(0, '#d97706');
      bodyGrad.addColorStop(0.5, '#fef08a');
      bodyGrad.addColorStop(1, '#ca8a04');
    } else {
      bodyGrad.addColorStop(0, '#65a30d');
      bodyGrad.addColorStop(0.45, '#d8f576');
      bodyGrad.addColorStop(1, '#4d7c0f');
    }

    ctx.fillStyle = bodyGrad;
    ctx.beginPath();
    ctx.roundRect(-stalkW * 0.5, -stalkH * 0.5, stalkW, stalkH, 5);
    ctx.fill();
    ctx.shadowBlur = 0;

    ctx.strokeStyle = isGolden ? 'rgba(255, 251, 235, 0.85)' : 'rgba(236, 252, 203, 0.55)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.strokeStyle = isGolden ? '#92400e' : '#365314';
    ctx.lineWidth = 2;
    const nodes = halfSide === 0 ? [-18, 0, 18] : [0];
    nodes.forEach((ny) => {
      ctx.beginPath();
      ctx.moveTo(-stalkW * 0.55, ny);
      ctx.lineTo(stalkW * 0.55, ny);
      ctx.stroke();
    });

    if (halfSide <= 0) {
      ctx.fillStyle = isGolden ? '#fde047' : '#84cc16';
      ctx.beginPath();
      ctx.moveTo(stalkW * 0.45, -stalkH * 0.25);
      ctx.quadraticCurveTo(stalkW * 1.9, -stalkH * 0.48, stalkW * 1.55, -stalkH * 0.06);
      ctx.quadraticCurveTo(stalkW * 1.0, -stalkH * 0.14, stalkW * 0.45, -stalkH * 0.15);
      ctx.fill();
    }

    ctx.restore();
  }

  function drawMudStorm(pulsePhase) {
    const pulse = 1 + Math.sin(pulsePhase) * 0.06;

    ctx.save();
    ctx.scale(pulse, pulse);

    ctx.fillStyle = 'rgba(56, 189, 248, 0.24)';
    ctx.beginPath();
    ctx.arc(0, 0, 35, 0, Math.PI * 2);
    ctx.fill();

    // Nube azul acero tormentosa
    ctx.fillStyle = '#1e3a5f';
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(-11, 2, 13, 0, Math.PI * 2);
    ctx.arc(2, -5, 16, 0, Math.PI * 2);
    ctx.arc(14, 3, 12, 0, Math.PI * 2);
    ctx.roundRect(-20, 2, 42, 13, 6);
    ctx.fill();
    ctx.stroke();

    // Rayo amarillo en el centro
    ctx.fillStyle = '#facc15';
    ctx.beginPath();
    ctx.moveTo(2, -3);
    ctx.lineTo(-5, 8);
    ctx.lineTo(0, 8);
    ctx.lineTo(-3, 18);
    ctx.lineTo(6, 5);
    ctx.lineTo(1, 5);
    ctx.closePath();
    ctx.fill();

    // Gotas celestes
    ctx.strokeStyle = '#7dd3fc';
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    [-12, 11].forEach((gx) => {
      ctx.beginPath();
      ctx.moveTo(gx, 18);
      ctx.lineTo(gx - 3, 26);
      ctx.stroke();
    });

    ctx.restore();
  }

  function render() {
    ctx.save();

    if (state.shakeTime > 0 && !prefersReducedMotion) {
      const sx = (Math.random() - 0.5) * state.shakeStrength;
      const sy = (Math.random() - 0.5) * state.shakeStrength;
      ctx.translate(sx, sy);
    }

    drawBackground();

    state.entities.forEach((entity) => {
      ctx.save();
      ctx.translate(entity.x, entity.y);
      ctx.rotate(entity.rot);
      if (entity.kind === 'mud') {
        drawMudStorm(entity.pulsePhase);
      } else {
        drawCaneStalk(entity.kind === 'golden', 0);
      }
      ctx.restore();
    });

    state.halves.forEach((half) => {
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, half.life));
      ctx.translate(half.x, half.y);
      ctx.rotate(half.rot);
      drawCaneStalk(half.kind === 'golden', half.side);
      ctx.restore();
    });

    state.particles.forEach((p) => {
      ctx.save();
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    });

    if (state.trail.length > 1) {
      for (let i = 1; i < state.trail.length; i += 1) {
        const p0 = state.trail[i - 1];
        const p1 = state.trail[i];
        const alpha = Math.max(0, p1.life / 0.15);

        ctx.save();
        ctx.lineCap = 'round';
        ctx.strokeStyle = `rgba(56, 189, 248, ${alpha * 0.78})`;
        ctx.lineWidth = 10 * alpha;
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();

        ctx.strokeStyle = `rgba(254, 249, 195, ${alpha})`;
        ctx.lineWidth = 3.5 * alpha;
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();
        ctx.restore();
      }
    }

    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    state.popups.forEach((pop) => {
      const alpha = Math.max(0, pop.life / pop.maxLife);
      ctx.globalAlpha = alpha;
      ctx.font = '700 17px "JetBrains Mono", Consolas, monospace';
      ctx.fillStyle = 'rgba(10, 20, 16, 0.88)';
      ctx.fillText(pop.text, pop.x + 1, pop.y + 1);
      ctx.fillStyle = pop.color;
      ctx.fillText(pop.text, pop.x, pop.y);
    });
    ctx.restore();

    ctx.restore();
  }

  /* =========================================================
     6. LOOP Y CONTROL DE PARTIDA
     ========================================================= */
  function step(dt) {
    state.elapsed += dt;
    state.timeLeft -= dt;

    if (state.shakeTime > 0) {
      state.shakeTime = Math.max(0, state.shakeTime - dt);
    }

    if (state.comboTimer > 0) {
      state.comboTimer -= dt;
      if (state.comboTimer <= 0) {
        flushComboBonus();
      }
    }

    state.spawnTimer -= dt;
    if (state.spawnTimer <= 0 && state.timeLeft > 0.6) {
      spawnWave();
      const baseInterval = Math.max(0.58, 1.25 - (state.elapsed / GAME_DURATION) * 0.52);
      state.spawnTimer = baseInterval + Math.random() * 0.35;
    }

    for (let i = state.entities.length - 1; i >= 0; i -= 1) {
      const e = state.entities[i];
      e.x += e.vx * dt;
      e.y += e.vy * dt;
      e.vy += e.gravity * dt;
      e.rot += e.vrot * dt;
      e.pulsePhase += dt * 6;

      if (e.sliced || (e.y > height + 90 && e.vy > 0)) {
        state.entities.splice(i, 1);
      }
    }

    for (let i = state.halves.length - 1; i >= 0; i -= 1) {
      const h = state.halves[i];
      h.x += h.vx * dt;
      h.y += h.vy * dt;
      h.vy += h.gravity * dt;
      h.rot += h.vrot * dt;
      h.life -= dt * 0.85;
      if (h.life <= 0 || h.y > height + 90) {
        state.halves.splice(i, 1);
      }
    }

    for (let i = state.particles.length - 1; i >= 0; i -= 1) {
      const p = state.particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 420 * dt;
      p.life -= dt;
      if (p.life <= 0) {
        state.particles.splice(i, 1);
      }
    }

    for (let i = state.trail.length - 1; i >= 0; i -= 1) {
      state.trail[i].life -= dt;
      if (state.trail[i].life <= 0) {
        state.trail.splice(i, 1);
      }
    }

    for (let i = state.popups.length - 1; i >= 0; i -= 1) {
      const pop = state.popups[i];
      pop.y -= 36 * dt;
      pop.life -= dt;
      if (pop.life <= 0) {
        state.popups.splice(i, 1);
      }
    }

    updateHud();

    if (state.timeLeft <= 0) {
      state.timeLeft = 0;
      flushComboBonus();
      endGame('tiempo');
    }
  }

  function gameLoop(timestamp) {
    if (!state.running) {
      return;
    }
    if (!lastFrameTime) {
      lastFrameTime = timestamp;
    }
    const dt = Math.min(0.05, Math.max(0.001, (timestamp - lastFrameTime) / 1000));
    lastFrameTime = timestamp;

    step(dt);
    render();

    if (state.running) {
      rafId = window.requestAnimationFrame(gameLoop);
    }
  }

  function startGame() {
    ensureAudio();
    resizeCanvas();

    state.running = true;
    state.score = 0;
    state.timeLeft = GAME_DURATION;
    state.lives = MAX_LIVES;
    state.canesCut = 0;
    state.maxCombo = 0;
    state.comboCount = 0;
    state.comboTimer = 0;
    state.spawnTimer = 0.25;
    state.elapsed = 0;
    state.shakeTime = 0;
    state.entities = [];
    state.halves = [];
    state.particles = [];
    state.popups = [];
    state.trail = [];
    state.pointerDown = false;
    state.lastPointer = null;

    if (overlayEl) {
      overlayEl.classList.add('is-hidden');
    }

    updateHud();
    lastFrameTime = 0;
    if (rafId) {
      window.cancelAnimationFrame(rafId);
    }
    rafId = window.requestAnimationFrame(gameLoop);
  }

  function endGame(reason) {
    state.running = false;
    state.pointerDown = false;
    state.activePointerId = null;
    if (rafId) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }

    updateHud();
    render();

    const cartsEstimated = Math.max(0, Math.round(state.canesCut * 0.6));
    if (overlayTitleEl) {
      overlayTitleEl.textContent =
        reason === 'sin_vidas' ? '¡Te alcanzó la tormenta!' : '¡Zafra completada!';
    }
    if (overlaySummaryEl) {
      overlaySummaryEl.innerHTML =
        `Puntaje final: <strong class="text-champagne">${state.score.toLocaleString('es-AR')} pts</strong> · ` +
        `Cañas cosechadas: <strong>${state.canesCut}</strong> · ` +
        `Combo máx.: <strong>x${Math.max(1, state.maxCombo)}</strong> · ` +
        `<span class="text-champagne">~${cartsEstimated} carros abastecidos</span>`;
    }
    if (rulesEl) {
      rulesEl.classList.add('d-none');
    }
    if (legendEl) {
      legendEl.classList.remove('d-none');
    }
    if (startBtn) {
      startBtn.innerHTML =
        '<i class="bi bi-arrow-repeat me-2" aria-hidden="true"></i>Jugar de nuevo';
    }
    if (overlayEl) {
      overlayEl.classList.remove('is-hidden');
    }
  }

  function stopGame() {
    if (!state.running) {
      return;
    }
    state.running = false;
    state.pointerDown = false;
    state.activePointerId = null;
    if (rafId) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
    drawBackground();
    if (overlayTitleEl) {
      overlayTitleEl.textContent = '¿Listo para cosechar?';
    }
    if (overlaySummaryEl) {
      overlaySummaryEl.textContent =
        'Cosechá las cañas en el aire durante 40 segundos antes de que lleguen las tormentas.';
    }
    if (rulesEl) {
      rulesEl.classList.remove('d-none');
    }
    if (startBtn) {
      startBtn.innerHTML =
        '<i class="bi bi-play-fill me-2" aria-hidden="true"></i>Jugar ahora';
    }
    if (overlayEl) {
      overlayEl.classList.remove('is-hidden');
    }
  }

  /* =========================================================
     7. POINTER EVENTS
     ========================================================= */
  function getCanvasCoords(event) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
    };
  }

  function processSliceSegment(prev, curr) {
    const dx = curr.x - prev.x;
    const dy = curr.y - prev.y;
    if (dx * dx + dy * dy < 4) {
      return;
    }
    const sliceAngle = Math.atan2(dy, dx);

    state.entities.forEach((entity) => {
      if (entity.sliced) return;
      if (segmentCircleIntersects(prev.x, prev.y, curr.x, curr.y, entity.x, entity.y, entity.hitRadius)) {
        handleEntitySliced(entity, sliceAngle);
      }
    });
  }

  canvas.addEventListener('pointerdown', (event) => {
    if (!state.running) return;
    ensureAudio();
    state.pointerDown = true;
    state.activePointerId = event.pointerId;
    if (canvas.setPointerCapture) {
      try {
        canvas.setPointerCapture(event.pointerId);
      } catch {
        // Ignora
      }
    }
    const pt = getCanvasCoords(event);
    state.lastPointer = pt;
    state.trail.push({ x: pt.x, y: pt.y, life: 0.15 });
  });

  canvas.addEventListener('pointermove', (event) => {
    if (!state.running || !state.pointerDown || event.pointerId !== state.activePointerId) {
      return;
    }
    const pt = getCanvasCoords(event);
    if (state.lastPointer) {
      processSliceSegment(state.lastPointer, pt);
    }
    state.lastPointer = pt;
    state.trail.push({ x: pt.x, y: pt.y, life: 0.15 });
    if (state.trail.length > 26) {
      state.trail.shift();
    }
  });

  function releasePointer(event) {
    if (event.pointerId === state.activePointerId) {
      state.pointerDown = false;
      state.activePointerId = null;
      state.lastPointer = null;
    }
  }

  canvas.addEventListener('pointerup', releasePointer);
  canvas.addEventListener('pointercancel', releasePointer);

  /* =========================================================
     8. INICIALIZACIÓN Y REGISTRO ARCADE
     ========================================================= */
  state.best = loadBestScore();
  updateHud();
  resizeCanvas();

  if (startBtn) {
    startBtn.addEventListener('click', startGame);
  }

  if (arcade) {
    arcade.bindSoundButton(soundBtn);
    arcade.register('ninja', {
      stop: stopGame,
      resize: resizeCanvas,
    });
  } else if (soundBtn) {
    soundBtn.addEventListener('click', () => {
      localSoundEnabled = !localSoundEnabled;
      soundBtn.setAttribute('aria-pressed', String(localSoundEnabled));
      soundBtn.innerHTML = localSoundEnabled
        ? '<i class="bi bi-volume-up-fill me-1" aria-hidden="true"></i>Sonido'
        : '<i class="bi bi-volume-mute-fill me-1" aria-hidden="true"></i>Mudo';
    });
  }
})();
