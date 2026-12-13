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
 * `__NUXT_DATA__` / delay-hydration promise, Angular's `ng-version` (+ `ngh` while hydrating), and a React
 * Suspense boundary still dehydrated under a hydrated root (X-S08). Element ids (`#root`, `#app`, `#__next`,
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

  // 2. Angular (M1-S09; @angular/core 22, fesm2022/_debug_node-chunk.mjs). A root host with
  //    ng-version means Angular is here (the server renders it too). Hydrated only when every
  //    such root has __ngContext__ (set when Angular creates a host) and no element anywhere
  //    still has ngh: the server puts ngh on every component host, and Angular removes it
  //    when it creates that component, so a routed page that hydrates after bootstrap keeps
  //    the page waiting. ngh inside an @defer block (ngb) hydrates on its own trigger and is
  //    not waited for. Checked before React and Vue, so a widget of theirs cannot stand in for
  //    an Angular page that is still hydrating. Not on a Next or Nuxt page.
  if (!nextFp && !nuxtFp) {
    var ngRoots = [];
    for (var g = 0; g < roots.length; g++) {
      var ng = roots[g];
      if (ng && typeof ng.hasAttribute === 'function' && ng.hasAttribute('ng-version')) ngRoots.push(ng);
    }
    if (ngRoots.length) {
      var pending = typeof d.querySelectorAll === 'function' ? d.querySelectorAll('[ngh]') : [];
      for (var p = 0; p < pending.length && p < 1000; p++) {
        var inDefer = typeof pending[p].closest === 'function' && pending[p].closest('[ngb]');
        if (!inDefer) return { status: 'waiting', detector: 'angular', fingerprint: 'ngh' };
      }
      for (var q = 0; q < ngRoots.length; q++) {
        if (ngRoots[q].__ngContext__ === undefined) return { status: 'waiting', detector: 'angular', fingerprint: 'ng-version' };
      }
      return { status: 'ready', detector: 'angular' };
    }
  }

  // 3. React: fiber or container keys on a root or one of its first 200 descendants. On a
  //    Next page: #__next and its subtree, or the document itself (the App Router hydrates
  //    <html>), never other body children.
  var REACT = ['__reactFiber$', '__reactContainer$'];
  //    The root's keys come before its boundaries hydrate (X-S08): hydrateRoot marks the
  //    container at once, and a <Suspense> (or <Activity>) boundary whose lazy chunk or data
  //    has not arrived stays server HTML, where React drops a click instead of replaying it.
  //    React's SSR brackets each boundary with comments: <!--$--> … <!--/$--> (<!--$?-->
  //    streaming, <!--$!--> client render, <!--$~--> queued) and <!--&--> … <!--/&--> for
  //    Activity, the same exact set React's own hydration matches. The markers keep their
  //    fiber key; an element between them gets __reactFiber$ only when a hydration render
  //    reaches it (React sets it in the render phase, just before commit). So the root is
  //    ready only when no element directly inside a boundary under it lacks that key. Text
  //    nodes never carry keys: a text-only boundary cannot be told apart and does not hold
  //    the page. Comments only, through a tree walker, cheap on every poll. Caps: 10,000
  //    comments (React puts a <!-- --> between adjacent text nodes, so a page has hundreds),
  //    200 boundaries, 20,000 sibling steps in all. Anything unexpected keeps the old answer.
  var START = { '$': 'Suspense', '$?': 'Suspense', '$!': 'Suspense', '$~': 'Suspense', '&': 'Activity' };
  var END = { '/$': true, '/&': true };
  var dehydrated = function (scope) {
    var walker = scope && typeof d.createTreeWalker === 'function' ? d.createTreeWalker(scope, 128) : null;
    if (!walker || typeof walker.nextNode !== 'function') return null;
    var boundaries = 0;
    var steps = 0;
    for (var seen = 0; seen < 10000 && boundaries < 200 && steps < 20000; seen++) {
      var c = walker.nextNode();
      if (!c) break;
      var kind = typeof c.data === 'string' && Object.prototype.hasOwnProperty.call(START, c.data) ? START[c.data] : null;
      if (!kind) continue;
      boundaries++;
      // The marker carries the fiber key too; its exact name (one random suffix per React
      // copy) makes each element's check one property lookup instead of listing its keys.
      var fiberKey = null;
      var own = Object.keys(c);
      for (var o = 0; o < own.length; o++) if (own[o].indexOf('__reactFiber$') === 0) { fiberKey = own[o]; break; }
      var depth = 0;
      for (var sib = c.nextSibling; sib && steps < 20000; sib = sib.nextSibling, steps++) {
        if (sib.nodeType === 8) {
          if (END[sib.data] === true) { if (depth === 0) break; depth--; }
          else if (typeof sib.data === 'string' && Object.prototype.hasOwnProperty.call(START, sib.data)) depth++;
          continue;
        }
        if (sib.nodeType === 1 && !(fiberKey ? fiberKey in sib : hasKey(sib, ['__reactFiber$']))) return 'dehydrated ' + kind + ' boundary';
      }
    }
    return null;
  };
  var reactReady = function (scope) {
    var found = null;
    try { found = dehydrated(scope); } catch (e) { found = null; }
    return found ? { status: 'waiting', detector: 'react', fingerprint: found } : { status: 'ready', detector: 'react' };
  };
  if (!nuxtFp) {
    if (hasKey(d, ['__reactContainer$'])) return reactReady(d.documentElement);
    var reactRoots = roots;
    if (nextFp) {
      reactRoots = [];
      var nextRoot = d.getElementById('__next');
      if (nextRoot) reactRoots.push(nextRoot);
      if (d.documentElement && hasKey(d.documentElement, REACT)) return reactReady(d.documentElement);
      if (d.body && hasKey(d.body, REACT)) return reactReady(d.body);
    }
    for (var r = 0; r < reactRoots.length; r++) {
      if (hasKey(reactRoots[r], REACT)) return reactReady(reactRoots[r]);
      var all = typeof reactRoots[r].querySelectorAll === 'function' ? reactRoots[r].querySelectorAll('*') : [];
      for (var n = 0; n < all.length && n < 200; n++) {
        if (hasKey(all[n], REACT)) return reactReady(reactRoots[r]);
      }
    }
  }

  // 4. Vue: __vue_app__ on a root, unless nuxt-delay-hydration is still holding it back.
  if (!nextFp) {
    for (var v = 0; v < roots.length; v++) {
      if (roots[v].__vue_app__) {
        return delayPending
          ? { status: 'waiting', detector: 'vue', fingerprint: 'nuxt-delay-hydration' }
          : { status: 'ready', detector: 'vue' };
      }
    }
  }

  // SvelteKit has no detector (M1-S09, decision B): its __sveltekit_<hash> global says the app
  //    is there, but nothing it exposes says hydration has finished.

  // 5. Fingerprints of a framework that has not hydrated yet.
  if (nextFp) return { status: 'waiting', detector: 'react', fingerprint: nextFp };
  if (nuxtFp) return { status: 'waiting', detector: 'vue', fingerprint: nuxtFp };
  return { status: 'none' };
}`;
