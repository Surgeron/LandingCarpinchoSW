(() => {
  'use strict';

  const registry = Object.create(null);
  const soundButtons = new Set();
  let activeKey = 'ninja';
  let soundEnabled = true;
  let audioCtx = null;

  const tabButtons = Array.from(document.querySelectorAll('[data-arcade-tab]'));
  const panes = Array.from(document.querySelectorAll('[data-arcade-pane]'));

  function ensureAudioContext() {
    if (!soundEnabled) {
      return null;
    }
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) {
        return null;
      }
      if (!audioCtx) {
        audioCtx = new AudioCtx();
      }
      if (audioCtx.state === 'suspended') {
        audioCtx.resume();
      }
      return audioCtx;
    } catch {
      return null;
    }
  }

  function playTone(freqStart, freqEnd, duration, type = 'triangle', gainPeak = 0.08, delay = 0) {
    const ac = ensureAudioContext();
    if (!ac) {
      return;
    }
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
      // Sin audio disponible
    }
  }

  function syncSoundButtons() {
    soundButtons.forEach((btn) => {
      btn.setAttribute('aria-pressed', String(soundEnabled));
      btn.innerHTML = soundEnabled
        ? '<i class="bi bi-volume-up-fill me-1" aria-hidden="true"></i>Sonido'
        : '<i class="bi bi-volume-mute-fill me-1" aria-hidden="true"></i>Mudo';
    });
  }

  function toggleSound() {
    soundEnabled = !soundEnabled;
    if (soundEnabled) {
      ensureAudioContext();
    }
    syncSoundButtons();
    return soundEnabled;
  }

  function bindSoundButton(btn) {
    if (!btn || soundButtons.has(btn)) {
      return;
    }
    soundButtons.add(btn);
    syncSoundButtons();
    btn.addEventListener('click', toggleSound);
  }

  function switchGame(nextKey) {
    if (!nextKey || nextKey === activeKey) {
      return;
    }
    const prevModule = registry[activeKey];
    if (prevModule && typeof prevModule.stop === 'function') {
      prevModule.stop();
    }

    activeKey = nextKey;

    tabButtons.forEach((btn) => {
      const isSelected = btn.getAttribute('data-arcade-tab') === activeKey;
      btn.classList.toggle('is-active', isSelected);
      btn.setAttribute('aria-selected', String(isSelected));
    });

    panes.forEach((pane) => {
      const isTarget = pane.getAttribute('data-arcade-pane') === activeKey;
      pane.classList.toggle('d-none', !isTarget);
    });

    const nextModule = registry[activeKey];
    if (nextModule && typeof nextModule.resize === 'function') {
      window.requestAnimationFrame(() => nextModule.resize());
    }
  }

  tabButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      switchGame(btn.getAttribute('data-arcade-tab'));
    });
  });

  window.NexoArcade = {
    register(key, handlers) {
      registry[key] = handlers || {};
      if (key === activeKey && handlers && typeof handlers.resize === 'function') {
        window.requestAnimationFrame(() => handlers.resize());
      }
    },
    switchGame,
    isActive(key) {
      return activeKey === key;
    },
    isSoundEnabled() {
      return soundEnabled;
    },
    toggleSound,
    bindSoundButton,
    ensureAudioContext,
    playTone,
  };
})();
