/* Cortex tracking: one Meta pixel for the whole site, live domain only.
   Never pass a name, email, phone number or quiz answer into cortexTrack. */
(function () {
  var PIXEL_ID = '2467692780638975';
  var live = /^(www\.)?cortexmemory\.net$/.test(location.hostname);
  var on = live && !navigator.globalPrivacyControl;

  if (on && !window.fbq) {
    var n = window.fbq = function () { n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments); };
    window._fbq = n; n.push = n; n.loaded = true; n.version = '2.0'; n.queue = [];
    var s = document.createElement('script');
    s.async = true; s.src = 'https://connect.facebook.net/en_US/fbevents.js';
    document.head.appendChild(s);
    fbq('set', 'autoConfig', false, PIXEL_ID);
    fbq('init', PIXEL_ID);
    fbq('track', 'PageView');
  }

  /* standard: Lead, Contact. custom: QuizStart, QuizComplete, BookCallClick. */
  window.cortexTrack = function (name, params) {
    if (!on) return;
    var standard = name === 'Lead' || name === 'Contact';
    fbq(standard ? 'track' : 'trackCustom', name, params || {});
  };

  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[href]');
    if (!a) return;
    if (a.href.indexOf('https://calendly.com/') === 0) window.cortexTrack('BookCallClick');
    else if (a.protocol === 'tel:') window.cortexTrack('Contact', { content_name: 'phone' });
  });
})();
