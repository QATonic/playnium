/**
 * Browser-side instrumentation injected via `context.addInitScript`.
 *
 * Installs `window.__playnium` with:
 *   - in-flight tracking for fetch/XHR (for `appIdle`)
 *   - a DOM mutation counter (for `safeClick` dead-click detection)
 *   - a navigation counter
 *   - a record of which nodes have click-type listeners, and `handled(el)` (for `safeClick`)
 *   - open EventSource/WebSocket URLs and recent mutation counts, for `appIdle`'s timeout
 *     message (counted only: appIdle never waits on streams)
 *
 * Kept as a plain string so it has no imports and survives bundling unchanged.
 *
 * It runs in the page's main world, next to code we do not control (docs/security.md,
 * T-1 and T-3), so:
 *   - all state lives in this closure; the exposed object is frozen and holds functions
 *     plus the contract version `__v`
 *   - only request URLs are kept, cut at the first `?` or `#`; nothing else about a
 *     request is read
 *   - `window.fetch` is an accessor, so calls through a `fetch` the app assigns later
 *     are tracked too
 *   - a `window.__playnium` that is not ours is left alone: warn once, install nothing
 */
import { CLICK_TYPES, HANDLED_RULE } from './handledRule.js';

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
  let ignoreSources = [];       // the same patterns as the user wrote them, for diagnostics
  let longLivedMs = 15000;      // requests older than this are treated as background

  // Query strings and fragments carry tokens and ids; the path is enough to tell the
  // user which request is still pending.
  const strip = (url) => {
    const s = String(url);
    const cut = s.search(/[?#]/);
    // user:password@ in the authority is dropped as well (XHR accepts such URLs).
    return (cut === -1 ? s : s.slice(0, cut)).replace(/^([a-z][a-z0-9+.-]*:)?\/\/[^\/@]*@/i, '$1//');
  };

  const track = (rawUrl) => {
    const url = strip(rawUrl);
    if (ignored(url)) return null;
    const id = nextId++;
    inflight.set(id, { url, startedAt: performance.now() });
    lastActivity = performance.now();
    return id;
  };
  const dropped = new Set();    // ids removed by setIgnore while still in flight
  const done = (id) => {
    if (id == null) return;
    // A request dropped by a later ignore pattern is background work: its end is not
    // activity, so it must not restart the quiet window.
    if (dropped.delete(id)) return;
    inflight.delete(id);
    lastActivity = performance.now();
  };
  const ignored = (url) => {
    for (const re of ignore) if (re.test(url)) return true;
    return false;
  };

  // fetch — exposed through an accessor. Wrapping once at startup loses every request
  // made after the app assigns its own window.fetch, so the setter wraps whatever is
  // assigned. Every wrapper ever handed out keeps counting (the app may have captured
  // one before an SDK patched fetch), except when it is called synchronously from inside
  // another wrapper: that is an SDK patch delegating to the fetch it replaced, and the
  // outer wrapper has already counted the request.
  // A Proxy, not a plain function, so properties the app put on its fetch (stub
  // counters, "already patched" markers) and toString() still read through.
  let inside = false;
  const ours = new WeakSet();
  const wrap = (target) => {
    const wrapper = new Proxy(target, {
      apply(fn, thisArg, args) {
        if (inside) return Reflect.apply(fn, thisArg, args);
        const input = args[0];
        const id = track(input == null ? '' : typeof input === 'object' && 'url' in input ? input.url : input);
        let result;
        inside = true;
        try { result = Reflect.apply(fn, thisArg, args); }
        catch (err) { done(id); throw err; }
        finally { inside = false; }
        if (!result || typeof result.then !== 'function') { done(id); return result; }
        return result.then(
          (res) => { done(id); return res; },
          (err) => { done(id); throw err; }
        );
      },
    });
    ours.add(wrapper);
    return wrapper;
  };
  const expose = (value) => (typeof value === 'function' && !ours.has(value) ? wrap(value) : value);
  let exposed = expose(window.fetch);
  try {
    Object.defineProperty(window, 'fetch', {
      configurable: true,
      enumerable: true,
      get() { return exposed; },
      // Assigning back a fetch read from us earlier (an SDK restoring on teardown)
      // reuses that wrapper as it is.
      set(value) { exposed = expose(value); },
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

  // Recent mutations for diagnostics: (time, count) buckets of 50 ms, at most 600 of them, so
  // "mutations in the last quietMs" costs one array push per busy 50 ms, never per record.
  const mutationLog = [];
  const logMutations = (n, t) => {
    const last = mutationLog[mutationLog.length - 1];
    if (last && t - last[0] < 50) { last[1] += n; return; }
    mutationLog.push([t, n]);
    if (mutationLog.length > 600) mutationLog.shift();
  };

  // Streams: EventSource and WebSocket are counted for diagnostics, never waited on. The
  // constructors are Proxies (like fetch): instanceof, statics, .name and subclassing read
  // through, and prototype.constructor is pointed at the Proxy so ws.constructor ===
  // WebSocket still holds. toString() reports native code without the name (as for any
  // Proxy). Instances are held weakly; at most 100 are remembered, closed ones dropped first.
  const streams = [];
  const isOpen = (e) => { const s = e.ref.deref(); return !!s && s.readyState < 2; };
  const watchStream = (name) => {
    const C = window[name];
    if (typeof C !== 'function' || typeof Proxy !== 'function') return;
    try {
      const P = new Proxy(C, {
        construct(target, args, newTarget) {
          const s = Reflect.construct(target, args, newTarget);
          try {
            if (streams.length >= 100) {
              const open = streams.filter(isOpen);
              streams.length = 0;
              streams.push(...open.slice(-99));
            }
            streams.push({ kind: name, url: strip(args[0] == null ? '' : args[0]), ref: typeof WeakRef === 'function' ? new WeakRef(s) : { deref: () => s } });
          } catch {}
          return s;
        },
      });
      window[name] = P;
      try {
        if (C.prototype && C.prototype.constructor === C) Object.defineProperty(C.prototype, 'constructor', { value: P, writable: true, configurable: true, enumerable: false });
      } catch {}
    } catch {}
  };
  watchStream('EventSource');
  watchStream('WebSocket');
  // EventSource: CLOSED is 2. WebSocket: CLOSING is 2, CLOSED is 3.
  const openStreams = () => {
    const open = [];
    for (let i = streams.length - 1; i >= 0; i--) {
      const s = streams[i].ref.deref();
      if (!s || typeof s.readyState !== 'number' || s.readyState >= 2) { streams.splice(i, 1); continue; }
      open.unshift({ kind: streams[i].kind, url: streams[i].url });
    }
    return open;
  };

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
        logMutations(n, lastActivity);
      });
      mo.observe(document.documentElement, {
        subtree: true, childList: true, attributes: true, characterData: true,
      });
    } catch {}
  };
  if (document.documentElement) startObserver();
  else document.addEventListener('DOMContentLoaded', startObserver, { once: true });

  // Click-type listeners (safeClick, docs/security.md D-6). safeClick clicks only once
  // something could receive the click, so it needs to know where listeners are. Per target:
  // one WeakSet per (type, capture) so a duplicate add or a remove of something never added
  // changes nothing, exactly as in the DOM. Listeners are held weakly, never called, never
  // exposed. A 'once' listener that fired or one removed by an AbortSignal stays counted:
  // that over-counts, and an over-count only makes safeClick click once without waiting.
  ${HANDLED_RULE}
  const CLICK = new Set(${JSON.stringify(CLICK_TYPES)});
  const listeners = new WeakMap();   // target -> { count, sets: Map<'type|capture', WeakSet> }
  const note = (thisArg, args, adding) => {
    const target = thisArg == null ? window : thisArg;  // bare addEventListener(...) is window's
    const type = typeof args[0] === 'string' ? args[0] : null;
    const listener = args[1];
    if (!type || !CLICK.has(type)) return;
    if (listener === null || (typeof listener !== 'function' && typeof listener !== 'object')) return;
    if ((typeof target !== 'object' && typeof target !== 'function') || target === null) return;
    const opt = args[2];
    const key = type + '|' + (typeof opt === 'object' && opt !== null ? !!opt.capture : !!opt);
    let entry = listeners.get(target);
    if (!entry) { entry = { count: 0, sets: new Map() }; listeners.set(target, entry); }
    let set = entry.sets.get(key);
    if (!set) { set = new WeakSet(); entry.sets.set(key, set); }
    if (adding && !set.has(listener)) { set.add(listener); entry.count++; }
    else if (!adding && set.has(listener)) { set.delete(listener); entry.count--; }
  };
  const ET = window.EventTarget && window.EventTarget.prototype;
  if (ET && typeof ET.addEventListener === 'function' && typeof ET.removeEventListener === 'function') {
    // Proxies, like fetch: toString() and properties read through to the originals.
    const hook = (original, adding) => new Proxy(original, {
      apply(fn, thisArg, args) {
        const result = Reflect.apply(fn, thisArg, args);  // throws first on a bad receiver
        try { note(thisArg, args, adding); } catch {}
        return result;
      },
    });
    ET.addEventListener = hook(ET.addEventListener, true);
    ET.removeEventListener = hook(ET.removeEventListener, false);
  }
  const hasListener = (n) => { const e = listeners.get(n); return !!e && e.count > 0; };

  // Navigations (SPA pushState/replaceState + popstate)
  const bump = () => { navigations++; lastActivity = performance.now(); };
  const ps = history.pushState, rs = history.replaceState;
  history.pushState = function () { bump(); return ps.apply(this, arguments); };
  history.replaceState = function () { bump(); return rs.apply(this, arguments); };
  window.addEventListener('popstate', bump);

  window.__playnium = Object.freeze({
    __v: ${PLAYNIUM_CONTRACT_VERSION},
    setIgnore(patterns) {
      const compiled = [], sources = [];
      for (const src of Array.isArray(patterns) ? patterns : []) {
        try { compiled.push(new RegExp(String(src))); sources.push(String(src)); } catch {}
      }
      ignore = compiled;
      ignoreSources = sources;
      // Patterns arrive with the first appIdle() call, after the page may already have
      // opened a long-poll or stream during load. Apply them to what is in flight too.
      for (const [id, v] of inflight) {
        if (ignored(v.url)) { inflight.delete(id); dropped.add(id); }
      }
    },
    setLongLived(ms) { if (typeof ms === 'number' && ms >= 0) longLivedMs = ms; },
    pending() {
      const now = performance.now();
      const live = [];
      for (const [, v] of inflight) {
        // Defensive, unreachable today: track() refuses matching URLs and setIgnore() drops
        // matching entries. Kept because pending() is the answer appIdle waits on.
        if (now - v.startedAt < longLivedMs && !ignored(v.url)) live.push(v.url);
      }
      return live;
    },
    quietFor() { return performance.now() - lastActivity; },
    // What appIdle saw, for its timeout message (M1-S08): URLs without query strings only.
    diagnostics(quietMs) {
      const now = performance.now();
      const window_ = typeof quietMs === 'number' && quietMs >= 0 ? quietMs : 250;
      const pending = [], longLived = [];
      for (const [, v] of inflight) {
        if (ignored(v.url)) continue;
        (now - v.startedAt < longLivedMs ? pending : longLived).push(v.url);
      }
      let recent = 0;
      for (const [t, n] of mutationLog) if (now - t <= window_) recent += n;
      return {
        pending, longLived, streams: openStreams(), mutations: recent,
        quietForMs: Math.round(now - lastActivity), ignore: ignoreSources.slice(), longLivedMs,
      };
    },
    counters() {
      return { mutations, navigations, href: location.href };
    },
    // True when something on the click's path could receive it, or the browser acts on it.
    handled(el) {
      if (el === null || typeof el !== 'object') return false;
      try { return isHandled(el, hasListener); } catch { return false; }
    },
  });
})();
`;
