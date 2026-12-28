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
  document.title = `${cfg.name}: 60 Second Quiz`;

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

  /* Meta pixel (js/track.js). Never pass answers or contact details here. */
  function track(name) {
    if (window.cortexTrack) window.cortexTrack(name, { content_name: 'quiz' });
  }

  /* Which ad sent them, so every lead traces back to a campaign. */
  const source = {};
  ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content'].forEach(k => {
    const v = params.get(k);
    if (v) source[k] = v.slice(0, 120);
  });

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
    log('view', { step: 0, source });
    const node = el(`<div>
      <div class="kicker">${cfg.landing.kicker || ''}</div>
      <h1 class="headline">${cfg.landing.headline}</h1>
      <p class="promise">${cfg.landing.promise}</p>
      <button class="btn" id="start">${cfg.landing.cta}</button>
    </div>`);
    node.querySelector('#start').addEventListener('click', () => {
      log('start');
      track('QuizStart');
      step = 0;
      renderStep();
    });
    show(node);
  }

  function renderStep() {
    const { q, v } = assigned[step];
    log('step_view', { step: step + 1, qid: q.id, variant: v.id });

    if (v.type === 'email') return renderEmail(q, v);
    if (v.type === 'contact') return renderContact(q, v);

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

  /* Name, business, email, optional phone. Saves the lead AND emails it to a person. */
  function renderContact(q, v) {
    const node = el(`<div>
      ${progressHTML(step + 1)}
      <h2 class="question">${v.text}</h2>
      <form novalidate>
        ${v.fields.map(f => `<label class="field"><span>${f.label}</span>
          <input class="email-input" name="${f.name}" type="${f.type}" autocomplete="${f.autocomplete}" maxlength="160"${f.required ? ' required' : ''}></label>`).join('')}
        <p class="consent">${v.consent || ''}</p>
        <div class="email-error" role="alert"></div>
        <button class="btn" type="submit">${v.button || 'Continue'}</button>
      </form>
    </div>`);
    const form = node.querySelector('form');
    const err = node.querySelector('.email-error');
    const btn = node.querySelector('.btn');
    const fail = (msg, name) => {
      err.textContent = msg; err.style.display = 'block';
      if (name) form.elements[name].focus();
    };

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (btn.disabled) return;
      err.style.display = 'none';
      const d = {};
      v.fields.forEach(f => { d[f.name] = form.elements[f.name].value.trim(); });
      const missing = v.fields.find(f => f.required && !d[f.name]);
      if (missing) return fail(`Please add your ${missing.label.toLowerCase()}.`, missing.name);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(d.email)) return fail('That email does not look right.', 'email');
      if (d.phone && d.phone.replace(/\D/g, '').length < 10) return fail('That phone number looks too short.', 'phone');

      btn.disabled = true;
      btn.textContent = 'Sending';
      const [saved, mailed] = await Promise.all([saveLead(d), mailLead(d)]);
      if (!saved && !mailed) {
        btn.disabled = false;
        btn.textContent = v.button || 'Continue';
        return fail(`That did not send. Try again, or email ${cfg.notify.contact}.`);
      }
      log('answer', { step: step + 1, qid: q.id, variant: v.id, option: 'contact_submitted' });
      track('Lead');
      next();
    });
    show(node);
  }

  function timed(url, opts) {
    const c = new AbortController();
    const timer = setTimeout(() => c.abort(), 10000);
    return fetch(url, { ...opts, signal: c.signal }).finally(() => clearTimeout(timer));
  }

  async function saveLead(d) {
    try {
      const res = await timed(endpoint, { method: 'POST', body: JSON.stringify({
        ts: new Date().toISOString(), brand, sid, event: 'lead', ...d, answers, intent, source }) });
      return res.ok;
    } catch (e) { return false; }
  }

  async function mailLead(d) {
    if (!cfg.notify) return false;
    const plain = {};
    assigned.forEach(({ q, v }) => {
      const o = (v.options || []).find(x => x.id === answers[q.id]);
      if (o) plain[v.text] = o.label;
    });
    try {
      const res = await timed(cfg.notify.url, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          _subject: `New Cortex quiz lead from ${d.business}`, _cc: cfg.notify.cc,
          ...d, phone: d.phone || 'Not given', ...plain,
          fit: intent >= cfg.branch.minIntent ? 'Strong, was offered the call' : 'Early, was promised an email', ...source }) });
      const j = await res.json();
      return j.success === 'true' || j.success === true;
    } catch (e) { return false; }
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
    track('QuizComplete');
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
