/* Quiz Engine — config-driven, self-optimizing quiz funnel.
   One engine, every brand. Brand = ?brand=<name> -> configs/<name>.json */

(async function () {
  const app = document.getElementById('app');
  const params = new URLSearchParams(location.search);
  const brand = (params.get('brand') || 'apex').replace(/[^a-z0-9_-]/gi, '');

  let cfg;
  try {
    cfg = await (await fetch(`configs/${brand}.json`, { cache: 'no-store' })).json();
  } catch (e) {
    app.innerHTML = '<div class="loading">Unknown brand config</div>';
    return;
  }

  /* ---------- theme ---------- */
  const t = cfg.theme || {};
  const root = document.documentElement.style;
  const vars = {
    '--bg': t.bg, '--card': t.card, '--text': t.text, '--muted': t.muted,
    '--accent': t.accent, '--accent2': t.accent2, '--font': t.font,
    '--heading-font': t.headingFont || t.font, '--radius': t.radius,
    '--heading-weight': t.headingWeight || '700'
  };
  for (const [k, v] of Object.entries(vars)) if (v) root.setProperty(k, v);
  if (t.googleFonts) {
    const l = document.createElement('link');
    l.rel = 'stylesheet'; l.href = t.googleFonts;
    document.head.appendChild(l);
  }
  document.title = `${cfg.name} — 60-Second Quiz`;

  /* ---------- session + variant assignment ---------- */
  const sidKey = `qe_sid_${brand}`;
  let sid = localStorage.getItem(sidKey);
  if (!sid) {
    sid = Math.random().toString(36).slice(2) + Date.now().toString(36);
    localStorage.setItem(sidKey, sid);
  }

  function hash(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }

  // Deterministic per-session variant pick among active variants (the A/B split).
  function pickVariant(q) {
    const active = q.variants.filter(v => v.active !== false);
    if (active.length === 1) return active[0];
    return active[hash(sid + ':' + q.id) % active.length];
  }

  /* ---------- event logging ---------- */
  const endpoint = cfg.endpoint || '/events';
  function log(event, data = {}) {
    const payload = JSON.stringify({
      ts: new Date().toISOString(), brand, sid, event, ...data
    });
    /* text/plain keeps this a CORS "simple request" (no preflight); the
       ingest route parses the body as text regardless of content type. */
    if (navigator.sendBeacon) {
      navigator.sendBeacon(endpoint, new Blob([payload], { type: 'text/plain;charset=UTF-8' }));
    } else {
      fetch(endpoint, { method: 'POST', body: payload, keepalive: true }).catch(() => {});
    }
  }

  /* ---------- state ---------- */
  const questions = cfg.questions;
  const total = questions.length;
  let step = -1;               // -1 = landing
  let intent = 0;
  const answers = {};
  const assigned = questions.map(q => ({ q, v: pickVariant(q) }));

  // Drop-off signal: if they leave mid-quiz, the last step_view without an answer is the leak.
  window.addEventListener('pagehide', () => {
    if (step >= 0 && step < total) log('abandon', { step: step + 1, qid: questions[step].id });
  });

  /* ---------- renderers ---------- */
  function el(html) {
    const d = document.createElement('div');
    d.innerHTML = html.trim();
    return d.firstChild;
  }

  function show(node) {
    app.innerHTML = '';
    node.classList.add('fade-in');
    app.appendChild(node);
  }

  function progressHTML(n) {
    const pct = Math.round((n / total) * 100);
    return `<div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
            <div class="step-count">${n} of ${total}</div>`;
  }

  function landing() {
    log('view', { step: 0 });
    const node = el(`<div>
      <div class="kicker">${cfg.landing.kicker || ''}</div>
      <h1 class="headline">${cfg.landing.headline}</h1>
      <p class="promise">${cfg.landing.promise}</p>
      <button class="btn" id="start">${cfg.landing.cta}</button>
    </div>`);
    node.querySelector('#start').addEventListener('click', () => {
      log('start');
      step = 0;
      renderStep();
    });
    show(node);
  }

  function renderStep() {
    const { q, v } = assigned[step];
    log('step_view', { step: step + 1, qid: q.id, variant: v.id });

    if (v.type === 'email') return renderEmail(q, v);

    const node = el(`<div>
      ${progressHTML(step + 1)}
      <h2 class="question">${v.text}</h2>
      <div class="options"></div>
    </div>`);
    const wrap = node.querySelector('.options');
    v.options.forEach(o => {
      const b = el(`<button class="option">${o.label}</button>`);
      b.addEventListener('click', () => {
        b.classList.add('picked');
        intent += o.intent || 0;
        answers[q.id] = o.id;
        log('answer', { step: step + 1, qid: q.id, variant: v.id, option: o.id, intent: o.intent || 0 });
        setTimeout(next, 180);
      });
      wrap.appendChild(b);
    });
    show(node);
  }

  function renderEmail(q, v) {
    const node = el(`<div>
      ${progressHTML(step + 1)}
      <h2 class="question">${v.text}</h2>
      <input class="email-input" type="email" inputmode="email" autocomplete="email" placeholder="${v.placeholder || 'you@email.com'}">
      <div class="email-error">That email does not look right.</div>
      <button class="btn">${v.button || 'Continue'}</button>
    </div>`);
    const input = node.querySelector('input');
    const err = node.querySelector('.email-error');
    node.querySelector('.btn').addEventListener('click', () => {
      const email = input.value.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { err.style.display = 'block'; return; }
      log('answer', { step: step + 1, qid: q.id, variant: v.id, option: 'email_submitted' });
      log('lead', { email, answers, intent });
      next();
    });
    show(node);
  }

  function next() {
    step++;
    if (step < total) return renderStep();
    renderResult();
  }

  function renderResult() {
    const high = intent >= (cfg.branch.minIntent || 999);
    const r = high ? cfg.branch.high : cfg.branch.default;
    log('complete', { intent, branch: high ? 'high' : 'default' });
    const node = el(`<div>
      <h2 class="result-title">${r.title}</h2>
      <p class="result-body">${r.body}</p>
      <a class="btn" style="display:block;text-align:center;text-decoration:none" href="${r.url}" id="result-cta">${r.cta}</a>
      <div class="fine">${cfg.name}</div>
    </div>`);
    node.querySelector('#result-cta').addEventListener('click', () => {
      log('cta_click', { branch: high ? 'high' : 'default' });
    });
    show(node);
  }

  landing();
})();
