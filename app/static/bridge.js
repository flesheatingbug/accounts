/* Phone-only mode of the Android app: route same-origin fetch() calls to the Python backend embedded
   in the app (window.AccountsLocal). Does nothing in a normal browser or in server mode. */
(function () {
  if (!window.AccountsLocal) return;
  const pending = {};
  let seq = 0;
  const NULL_BODY = [101, 204, 205, 304];

  function b64ToBytes(b64) {
    const bin = atob(b64), out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function blobToB64(blob) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).split(',')[1] || '');
      r.onerror = () => reject(r.error);
      r.readAsDataURL(blob);
    });
  }

  // called from Java: first call carries status + headers, later calls carry body chunks
  window.__alChunk = function (id, status, headersJson, b64, done) {
    const p = pending[id];
    if (!p) return;
    if (!p.started) {
      p.started = true;
      const headers = JSON.parse(headersJson || '{}');
      p.resolve(new Response(NULL_BODY.includes(status) ? null : p.stream, { status, headers }));
    }
    if (b64 && !NULL_BODY.includes(status)) p.ctrl.enqueue(b64ToBytes(b64));
    if (done) {
      try { p.ctrl.close(); } catch (e) { /* already closed */ }
      delete pending[id];
    }
  };
  window.__alError = function (id, message) {
    const p = pending[id];
    if (!p) return;
    delete pending[id];
    if (p.started) { try { p.ctrl.error(new Error(message)); } catch (e) { } } else p.reject(new TypeError(message));
  };

  const realFetch = window.fetch.bind(window);
  window.fetch = async function (input, init) {
    init = init || {};
    const url = new URL(typeof input === 'string' ? input : input.url, location.href);
    if (url.origin !== location.origin) return realFetch(input, init);
    const method = (init.method || (typeof input !== 'string' && input.method) || 'GET').toUpperCase();
    const headers = {};
    new Headers(init.headers || {}).forEach((v, k) => { headers[k] = v; });
    let kind = 'none', payload = '';
    if (init.body instanceof FormData) {
      kind = 'form';
      const fields = {};
      for (const [k, v] of init.body.entries()) {
        fields[k] = v instanceof Blob ? { filename: v.name || 'file', b64: await blobToB64(v) } : String(v);
      }
      payload = JSON.stringify(fields);
    } else if (init.body != null) {
      kind = 'text';
      payload = String(init.body);
    }
    const id = ++seq;
    return new Promise((resolve, reject) => {
      const p = pending[id] = { resolve, reject, started: false };
      p.stream = new ReadableStream({ start(c) { p.ctrl = c; } });
      window.AccountsLocal.request(id, method, url.pathname + url.search, JSON.stringify(headers), kind, payload);
    });
  };
})();
