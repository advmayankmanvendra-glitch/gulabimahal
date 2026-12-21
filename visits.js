/* Visitor count in the GI CRM (Website Visitors, POST /api/public/page-view and /still-here).
   OFF until the CRM keeps each website's numbers apart and lists this site's origin (see README).
   No cookie and nothing personal: the CRM receives the page path, the referring host and campaign tags. */
(function () {
  var ON = false, API = 'https://api.gi24x7.in', SITE = 'gulabimahal';
  try { if (/[?&]gm_internal=1\b/.test(location.search)) localStorage.setItem('gmInternal', '1'); } catch (e) {}
  var internal = false; try { internal = localStorage.getItem('gmInternal') === '1'; } catch (e) {}
  if (!ON || internal || navigator.webdriver || /^(localhost|127\.)/.test(location.hostname)) return;
  var q = new URLSearchParams(location.search), ref = '';
  try { var r = document.referrer && new URL(document.referrer); if (r && r.host !== location.host) ref = r.host; } catch (e) {}
  var post = function (path, body) {
    try { fetch(API + path, { method: 'POST', mode: 'cors', credentials: 'omit', keepalive: true, headers: { 'Content-Type': 'text/plain' }, body: body ? JSON.stringify(body) : '' }).catch(function () {}); } catch (e) {}
  };
  var sent = false, send = function () {
    if (sent || document.visibilityState !== 'visible') return; sent = true;
    post('/api/public/page-view', { site: SITE, page: location.pathname || '/', referrer_host: ref,
      utm_source: q.get('utm_source') || '', utm_medium: q.get('utm_medium') || '', utm_campaign: q.get('utm_campaign') || '' });
  };
  send(); document.addEventListener('visibilitychange', send);
  setInterval(function () { if (sent && document.visibilityState === 'visible') post('/api/public/still-here', { site: SITE }); }, 60000);
})();
