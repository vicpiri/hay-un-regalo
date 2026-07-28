/* "Hay un regalo para ti" — lógica del juego.
   El contenido de cada etapa viaja cifrado (AES-GCM); la respuesta correcta
   de cada prueba es la única llave capaz de abrir la siguiente. */

(() => {
  'use strict';

  // --- modo prueba: añade ?abracadabra a la URL para esperas de 15 s ---
  const TEST = location.search.includes('abracadabra');
  const WAIT_MS = TEST ? 15 * 1000 : 24 * 60 * 60 * 1000;
  const TRIP_DATE = new Date(2026, 7, 21, 0, 0, 0); // 21 de agosto de 2026

  // ---------- utilidades ----------
  const $ = id => document.getElementById(id);
  const norm = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toUpperCase().replace(/[^A-Z0-9]/g, '');
  const b64ToU8 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const enc = new TextEncoder();

  async function openBlob(passphrase, blob) {
    const keyMat = await crypto.subtle.importKey('raw', enc.encode(norm(passphrase)), 'PBKDF2', false, ['deriveKey']);
    const key = await crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: b64ToU8(blob.s), iterations: 150000, hash: 'SHA-256' },
      keyMat, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64ToU8(blob.i) }, key, b64ToU8(blob.c));
    return JSON.parse(new TextDecoder().decode(pt));
  }

  // ---------- almacenamiento ofuscado ----------
  const SKEY = '_gr_st';
  const XK = 'lunaDeAgosto';
  const xor = bytes => bytes.map((b, i) => b ^ XK.charCodeAt(i % XK.length));
  const save = st => {
    const bytes = xor(Array.from(enc.encode(JSON.stringify(st))));
    localStorage.setItem(SKEY, btoa(String.fromCharCode(...bytes)));
  };
  const load = () => {
    try {
      const raw = localStorage.getItem(SKEY);
      if (!raw) return null;
      const bytes = xor(Array.from(atob(raw), c => c.charCodeAt(0)));
      return JSON.parse(new TextDecoder().decode(new Uint8Array(bytes)));
    } catch { return null; }
  };

  // state = { s: 1 (empezado), a: [respuestas resueltas], u: [ts desbloqueo cofre 2, cofre 3] }
  let state = load() || { s: 0, a: [], u: [] };
  let contents = [];       // contenido descifrado de cada blob resuelto
  let currentPuzzle = null;
  let tickInterval = null;

  // ---------- pantallas ----------
  const screens = ['screen-intro', 'screen-game', 'screen-timer', 'screen-final'];
  function show(id) {
    screens.forEach(s => $(s).classList.toggle('hidden', s !== id));
  }

  // ---------- cabecera: cofres y puntos ----------
  function renderHeader() {
    const solved = state.a.length;
    const opened = contents.filter(c => c.reveal).length;
    const chests = $('chests');
    chests.innerHTML = '';
    for (let g = 0; g < 3; g++) {
      const el = document.createElement('span');
      const isOpen = g < opened;
      el.textContent = isOpen ? ['🏨', '🎢', '🦁'][g] : '🎁';
      el.className = 'chest' + (isOpen ? ' open' : (g === opened ? ' current' : ''));
      if (isOpen) {
        el.title = 'Volver a ver';
        el.onclick = () => showReveal(contents.filter(c => c.reveal)[g].reveal, false);
      }
      chests.appendChild(el);
    }
    const dots = $('dots');
    dots.innerHTML = '';
    for (let i = 0; i < 9; i++) {
      if (i === 3 || i === 6) {
        const sep = document.createElement('span');
        sep.className = 'dot sep';
        dots.appendChild(sep);
      }
      const d = document.createElement('span');
      d.className = 'dot' + (i < solved ? ' done' : '');
      dots.appendChild(d);
    }
  }

  // ---------- tarjeta de prueba ----------
  function renderPuzzle(p) {
    currentPuzzle = p;
    const stage = Math.floor(state.a.length / 3) + 1;
    const inStage = (state.a.length % 3) + 1;
    $('p-eyebrow').textContent = `Cofre ${stage} · Prueba ${inStage} de 3`;
    $('p-title').textContent = `${p.n} · ${p.title}`;
    $('p-body').innerHTML = p.body;
    $('p-after').textContent = p.after || '';
    $('p-hint').textContent = p.hint || '';
    $('p-sos').textContent = p.sos || '';
    $('answer-input').placeholder = p.ph || 'Tu respuesta…';
    $('answer-input').value = '';
    $('feedback').textContent = '';
    document.querySelectorAll('.hint').forEach(d => d.removeAttribute('open'));

    const cbox = $('p-cipher');
    cbox.classList.toggle('hidden', !p.cipher);
    cbox.textContent = p.cipher || '';

    const mbox = $('p-morse');
    mbox.classList.toggle('hidden', !p.morse);
    $('morse-symbols').textContent = p.morse || '';

    renderHeader();
    show('screen-game');
  }

  // ---------- morse ----------
  let audioCtx = null;
  function playMorse(slow) {
    if (!currentPuzzle || !currentPuzzle.morse) return;
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const unit = slow ? 0.16 : 0.09;
    let t = audioCtx.currentTime + 0.15;
    for (const sym of currentPuzzle.morse) {
      if (sym === ' ') { t += unit * 2; continue; }
      const dur = sym === '-' ? unit * 3 : unit;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.frequency.value = 640;
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.35, t + 0.01);
      gain.gain.setValueAtTime(0.35, t + dur - 0.015);
      gain.gain.linearRampToValueAtTime(0.0001, t + dur);
      osc.start(t);
      osc.stop(t + dur);
      t += dur + unit;
    }
  }

  // ---------- confeti ----------
  function confetti() {
    const canvas = $('confetti');
    const ctx = canvas.getContext('2d');
    canvas.width = innerWidth;
    canvas.height = innerHeight;
    const colors = ['#e6c15c', '#f3dfa5', '#a63a55', '#9defb0', '#8ab8f0', '#f0f0f0'];
    const parts = Array.from({ length: 160 }, () => ({
      x: Math.random() * canvas.width,
      y: -20 - Math.random() * canvas.height * 0.5,
      w: 6 + Math.random() * 6,
      h: 8 + Math.random() * 8,
      vy: 2 + Math.random() * 3.5,
      vx: -1.5 + Math.random() * 3,
      rot: Math.random() * Math.PI,
      vr: -0.12 + Math.random() * 0.24,
      color: colors[Math.floor(Math.random() * colors.length)]
    }));
    const t0 = performance.now();
    (function frame(now) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      for (const p of parts) {
        p.x += p.vx; p.y += p.vy; p.rot += p.vr;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
      }
      if (now - t0 < 4200) requestAnimationFrame(frame);
      else ctx.clearRect(0, 0, canvas.width, canvas.height);
    })(t0);
  }

  // ---------- revelación ----------
  let afterReveal = null;
  function showReveal(r, celebrate) {
    $('r-icon').textContent = r.icon;
    $('r-title').textContent = r.title;
    $('r-body').innerHTML = r.html;
    $('reveal-overlay').classList.remove('hidden');
    if (celebrate) confetti();
  }
  $('btn-reveal-close').onclick = () => {
    $('reveal-overlay').classList.add('hidden');
    if (afterReveal) { const f = afterReveal; afterReveal = null; f(); }
  };

  // ---------- temporizador de 24 h ----------
  function fmt(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    const h = String(Math.floor(s / 3600)).padStart(2, '0');
    const m = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
    const ss = String(s % 60).padStart(2, '0');
    return `${h}:${m}:${ss}`;
  }
  function renderTimer(unlockTs) {
    show('screen-timer');
    clearInterval(tickInterval);
    const tick = () => {
      const left = unlockTs - Date.now();
      if (left <= 0) { clearInterval(tickInterval); renderAll(); return; }
      $('countdown').textContent = fmt(left);
    };
    tick();
    tickInterval = setInterval(tick, 500);
  }

  // ---------- pantalla final ----------
  function renderFinal() {
    show('screen-final');
    clearInterval(tickInterval);
    const tick = () => {
      const left = TRIP_DATE - Date.now();
      if (left <= 0) { $('trip-countdown').textContent = '¡Ya estamos ahí! 🧳'; return; }
      const d = Math.floor(left / 86400000);
      const h = Math.floor((left % 86400000) / 3600000);
      $('trip-countdown').textContent = d > 0 ? `${d} días y ${h} horas` : fmt(left);
    };
    tick();
    tickInterval = setInterval(tick, 30000);
    renderHeader();
  }
  $('btn-replay').onclick = () => {
    const rs = contents.filter(c => c.reveal).map(c => c.reveal);
    let i = 0;
    const next = () => { if (i < rs.length) { afterReveal = next; showReveal(rs[i++], false); } };
    next();
  };

  // ---------- decidir qué mostrar ----------
  function renderAll() {
    clearInterval(tickInterval);
    if (!state.s) { show('screen-intro'); return; }
    const solved = state.a.length;
    if (solved === 0) { renderPuzzle(GAME.first); return; }
    const last = contents[solved - 1];
    if (last.final) { renderFinal(); return; }
    if (last.reveal && last.reveal.timer) {
      const unlockTs = state.u[contents.filter(c => c.reveal).length - 1];
      if (unlockTs && Date.now() < unlockTs) { renderTimer(unlockTs); return; }
    }
    renderPuzzle(last.puzzle);
  }

  // ---------- comprobar respuesta ----------
  const WRONG = [
    'Mmm… no. Sigue intentándolo. 😏',
    'Frío, frío…',
    'Casi seguro que no es eso.',
    'El cofre ni se ha inmutado.',
    'Buen intento, pero no. 💪'
  ];
  let wrongCount = 0;
  let checking = false;

  $('answer-form').addEventListener('submit', async e => {
    e.preventDefault();
    if (checking) return;
    const val = $('answer-input').value;
    if (!norm(val)) return;
    checking = true;
    $('feedback').textContent = '…';
    $('feedback').classList.remove('ok');
    const idx = state.a.length;
    try {
      const content = await openBlob(val, GAME.blobs[idx]);
      // ¡correcta!
      wrongCount = 0;
      state.a.push(norm(val));
      contents.push(content);
      if (content.reveal && content.reveal.timer) state.u.push(Date.now() + WAIT_MS);
      save(state);
      $('feedback').textContent = '✓';
      $('feedback').classList.add('ok');
      if (content.reveal) {
        afterReveal = renderAll;
        showReveal(content.reveal, true);
      } else {
        setTimeout(renderAll, 350);
      }
    } catch {
      wrongCount++;
      $('feedback').textContent = WRONG[Math.min(wrongCount - 1, WRONG.length - 1) % WRONG.length];
      $('puzzle-card').classList.remove('shake');
      void $('puzzle-card').offsetWidth;
      $('puzzle-card').classList.add('shake');
    }
    checking = false;
  });

  // ---------- morse: botones ----------
  $('btn-morse').onclick = () => playMorse(false);
  $('btn-morse-slow').onclick = () => playMorse(true);

  // ---------- intro ----------
  $('envelope').onclick = () => {
    const env = document.querySelector('.envelope');
    if (!env.classList.contains('open')) {
      env.classList.add('open');
      setTimeout(() => {
        $('envelope').classList.add('hidden');
        $('intro-text').classList.remove('hidden');
      }, 1500);
    }
  };
  $('btn-start').onclick = () => {
    state.s = 1;
    save(state);
    renderAll();
  };

  // ---------- arranque: reconstruir progreso ----------
  (async function init() {
    if (state.a.length) {
      try {
        for (let i = 0; i < state.a.length; i++) {
          contents.push(await openBlob(state.a[i], GAME.blobs[i]));
        }
      } catch {
        // progreso corrupto: empezar de cero
        state = { s: 0, a: [], u: [] };
        contents = [];
        save(state);
      }
    }
    renderAll();
  })();
})();
