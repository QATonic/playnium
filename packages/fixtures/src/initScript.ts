/**
 * Browser-side instrumentation injected via `context.addInitScript`.
 *
 * Installs `window.__playnium` with:
 *   - in-flight tracking for fetch/XHR (for `appIdle`)
 *   - a DOM mutation counter (for `safeClick` dead-click detection)
 *   - a navigation counter
 *
 * Kept as a plain string so it has no imports and survives bundling unchanged.
 * It is idempotent: re-injection on the same window is a no-op.
 */
export const PLAYNIUM_INIT_SCRIPT = String.raw`
(() => {
  if (window.__playnium) return;
  const state = {
    inflight: new Map(),     // id -> { url, startedAt }
    nextId: 1,
    lastActivity: performance.now(),
    mutations: 0,
    navigations: 0,
    ignore: [],              // RegExp sources, set by the fixture
    longLivedMs: 15000,      // requests older than this are treated as background
  };

  const ignored = (url) => {
    try {
      return state.ignore.some((src) => new RegExp(src).test(String(url)));
    } catch { return false; }
  };

  const track = (url) => {
    if (ignored(url)) return null;
    const id = state.nextId++;
    state.inflight.set(id, { url: String(url), startedAt: performance.now() });
    state.lastActivity = performance.now();
    return id;
  };
  const done = (id) => {
    if (id == null) return;
    state.inflight.delete(id);
    state.lastActivity = performance.now();
  };

  // fetch
  const origFetch = window.fetch;
  if (origFetch) {
    window.fetch = function (input, init) {
      const url = typeof input === 'string' ? input : (input && input.url) || '';
      const id = track(url);
      return origFetch.apply(this, arguments).then(
        (res) => { done(id); return res; },
        (err) => { done(id); throw err; }
      );
    };
  }

  // XHR
  const XHR = window.XMLHttpRequest;
  if (XHR) {
    const open = XHR.prototype.open;
    const send = XHR.prototype.send;
    XHR.prototype.open = function (method, url) {
      this.__playniumUrl = url;
      return open.apply(this, arguments);
    };
    XHR.prototype.send = function () {
      const id = track(this.__playniumUrl || '');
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
        state.mutations += n;
        state.lastActivity = performance.now();
      });
      mo.observe(document.documentElement, {
        subtree: true, childList: true, attributes: true, characterData: true,
      });
    } catch {}
  };
  if (document.documentElement) startObserver();
  else document.addEventListener('DOMContentLoaded', startObserver, { once: true });

  // Navigations (SPA pushState/replaceState + popstate)
  const bump = () => { state.navigations++; state.lastActivity = performance.now(); };
  const ps = history.pushState, rs = history.replaceState;
  history.pushState = function () { bump(); return ps.apply(this, arguments); };
  history.replaceState = function () { bump(); return rs.apply(this, arguments); };
  window.addEventListener('popstate', bump);

  window.__playnium = {
    setIgnore(patterns) { state.ignore = patterns || []; },
    setLongLived(ms) { state.longLivedMs = ms; },
    pending() {
      const now = performance.now();
      const live = [];
      for (const [, v] of state.inflight) {
        if (now - v.startedAt < state.longLivedMs) live.push(v.url);
      }
      return live;
    },
    quietFor() { return performance.now() - state.lastActivity; },
    counters() {
      return { mutations: state.mutations, navigations: state.navigations, href: location.href };
    },
  };
})();
`;
