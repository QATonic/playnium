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
 * `__NUXT_DATA__` / delay-hydration promise, Angular's `ng-version` (+ `ngh` while hydrating). Element ids (`#root`, `#app`, `#__next`,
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

  // Server-rendered payloads say which framework owns the page before any JS has run. When
  // one is there, only that framework's own root counts: a React widget in a body child must
  // not read as "the Next app hydrated", nor stand in for a Nuxt app at all.
  var nextFp = w.__NEXT_DATA__ || d.getElementById('__NEXT_DATA__') ? '__NEXT_DATA__' : w.__next_f ? 'self.__next_f' : null;
  var delay = w._$delayHydration;
  var delayPending = !!(delay && typeof delay.then === 'function' && !delay.__playniumDone);
  if (delayPending && !delay.__playniumWatched) {
    delay.__playniumWatched = true;
    delay.then(function () { delay.__playniumDone = true; }, function () { delay.__playniumDone = true; });
  }
  var nuxtFp = w.__NUXT__ ? '__NUXT__' : d.getElementById('__NUXT_DATA__') ? '__NUXT_DATA__' : delayPending ? 'nuxt-delay-hydration' : null;

  // 2. React: fiber or container keys on a root or one of its first 200 descendants. On a
  //    Next page: #__next and its subtree, or the document itself (the App Router hydrates
  //    <html>), never other body children.
  var REACT = ['__reactFiber$', '__reactContainer$'];
  if (!nuxtFp) {
    if (hasKey(d, ['__reactContainer$'])) return { status: 'ready', detector: 'react' };
    var reactRoots = roots;
    if (nextFp) {
      reactRoots = [];
      var nextRoot = d.getElementById('__next');
      if (nextRoot) reactRoots.push(nextRoot);
      if (d.documentElement && hasKey(d.documentElement, REACT)) return { status: 'ready', detector: 'react' };
      if (d.body && hasKey(d.body, REACT)) return { status: 'ready', detector: 'react' };
    }
    for (var r = 0; r < reactRoots.length; r++) {
      if (hasKey(reactRoots[r], REACT)) return { status: 'ready', detector: 'react' };
      var all = typeof reactRoots[r].querySelectorAll === 'function' ? reactRoots[r].querySelectorAll('*') : [];
      for (var n = 0; n < all.length && n < 200; n++) {
        if (hasKey(all[n], REACT)) return { status: 'ready', detector: 'react' };
      }
    }
  }

  // 3. Vue: __vue_app__ on a root, unless nuxt-delay-hydration is still holding it back.
  if (!nextFp) {
    for (var v = 0; v < roots.length; v++) {
      if (roots[v].__vue_app__) {
        return delayPending
          ? { status: 'waiting', detector: 'vue', fingerprint: 'nuxt-delay-hydration' }
          : { status: 'ready', detector: 'vue' };
      }
    }
  }

  // 4. Angular (M1-S09): the root host carries ng-version, rendered by the server too, so it
  //    means "Angular is here", not "hydrated". SSR with hydration also puts ngh on it, and
  //    Angular removes ngh when it reads the host's hydration info, synchronously at bootstrap
  //    (@angular/core 22, _debug_node-chunk.mjs). ng-version without ngh: hydrated, or a
  //    client-only app that has bootstrapped. Not on a Next or Nuxt page.
  if (!nextFp && !nuxtFp) {
    for (var g = 0; g < roots.length; g++) {
      var ng = roots[g];
      if (!ng || typeof ng.hasAttribute !== 'function' || !ng.hasAttribute('ng-version')) continue;
      return ng.hasAttribute('ngh')
        ? { status: 'waiting', detector: 'angular', fingerprint: 'ngh' }
        : { status: 'ready', detector: 'angular' };
    }
  }
  // SvelteKit has no detector (M1-S09, decision B): its __sveltekit_<hash> global says the app
  // is there, but nothing it exposes says hydration has finished.

  // 5. Fingerprints of a framework that has not hydrated yet.
  if (nextFp) return { status: 'waiting', detector: 'react', fingerprint: nextFp };
  if (nuxtFp) return { status: 'waiting', detector: 'vue', fingerprint: nuxtFp };
  return { status: 'none' };
}`;
