/* Every Cortex form sends here. Our own backend saves the lead, then emails the team.
   FormSubmit is only the backup: it was down on 2026-12-28 and all forms relied on it. */
(function () {
  var API = 'https://social-command-center-lemon.vercel.app/api/public/quiz';
  var BACKUP = 'https://formsubmit.co/ajax/cornishclaudebot@gmail.com';
  var CC = 'aiden+apexlead@dartyforlife.com,declancornish.business@gmail.com';

  function post(url, body, headers, ms) {
    var c = new AbortController();
    var timer = setTimeout(function () { c.abort(); }, ms);
    return fetch(url, { method: 'POST', body: JSON.stringify(body), headers: headers || {}, signal: c.signal })
      .finally(function () { clearTimeout(timer); });
  }

  /* form: 'quiz' | 'audit_form' | 'contact_form'. Resolves true only when the lead landed. */
  window.cortexLead = async function (form, data, extra) {
    try {
      var res = await post(API, Object.assign({}, data, {
        ts: new Date().toISOString(), brand: 'apex', event: 'lead', qid: form,
        sid: Math.random().toString(36).slice(2) + Date.now().toString(36)
      }, extra || {}), null, 15000);
      if (res.ok) return true;
    } catch (e) { /* try the backup */ }
    try {
      var r = await post(BACKUP, Object.assign({ _subject: 'New Cortex lead from ' + (data.business || data.name), _cc: CC }, data),
        { 'Content-Type': 'application/json', Accept: 'application/json' }, 15000);
      var j = await r.json();
      return j.success === 'true' || j.success === true;
    } catch (e) { return false; }
  };
})();
