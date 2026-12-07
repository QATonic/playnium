/**
 * "Is a framework on this page, and has it hydrated?", as plain JavaScript source.
 *
 * It is a string because it runs inside the page (`gotoReady` polls it). Unit tests load the
 * same string in Node with a fake document and window (`test/frameworkState.test.ts`).
 *
 * `frameworkState(document, window)` returns one of:
 *   { status: 'ready',   detector }               hydration is done
 *   { status: 'waiting', detector, fingerprint }  a framework is here and has not hydrated yet
 *   { status: 'none' }                            no framework fingerprint at all
 *
 * A framework counts as present only on a fingerprint it leaves (M1-S13): React keys on a DOM
 * node, Next's `__NEXT_DATA__` / `self.__next_f`, Vue's `__vue_app__`, Nuxt's `__NUXT__` /
 * `__NUXT_DATA__` / delay-hydration promise. Element ids (`#root`, `#app`, `#__next`,
 * `#__nuxt`) are only where to look: Vite, Svelte, Preact, Solid and hand-written pages use
 * them too, and reading them as "React/Vue present" made gotoReady wait out
 * `hydrationTimeout` on every navigation of such a page.
 *
 * Duck-typed DOM only, so it never throws on unusual nodes.
 */
export const FRAMEWORK_STATE = String.raw`
function frameworkState(d, w) {
  // 1. Explicit contract: data-playnium-ready / data-hydrated on <html> or <body>. Declared
  //    "false" means wait for the flip; any other value means ready.
  var marked = [d.documentElement, d.body];
  var attrs = ['data-playnium-ready', 'data-hydrated'];
  for (var i = 0; i < marked.length; i++) {
    var m = marked[i];
    if (!m || typeof m.hasAttribute !== 'function') continue;
    for (var j = 0; j < attrs.length; j++) {
      if (!m.hasAttribute(attrs[j])) continue;
      return m.getAttribute(attrs[j]) === 'false'
        ? { status: 'waiting', detector: 'data-attribute', fingerprint: attrs[j] + '="false"' }
        : { status: 'ready', detector: 'data-attribute' };
    }
  }

  // Where to look: the usual mount points, <html>, <body> and its first children.
  var roots = [];
  var ids = ['__next', 'root', '__nuxt', 'app'];
  for (var k = 0; k < ids.length; k++) {
    var byId = d.getElementById(ids[k]);
    if (byId) roots.push(byId);
  }
  if (d.documentElement) roots.push(d.documentElement);
  if (d.body) {
    roots.push(d.body);
    var kids = d.body.children || [];
    for (var c = 0; c < kids.length && c < 20; c++) roots.push(kids[c]);
  }
  var hasKey = function (node, prefixes) {
    var keys;
    try { keys = Object.keys(node); } catch (e) { return false; }
    for (var a = 0; a < keys.length; a++) {
      for (var b = 0; b < prefixes.length; b++) if (keys[a].indexOf(prefixes[b]) === 0) return true;
    }
    return false;
  };

  // 2. React: fiber or container keys on a root or one of its first 200 descendants.
  var REACT = ['__reactFiber$', '__reactContainer$'];
  if (hasKey(d, ['__reactContainer$'])) return { status: 'ready', detector: 'react' };
  for (var r = 0; r < roots.length; r++) {
    if (hasKey(roots[r], REACT)) return { status: 'ready', detector: 'react' };
    var all = typeof roots[r].querySelectorAll === 'function' ? roots[r].querySelectorAll('*') : [];
    for (var n = 0; n < all.length && n < 200; n++) {
      if (hasKey(all[n], REACT)) return { status: 'ready', detector: 'react' };
    }
  }

  // 3. Vue: __vue_app__ on a root, unless nuxt-delay-hydration is still holding it back.
  var delay = w._$delayHydration;
  var delayPending = !!(delay && typeof delay.then === 'function' && !delay.__playniumDone);
  if (delayPending && !delay.__playniumWatched) {
    delay.__playniumWatched = true;
    delay.then(function () { delay.__playniumDone = true; }, function () { delay.__playniumDone = true; });
  }
  for (var v = 0; v < roots.length; v++) {
    if (roots[v].__vue_app__) {
      return delayPending
        ? { status: 'waiting', detector: 'vue', fingerprint: 'nuxt-delay-hydration' }
        : { status: 'ready', detector: 'vue' };
    }
  }

  // 4. Fingerprints of a framework that has not hydrated yet.
  if (w.__NEXT_DATA__ || d.getElementById('__NEXT_DATA__')) return { status: 'waiting', detector: 'react', fingerprint: '__NEXT_DATA__' };
  if (w.__next_f) return { status: 'waiting', detector: 'react', fingerprint: 'self.__next_f' };
  if (w.__NUXT__) return { status: 'waiting', detector: 'vue', fingerprint: '__NUXT__' };
  if (d.getElementById('__NUXT_DATA__')) return { status: 'waiting', detector: 'vue', fingerprint: '__NUXT_DATA__' };
  if (delayPending) return { status: 'waiting', detector: 'vue', fingerprint: 'nuxt-delay-hydration' };
  return { status: 'none' };
}`;
