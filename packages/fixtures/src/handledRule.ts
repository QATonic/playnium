/**
 * The "could anything handle a click here?" rule, as plain JavaScript source.
 *
 * It is a string because it runs inside the page: the init script embeds it verbatim. Unit
 * tests load the same string in Node with fake nodes (`test/handledRule.test.ts`), so the rule
 * is tested without a browser and shipped without a build step in between.
 *
 * `isHandled(node, hasListener)` walks the composed path the way a click event travels:
 * element → its slot, if slotted → parents → shadow host (out of each shadow root) →
 * document. It stops before
 * `window` on purpose: a window-level listener is a catch-all (analytics, click-outside,
 * and Playwright's own capture-phase hit-target listeners, which it adds to the main world
 * as soon as a test takes an element handle there). It says nothing about whether this
 * control is wired, and counting it would make every element look handled. A node
 * counts when `hasListener(node)` says it has a click-type listener, when it has an
 * `on<type>` handler property, or when the browser itself acts on a click (a link, a form
 * button, a form control, a label, a summary, editable content). It only reads duck-typed
 * DOM properties, so it never throws on unusual nodes.
 */
export const CLICK_TYPES = ['click', 'pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend'];

export const HANDLED_RULE = String.raw`
function isHandled(node, hasListener) {
  var TYPES = ${JSON.stringify(CLICK_TYPES)};
  var FORM_BUTTON = { submit: 1, reset: 1, image: 1 };
  var nativeAction = function (el) {
    var name = typeof el.localName === 'string' ? el.localName : '';
    var has = function (attr) { return typeof el.hasAttribute === 'function' && el.hasAttribute(attr); };
    if ((name === 'a' || name === 'area') && has('href')) return true;
    // Declarative actions: a popover toggle, an invoker (e.g. command=show-modal).
    if ((name === 'button' || name === 'input') && (has('popovertarget') || has('commandfor'))) return true;
    if (name === 'button') {
      var type = String(el.type || 'submit').toLowerCase();
      return !!FORM_BUTTON[type] && !!el.form;
    }
    if (name === 'input') {
      var itype = String(el.type || 'text').toLowerCase();
      if (itype === 'hidden' || itype === 'button') return false;
      return FORM_BUTTON[itype] ? !!el.form : true;
    }
    if (name === 'select' || name === 'textarea' || name === 'summary') return true;
    if (name === 'label') return !!el.control;
    return el.isContentEditable === true;
  };
  var handlerProperty = function (n) {
    for (var i = 0; i < TYPES.length; i++) {
      var h;
      try { h = n['on' + TYPES[i]]; } catch (e) { h = null; }
      if (typeof h === 'function') return true;
    }
    return false;
  };
  var seen = 0;
  for (var n = node; n && seen < 10000; seen++) {
    if (hasListener(n) || handlerProperty(n)) return true;
    if (n.nodeType === 1 && nativeAction(n)) return true;
    if (n.nodeType === 9) return false;                         // document: the walk ends here
    if (n.nodeType === 11 && n.host) { n = n.host; continue; }  // shadow root -> host
    // Slotted content travels through its slot (inside the shadow tree) before its host.
    n = n.assignedSlot || n.parentNode || null;
  }
  return false;
}
`;
