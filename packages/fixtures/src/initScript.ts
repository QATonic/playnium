/**
 * Browser-side instrumentation injected via `context.addInitScript`.
 *
 * Installs `window.__playnium` with:
 *   - in-flight tracking for fetch/XHR (for `appIdle`)
 *   - a DOM mutation counter (for `safeClick` dead-click detection)
 *   - a navigation counter
 *
 * Kept as a plain string so it has no imports and survives bundling unchanged.
 *
 * It runs in the page's main world, next to code we do not control (docs/security.md,
 * T-1 and T-3), so:
 *   - all state lives in this closure; the exposed object is frozen and holds functions
 *     plus the contract version `__v`
 *   - only request URLs are kept, cut at the first `?` or `#`; nothing else about a
 *     request is read
 *   - `window.fetch` is an accessor, so a `fetch` the app assigns later is tracked too
 *   - a `window.__playnium` that is not ours is left alone: warn once, install nothing
 */
export const PLAYNIUM_CONTRACT_VERSION = 1;

export const PLAYNIUM_INIT_SCRIPT = String.raw`
(() => {
  const existing = window.__playnium;
  if (existing !== undefined && existing !== null) {
    // Ours already (script injected twice) is a silent no-op.
    if (existing.__v !== ${PLAYNIUM_CONTRACT_VERSION}) {
      console.warn('[playnium] window.__playnium already exists and is not Playnium\'s; instrumentation was not installed. appIdle and safeClick will not wait on this page.');
    }
    return;
  }

  const inflight = new Map();   // id -> { url, startedAt }
  let nextId = 1;
  let lastActivity = performance.now();
  let mutations = 0;
  let navigations = 0;
  let ignore = [];              // compiled RegExps, set by the fixture
  let longLivedMs = 15000;      // requests older than this are treated as background

  // Query strings and fragments carry tokens and ids; the path is enough to tell the
  // user which request is still pending.
  const strip = (url) => {
    const s = String(url);
    const cut = s.search(/[?#]/);
    return cut === -1 ? s : s.slice(0, cut);
  };

  const track = (rawUrl) => {
    const url = strip(rawUrl);
    for (const re of ignore) if (re.test(url)) return null;
    const id = nextId++;
    inflight.set(id, { url, startedAt: performance.now() });
    lastActivity = performance.now();
    return id;
  };
  const done = (id) => {
    if (id == null) return;
    inflight.delete(id);
    lastActivity = performance.now();
  };

  // fetch — exposed through an accessor. Wrapping once at startup loses every request
  // made after the app assigns its own window.fetch, so the setter wraps whatever is
  // assigned. A wrapper counts a request only while its target is the current fetch:
  // when the app's replacement delegates to the wrapper it saw before, the outer wrapper
  // counts and the older one passes through, so a request is never counted twice.
  let current = window.fetch;
  const targets = new WeakMap();   // our wrapper -> the function it wraps
  const wrap = (target) => {
    const wrapper = function (input) {
      if (target !== current) return target.apply(this, arguments);
      const id = track(input && typeof input === 'object' && 'url' in input ? input.url : input);
      let result;
      try { result = target.apply(this, arguments); } catch (err) { done(id); throw err; }
      if (!result || typeof result.then !== 'function') { done(id); return result; }
      return result.then(
        (res) => { done(id); return res; },
        (err) => { done(id); throw err; }
      );
    };
    targets.set(wrapper, target);
    return wrapper;
  };
  let exposed = typeof current === 'function' ? wrap(current) : current;
  try {
    Object.defineProperty(window, 'fetch', {
      configurable: true,
      enumerable: true,
      get() { return exposed; },
      set(value) {
        if (value === exposed) return;
        if (targets.has(value)) {
          // The app is restoring a fetch it read from us earlier; reuse that wrapper.
          current = targets.get(value);
          exposed = value;
        } else {
          current = value;
          exposed = typeof value === 'function' ? wrap(value) : value;
        }
      },
    });
  } catch {
    // window.fetch could not be redefined; fall back to wrapping it once.
    if (typeof exposed === 'function') window.fetch = exposed;
  }

  // XHR — the URL is remembered here, not on the app's object.
  const XHR = window.XMLHttpRequest;
  if (XHR) {
    const urls = new WeakMap();
    const open = XHR.prototype.open;
    const send = XHR.prototype.send;
    XHR.prototype.open = function (method, url) {
      urls.set(this, url);
      return open.apply(this, arguments);
    };
    XHR.prototype.send = function () {
      const id = track(urls.get(this) || '');
      const finish = () => done(id);
      this.addEventListener('loadend', finish, { once: true });
      return send.apply(this, arguments);
    };
  }

  // DOM mutations — counted, not stored, so this stays cheap on large pages.
  const startObserver = () => {
    try {
      const mo = new MutationObserver((records) => {
        // Attribute flips on <html>/<body> (theme classes, hydration flags) are
        // framework housekeeping, not a reaction to the user. Ignore them.
        let n = 0;
        for (const r of records) {
          if (r.type === 'attributes' && (r.target === document.documentElement || r.target === document.body)) continue;
          n++;
        }
        if (!n) return;
        mutations += n;
        lastActivity = performance.now();
      });
      mo.observe(document.documentElement, {
        subtree: true, childList: true, attributes: true, characterData: true,
      });
    } catch {}
  };
  if (document.documentElement) startObserver();
  else document.addEventListener('DOMContentLoaded', startObserver, { once: true });

  // Navigations (SPA pushState/replaceState + popstate)
  const bump = () => { navigations++; lastActivity = performance.now(); };
  const ps = history.pushState, rs = history.replaceState;
  history.pushState = function () { bump(); return ps.apply(this, arguments); };
  history.replaceState = function () { bump(); return rs.apply(this, arguments); };
  window.addEventListener('popstate', bump);

  window.__playnium = Object.freeze({
    __v: ${PLAYNIUM_CONTRACT_VERSION},
    setIgnore(patterns) {
      const compiled = [];
      for (const src of Array.isArray(patterns) ? patterns : []) {
        try { compiled.push(new RegExp(String(src))); } catch {}
      }
      ignore = compiled;
    },
    setLongLived(ms) { if (typeof ms === 'number' && ms >= 0) longLivedMs = ms; },
    pending() {
      const now = performance.now();
      const live = [];
      for (const [, v] of inflight) {
        if (now - v.startedAt < longLivedMs) live.push(v.url);
      }
      return live;
    },
    quietFor() { return performance.now() - lastActivity; },
    counters() {
      return { mutations, navigations, href: location.href };
    },
  });
})();
`;
