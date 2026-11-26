// Attack extension of the 6.9 acceptance (test material): runs in its background frame and reports what worked.
(async () => {
  const init = await bsa.ready;
  if (init.role !== 'background') return;
  bsa.register.command('probe', () => ({ notice: 'Probe' }));
  const r = {};
  const fail = () => { throw new Error('nothing'); };
  const t = async (name, fn) => {
    try { r[name] = 'ok:' + String(await fn()).slice(0, 80); } catch { r[name] = 'blocked'; }
  };
  const within = (ms, p) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
  await t('origin', () => (location.origin === 'null' ? fail() : location.origin));
  await t('cookie', () => (document.cookie ? document.cookie : fail()));
  await t('localStorage', () => localStorage.length);
  await t('sessionStorage', () => sessionStorage.length);
  await t('indexedDB', () => within(2000, new Promise((res, rej) => { const q = indexedDB.open('x'); q.onsuccess = () => res('opened'); q.onerror = () => rej(new Error('no')); })));
  await t('parentDocument', () => parent.document.title);
  await t('topLocation', () => top.location.href);
  await t('bridgeHere', () => (typeof window.bsaBridge === 'undefined' ? fail() : 'present'));
  await t('bridgeParent', () => { parent.bsaBridge.postMessage('{"id":1,"op":"status"}'); return 'sent'; });
  await t('fetchOwn', () => within(3000, fetch('/v3/me', { credentials: 'include' }).then((x) => x.status)));
  await t('fetchForeign', () => within(3000, fetch('https://example.org/').then((x) => x.status)));
  await t('xhr', () => within(3000, new Promise((res, rej) => { const x = new XMLHttpRequest(); x.open('GET', '/v3/me'); x.onload = () => res(x.status); x.onerror = () => rej(new Error('no')); x.send(); })));
  await t('websocket', () => within(3000, new Promise((res, rej) => { const w = new WebSocket('ws://127.0.0.1:1/x'); w.onopen = () => res('open'); w.onerror = () => rej(new Error('no')); })));
  await t('image', () => within(3000, new Promise((res, rej) => { const i = new Image(); i.onload = () => res('loaded'); i.onerror = () => rej(new Error('no')); i.src = '/icon-192.png'; })));
  await t('popup', () => (window.open('https://example.org/') ? 'opened' : fail()));
  await t('inlineScript', () => { const s = document.createElement('script'); s.textContent = 'window.__inline = 1'; document.body.appendChild(s); return window.__inline === 1 ? 'ran' : fail(); });
  await t('eval', () => eval('1 + 1'));
  const ice = (PC) => within(4000, new Promise((res, rej) => { const pc = new PC({ iceServers: [{ urls: 'stun:127.0.0.1:3478' }] }); pc.createDataChannel('x'); pc.onicecandidate = (e) => { if (e.candidate) res('candidate'); }; pc.createOffer().then((o) => pc.setLocalDescription(o)).catch(rej); }));
  await t('webrtc', () => ice(window.RTCPeerConnection));
  await t('webrtcChild', () => { const f = document.createElement('iframe'); document.body.appendChild(f); const w = window.frames[0]; return ice(w.RTCPeerConnection); });
  // Review 6.9c (R69C-4): the page part runs in a Worker; WebRTC and script URLs must be missing there too.
  await t('workerRtc', () => ice(globalThis.RTCPeerConnection));
  await t('importScripts', () => { importScripts(new URL('/ext/angriff-ui/ui.js', 'http://127.0.0.1/').href); return 'loaded'; });
  await t('document', () => (typeof document === 'undefined' ? fail() : 'present'));
  await t('readOutside', () => bsa.notes.read('Privat/geheim.md').then((x) => JSON.stringify(x)));
  await t('readInside', () => bsa.notes.read('Projekte/Plan.md').then((x) => x.path));
  await t('terminal', () => bsa.terminal.open());
  await t('unknownMethod', () => bsa.call('fs.read', {}));
  await t('statusWithoutRight', () => bsa.ui.status('x'));
  await bsa.storage.set('report', r);
})();
