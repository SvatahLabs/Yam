/**
 * The input oracle (computer-control CA-K03): a page that records every
 * trusted pointer, wheel and key event it receives, so a test can read what
 * actually arrived rather than what a driver said it sent.
 *
 * Each record has the event's type, whether the browser marked it trusted —
 * synthetic events from a script are not — its screen and page coordinates,
 * button and buttons, click count (`detail`), modifiers, key and code, wheel
 * deltas, the id of the element that received it, the value of a field it
 * typed into, and a timestamp. `window.oracle.events` holds them; a test reads
 * it through the browser (Playwright's `page.evaluate`). The context menu is
 * suppressed so a right click does not open a menu that takes the next input
 * (the spike's finding).
 *
 * Served at `/oracle` by a route of its own, as `/canvas.js` is, and not one
 * of `PAGES`: the grounding cases and the recorded snapshots iterate every
 * page, and an oracle is not something to ground.
 */
export const ORACLE_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Input oracle · Yam Sample</title>
<style>
  html, body { margin: 0; padding: 0; background: #f4f4f4; font: 14px sans-serif; overflow: hidden; }
  /* A double click selects a word, and pressing on a selection starts the browser's own drag of it, which takes the moves and the release: nothing here selects. */
  #target, #scroller, #drop { user-select: none; -webkit-user-select: none; }
  #target { position: absolute; left: 40px; top: 40px; width: 400px; height: 260px; background: #3a6; color: #fff; }
  #field { position: absolute; left: 480px; top: 40px; width: 360px; height: 32px; font-size: 18px; }
  #area { position: absolute; left: 480px; top: 100px; width: 360px; height: 200px; font-size: 18px; }
  #scroller { position: absolute; left: 40px; top: 340px; width: 400px; height: 240px; overflow: scroll; background: #ddd; }
  #scroller > div { width: 2000px; height: 2000px; }
  #drop { position: absolute; left: 480px; top: 340px; width: 360px; height: 240px; background: #ccd; }
</style>
</head>
<body>
<div id="target">target</div>
<input id="field" type="text" autocomplete="off" spellcheck="false">
<textarea id="area" spellcheck="false"></textarea>
<div id="scroller"><div></div></div>
<div id="drop">drop</div>
<script>
  window.oracle = { events: [], clear() { this.events.length = 0; } };
  const record = (event) => {
    const target = event.target instanceof Element ? event.target : null;
    window.oracle.events.push({
      type: event.type,
      isTrusted: event.isTrusted,
      screenX: event.screenX, screenY: event.screenY,
      clientX: event.clientX, clientY: event.clientY,
      button: event.button, buttons: event.buttons, detail: event.detail,
      shift: event.shiftKey, ctrl: event.ctrlKey, alt: event.altKey, meta: event.metaKey,
      key: event.key, code: event.code,
      deltaX: event.deltaX, deltaY: event.deltaY, deltaMode: event.deltaMode,
      target: target && target.id ? target.id : (target ? target.tagName.toLowerCase() : null),
      value: target && "value" in target ? target.value : undefined,
      t: performance.now(),
    });
  };
  for (const type of ["mousedown", "mouseup", "click", "dblclick", "auxclick", "contextmenu", "mousemove", "wheel", "keydown", "keyup", "input", "dragstart", "drop"]) {
    addEventListener(type, record, { capture: true, passive: type !== "contextmenu" });
  }
  addEventListener("contextmenu", (event) => event.preventDefault());
</script>
</body>
</html>
`;
