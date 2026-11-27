/**
 * What a person sees, measured in the page (EX-03, CA-X01).
 *
 * Every check the app had before this read the accessibility tree: whether a
 * control exists, is named, is in order. None looked at the pixels, so the
 * address field sat under the Adapter menu in every screenshot from September
 * to October and nothing failed. This reads the boxes the browser laid out and
 * the strings it drew, and names what a person would trip on:
 *
 * - **overlap** — two controls' boxes cross, or a control's box crosses text
 *   that is not its own, or a control is drawn under something else so that a
 *   click at its middle lands on another element;
 * - **clip** — text cut by a box that hides its overflow, unless it is a
 *   shortened value whose whole is a hover away (`title`) and can be copied
 *   (`data-copy` beside it); and a field's placeholder wider than the field
 *   (W2U-20);
 * - **reach** — a control outside the window or inside a box that hides its
 *   overflow and cannot be scrolled;
 * - **target** — a control smaller than 24×24 CSS pixels whose 24 px circle
 *   meets another control (WCAG 2.2, 2.5.8), inline links in a sentence aside;
 * - **in-view** — a control the page marks as one a person must always see
 *   (`data-in-view`: a waiting request's answers, the chip's Stop) drawn less
 *   than whole without a scroll (W2U-13);
 * - **broken-word** — a word of letters and digits, 16 characters or fewer,
 *   drawn across two lines: "Scor/e", "0.9/8", "check/out" (W2U-14). A
 *   longer run of them — a hash, a key — may break, and so may an agent's
 *   argument too wide for its line on its own, drawn carrying on indented
 *   under its first line (W2U-15);
 * - **word-per-line** — a phrase of three words or more drawn with every word
 *   on a line of its own (W2U-19);
 * - **heading** — a heading drawn larger than the screen's title, its `h1`
 *   (W2U-21);
 * - **disabled** — a control that cannot be used drawn as one that can: its
 *   fill standing out from what is behind it at 3:1 or more (W2U-25);
 * - **primary** — more than one primary action in sight (W3A-89);
 * - **repeat** — a table's caption drawn under a title that says the same
 *   (W3A-89);
 * - **empty-column** — a column of a table whose every row says "—" (W3A-89).
 *
 * A column's header of two words is held to word-per-line too (W3A-89).
 *
 * For clip and reach, a box that scrolls brings what it holds into view only
 * along an axis it really scrolls, and only when it can itself be seen
 * (W2U-66); and only down: what is past the edge of a box that scrolls
 * sideways is out of sight, since a Mac draws no scroll bar to say it is
 * there (W2U-85).
 *
 * And it collects every string drawn — text, `aria-label`, `placeholder` — for
 * the words check, marking what is a command (`code`, `kbd`) and what is the
 * person's own content (`data-yours`: a flow's text, a data value), which is
 * not Yam's vocabulary to police. `title` is not collected: it is where the
 * whole of a shortened value, an exact time or a path is meant to be.
 *
 * What `WORDS_EXEMPT` matches is not read for words or broken words, though its
 * geometry is measured as any box's (release-0.2.5 §4): the copy note names
 * both copies' paths, which is what a person needs to tell them apart (YB-07),
 * and a path is long and breaks where it must.
 *
 * Plain JavaScript with no imports, because Playwright sends this function's
 * source to the page: a transpiler's helper in it would be undefined there.
 */

/**
 * @param {{ tolerance?: number }} [options]
 * @returns {import("./measure.d.mts").Seen}
 */
export function measure(options) {
  const tolerance = (options && options.tolerance) || 1;
  /* Read for geometry only, never for words or broken words (release-0.2.5 §4). */
  const WORDS_EXEMPT = "#copy-warning";
  /** @param {Element} element */
  const exempt = (element) => element.closest(WORDS_EXEMPT) !== null;
  /** An element's text, with what is exempt in it said as " … ". @param {Element} element */
  const textOutsideExempt = (element) => {
    let whole = "";
    const walk = document.createTreeWalker(element, window.NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node !== null; node = walk.nextNode()) {
      const parent = node.parentElement;
      if (parent !== null && exempt(parent)) {
        if (!whole.endsWith(" … ")) whole += " … ";
        continue;
      }
      whole += node.textContent || "";
    }
    return whole;
  };
  const INTERACTIVE = [
    "button",
    "a[href]",
    "input:not([type=hidden])",
    "select",
    "textarea",
    "summary",
    "[role=button]",
    "[role=link]",
    "[role=tab]",
    "[role=switch]",
    "[role=checkbox]",
    "[role=radio]",
    "[role=combobox]",
    "[role=menuitem]",
    "[role=option]",
  ].join(",");
  const viewport = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };

  /** @param {DOMRect | {left:number,top:number,right:number,bottom:number}} a @param {{left:number,top:number,right:number,bottom:number}} b */
  const intersect = (a, b) => {
    const left = Math.max(a.left, b.left);
    const top = Math.max(a.top, b.top);
    const right = Math.min(a.right, b.right);
    const bottom = Math.min(a.bottom, b.bottom);
    return right - left > 0 && bottom - top > 0 ? { left, top, right, bottom } : undefined;
  };
  /** @param {{left:number,top:number,right:number,bottom:number}} a @param {{left:number,top:number,right:number,bottom:number}} b */
  const crosses = (a, b) => {
    const both = intersect(a, b);
    return both !== undefined && both.right - both.left > tolerance && both.bottom - both.top > tolerance;
  };

  /** @param {Element} element */
  const shown = (element) => {
    for (let at = element; at !== null; at = at.parentElement) {
      const style = getComputedStyle(at);
      if (style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse") return false;
      if (Number(style.opacity) === 0) return false;
      // The visually-hidden pattern: read by an accessibility tree, drawn as nothing.
      if (style.position === "absolute" && /rect\(0(px)?,? 0(px)?,? 0(px)?,? 0(px)?\)/.test(style.clip)) return false;
    }
    // The contents of a closed disclosure are laid out and not drawn; only its summary shows.
    const closed = element.closest("details:not([open])");
    if (closed !== null && element.closest("summary") === null) return false;
    const box = element.getBoundingClientRect();
    if (box.width < 2 || box.height < 2) return false; // the visually-hidden pattern: a 1 px box
    return true;
  };

  /** A name a reader can find: the id, or the nearest id and the element's words. @param {Element} element */
  const nameOf = (element) => {
    if (element.id) return `#${element.id}`;
    const words = (element.getAttribute("aria-label") || element.textContent || element.getAttribute("placeholder") || "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 40);
    let anchor = element.parentElement;
    while (anchor !== null && !anchor.id) anchor = anchor.parentElement;
    const role = element.getAttribute("role");
    const what = `${element.tagName.toLowerCase()}${role ? `[role=${role}]` : ""}${words ? ` "${words}"` : ""}`;
    return anchor === null ? what : `#${anchor.id} ${what}`;
  };

  /** @param {Element} element */
  const scrolls = (element) => {
    const style = getComputedStyle(element);
    return /(auto|scroll)/.test(style.overflowX) || /(auto|scroll)/.test(style.overflowY);
  };
  /** @param {Element} element */
  const hides = (element) => {
    const style = getComputedStyle(element);
    return /(hidden|clip)/.test(style.overflowX) || /(hidden|clip)/.test(style.overflowY);
  };

  /**
   * The part of a box a person can see right now: the box, cut by every
   * ancestor that clips and by the window. Undefined when none of it shows.
   * Text is cut by its own element too; a control's box is not.
   * @param {Element} element @param {DOMRect} [box] @param {boolean} [self]
   */
  const visiblePart = (element, box, self) => {
    /** @type {{left:number,top:number,right:number,bottom:number} | undefined} */
    let part = box || element.getBoundingClientRect();
    for (let at = self ? element : element.parentElement; at !== null && part !== undefined; at = at.parentElement) {
      if (at === document.body || at === document.documentElement) continue;
      if (scrolls(at) || hides(at)) part = intersect(part, at.getBoundingClientRect());
    }
    part = part === undefined ? undefined : intersect(part, viewport);
    // What scrolls under a band pinned across it is covered by intent (W3B-24): only what is below or above the band shows.
    for (const band of pinned) {
      if (part === undefined) break;
      if (band.contains(element) || element.contains(band)) continue;
      const over = band.getBoundingClientRect();
      if (over.left > part.left || over.right < part.right) continue;
      if (over.top <= part.top && over.bottom > part.top) part = over.bottom >= part.bottom ? undefined : { ...part, top: over.bottom };
      else if (over.bottom >= part.bottom && over.top < part.bottom) part = { ...part, bottom: over.top };
    }
    return part;
  };

  /*
   * What is pinned over the page where the app is a page that scrolls (W3B-24;
   * the owner, 2026-10-18): the top bar and a docked request, sticky at the
   * reflow sizes. Like a modal, each covers what scrolls under it by intent,
   * so what is under one is not drawn over it: a band cuts the part of a box
   * that shows, where it spans the box's width; one that covers only some of
   * it still crosses it. The line the status bar pins at the window's foot
   * (W5-602, W5-621) is such a band too, fixed rather than sticky: what scrolls
   * under it shows above it as the page scrolls on, and the page's end is
   * drawn above it (status-line-in-view.test.ts), as what scrolls under the
   * top bar shows below it. So is Yam's service gone, pinned in the line's
   * place (W5-790) at the same cost to the page: the pass first drew it in
   * W5-1263, and read the error's sentence scrolled under it at 607×275 as
   * drawn over its Start Yam's service again.
   */
  const pinned = Array.from(document.querySelectorAll("body *")).filter((one) => {
    const style = getComputedStyle(one);
    return (
      style.position === "sticky" ||
      (style.position === "fixed" && one.matches('.sv-statusbar[data-now] > .sv-status-line, .sv-statusbar > .sv-statusbar-service[data-service="gone"]'))
    );
  });

  /** Is the element inside a modal layer, which by intent covers what is under it? @param {Element} element */
  const layerOf = (element) => {
    const dialog = element.closest("[aria-modal=true], dialog[open]");
    return dialog === null ? undefined : dialog;
  };

  const violations = /** @type {import("./measure.d.mts").Violation[]} */ ([]);
  const strings = /** @type {import("./measure.d.mts").SeenString[]} */ ([]);

  const modal = document.querySelector("[aria-modal=true], dialog[open]");
  /** @param {Element} element */
  const measured = (element) => (modal === null ? true : modal.contains(element));

  /* ── the controls ─────────────────────────────────────────────────────── */

  const controls = Array.from(document.querySelectorAll(INTERACTIVE)).filter((element) => shown(element) && measured(element));
  /* A control inside another control is part of it (a label's checkbox, a row's button is not nested). */
  const outer = controls.filter((element) => !controls.some((other) => other !== element && other.contains(element) && other.tagName !== "LABEL"));

  /** @type {Map<Element, {box: DOMRect, part: ReturnType<typeof visiblePart>}>} */
  const boxes = new Map();
  for (const element of outer) {
    const box = element.getBoundingClientRect();
    boxes.set(element, { box, part: visiblePart(element, box) });
  }

  /* overlap: control × control */
  for (let i = 0; i < outer.length; i += 1) {
    const a = outer[i];
    const one = boxes.get(a);
    if (one === undefined || one.part === undefined) continue;
    for (let j = i + 1; j < outer.length; j += 1) {
      const b = outer[j];
      const two = boxes.get(b);
      if (two === undefined || two.part === undefined) continue;
      if (a.contains(b) || b.contains(a)) continue;
      if (crosses(one.part, two.part)) {
        violations.push({ rule: "overlap", a: nameOf(a), b: nameOf(b), detail: "two controls' boxes cross" });
      }
    }
  }

  /*
   * overlap: a control drawn under something that takes its click.
   *
   * Not for a sliver (W2U-67). A control whose top lands a pixel short of a
   * scrolling box's bottom edge shows a line 1 px high, and the browser's hit
   * test, which rounds to whole pixels, finds the status bar at its middle: a
   * finding a person could never meet, which came and went with unrelated
   * layout changes. Under 8 px showing, in either direction, a control is not
   * something a person aims at — a third of the 24 px WCAG 2.5.8 asks of a
   * target, and well clear of the rounding — but something scrolled out of
   * view, and whether it can be scrolled back is the reach rule's to say.
   */
  const SLIVER = 8;
  for (const element of outer) {
    const seen = boxes.get(element);
    if (seen === undefined || seen.part === undefined) continue;
    if (seen.part.right - seen.part.left < SLIVER || seen.part.bottom - seen.part.top < SLIVER) continue;
    const x = (seen.part.left + seen.part.right) / 2;
    const y = (seen.part.top + seen.part.bottom) / 2;
    const hit = document.elementFromPoint(x, y);
    if (hit === null || element.contains(hit) || hit.contains(element)) continue;
    // A label that wraps the control takes the click for it.
    if (hit.closest("label") !== null && hit.closest("label")?.contains(element)) continue;
    if (layerOf(hit) !== undefined && layerOf(element) === undefined) continue; // a modal covers by intent
    violations.push({ rule: "overlap", a: nameOf(element), b: nameOf(hit), detail: "a click at the control's middle lands on another element" });
  }

  /* ── the text ─────────────────────────────────────────────────────────── */

  /** @type {{node: Text, element: Element, rects: DOMRect[], parts: {left:number,top:number,right:number,bottom:number}[]}[]} */
  const runs = [];
  const walker = document.createTreeWalker(document.body, window.NodeFilter.SHOW_TEXT);
  /** @type {Map<Element, boolean>} */
  const shownCache = new Map();
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const text = node.textContent || "";
    if (text.trim() === "") continue;
    const element = node.parentElement;
    if (element === null) continue;
    if (!shownCache.has(element)) shownCache.set(element, shown(element) && measured(element));
    if (shownCache.get(element) !== true) continue;
    if (element.closest("script, style, noscript, template") !== null) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const rects = Array.from(range.getClientRects()).filter((rect) => rect.width > 0.5 && rect.height > 0.5);
    if (rects.length === 0) continue;
    const parts = /** @type {{left:number,top:number,right:number,bottom:number}[]} */ (
      rects.map((rect) => visiblePart(element, rect, true)).filter((part) => part !== undefined)
    );
    runs.push({ node: /** @type {Text} */ (node), element, rects, parts });
    const code = element.closest("code, kbd, pre, samp, .sv-code, .sv-kbd, [data-command]") !== null;
    const yours = element.closest("[data-yours]") !== null;
    if (!exempt(element)) strings.push({ text: text.replace(/\s+/g, " ").trim(), where: nameOf(element), source: "text", code, yours });
  }

  /* A sentence JSX split into several text nodes is read whole as well: "service " + the address. */
  /** @type {Set<Element>} */
  const joined = new Set();
  for (const run of runs) {
    const element = run.element;
    if (joined.has(element)) continue;
    joined.add(element);
    if (exempt(element)) continue;
    const texts = Array.from(element.childNodes).filter((child) => child.nodeType === 3 && (child.textContent || "").trim() !== "");
    if (texts.length < 2 && element.children.length === 0) continue;
    // The person's own words and what an agent asks for stay out of the sentence they sit in.
    let whole = "";
    const inner = document.createTreeWalker(element, window.NodeFilter.SHOW_TEXT);
    for (let node = inner.nextNode(); node !== null; node = inner.nextNode()) {
      const parent = node.parentElement;
      if (parent !== null && parent !== element && parent.closest("[data-yours]") !== null && !element.closest("[data-yours]")) {
        whole += " … ";
        continue;
      }
      if (parent !== null && exempt(parent)) {
        if (!whole.endsWith(" … ")) whole += " … ";
        continue;
      }
      whole += node.textContent || "";
    }
    whole = whole.replace(/\s+/g, " ").trim();
    if (whole === "" || whole.length > 400) continue;
    const code = element.closest("code, kbd, pre, samp, .sv-code, .sv-kbd, [data-command]") !== null;
    const yours = element.closest("[data-yours]") !== null;
    strings.push({ text: whole, where: nameOf(element), source: "text", code, yours });
  }

  /* A grid of 64 px cells, so each box is compared only with its neighbours. */
  const CELL = 64;
  /** @type {Map<string, {run: number, part: {left:number,top:number,right:number,bottom:number}}[]>} */
  const grid = new Map();
  runs.forEach((run, index) => {
    for (const part of run.parts) {
      for (let gx = Math.floor(part.left / CELL); gx <= Math.floor(part.right / CELL); gx += 1) {
        for (let gy = Math.floor(part.top / CELL); gy <= Math.floor(part.bottom / CELL); gy += 1) {
          const key = `${gx},${gy}`;
          const cell = grid.get(key);
          if (cell === undefined) grid.set(key, [{ run: index, part }]);
          else cell.push({ run: index, part });
        }
      }
    }
  });
  /** @param {{left:number,top:number,right:number,bottom:number}} part */
  const near = (part) => {
    /** @type {Set<{run: number, part: {left:number,top:number,right:number,bottom:number}}>} */
    const found = new Set();
    for (let gx = Math.floor(part.left / CELL); gx <= Math.floor(part.right / CELL); gx += 1) {
      for (let gy = Math.floor(part.top / CELL); gy <= Math.floor(part.bottom / CELL); gy += 1) {
        for (const one of grid.get(`${gx},${gy}`) || []) found.add(one);
      }
    }
    return found;
  };

  /* overlap: control × text that is not its own */
  for (const element of outer) {
    const seen = boxes.get(element);
    if (seen === undefined || seen.part === undefined) continue;
    /** @type {Set<number>} */
    const reported = new Set();
    for (const one of near(seen.part)) {
      if (reported.has(one.run)) continue;
      const run = runs[one.run];
      if (element.contains(run.element) || run.element.contains(element)) continue;
      const label = run.element.closest("label");
      if (label !== null && label.contains(element)) continue;
      if (crosses(seen.part, one.part)) {
        reported.add(one.run);
        violations.push({ rule: "overlap", a: nameOf(element), b: nameOf(run.element), detail: `a control crosses text: "${(run.node.textContent || "").trim().slice(0, 40)}"` });
      }
    }
  }

  /* overlap: text × text, from different runs */
  /** @type {Set<string>} */
  const pairs = new Set();
  runs.forEach((a, i) => {
    for (const part of a.parts) {
      for (const one of near(part)) {
        if (one.run <= i) continue;
        const key = `${i}:${one.run}`;
        if (pairs.has(key)) continue;
        if (crosses(part, one.part)) {
          pairs.add(key);
          const b = runs[one.run];
          violations.push({
            rule: "overlap",
            a: nameOf(a.element),
            b: nameOf(b.element),
            detail: `text over text: "${(a.node.textContent || "").trim().slice(0, 30)}" / "${(b.node.textContent || "").trim().slice(0, 30)}"`,
          });
        }
      }
    }
  });

  /*
   * broken-word: a short word drawn across two lines (W2U-14).
   *
   * Every table cell could break anywhere, so the table shrank its columns
   * until words broke: the Runs table's "com/p" for the run comp, "Behavi/or",
   * "Scor/e", and the scores "0.9/8" and "0.7/5" — a number split across lines
   * reads as two numbers — and "127.0.0.1:4173/check/out" in the sessions
   * list. A word here is letters and digits; punctuation between them, where
   * a path or an address may break, is not part of it. Over 16 characters it
   * is a token — a hash, an id — and may break where it must.
   */
  const WORD = /[\p{L}\p{N}]{2,}/gu;
  /*
   * An agent's argument (`.sv-ask-arg`) wider than its line on its own must
   * break — what a person approves is never cut — and is drawn carrying on,
   * every line after its first starting further in than the first, so it
   * reads as one argument and not as a new one (W2U-15). A break in it is
   * that, not a broken word. An argument that would fit its line, or one
   * whose next line starts where a new argument would, is held to the rule.
   */
  /** @type {Map<Element, boolean>} */
  const carriedOn = new Map();
  /** @param {Element} argument */
  const carriesOn = (argument) => {
    const known = carriedOn.get(argument);
    if (known !== undefined) return known;
    const style = window.getComputedStyle(argument);
    const probe = document.createElement("span");
    probe.style.cssText = "position:absolute;left:-10000px;top:0;visibility:hidden;white-space:nowrap";
    probe.style.font = style.font;
    probe.style.letterSpacing = style.letterSpacing;
    probe.textContent = argument.textContent || "";
    document.body.append(probe);
    const whole = probe.getBoundingClientRect().width;
    probe.remove();
    const room = argument.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0);
    const range = document.createRange();
    range.selectNodeContents(argument);
    const lines = Array.from(range.getClientRects()).filter((rect) => rect.width > 0.5 && rect.height > 0.5);
    const first = lines[0];
    const indented = first !== undefined && lines.every((rect) => Math.abs(rect.top - first.top) <= first.height / 2 || rect.left >= first.left + 4);
    const answer = whole > room + 1 && indented;
    carriedOn.set(argument, answer);
    return answer;
  };
  /** @type {Set<Element>} */
  const brokenIn = new Set();
  for (const run of runs) {
    if (brokenIn.has(run.element) || run.rects.length < 2 || exempt(run.element)) continue;
    const argument = run.element.closest(".sv-ask-arg");
    if (argument !== null && carriesOn(argument)) continue;
    const text = run.node.textContent || "";
    for (const match of text.matchAll(WORD)) {
      const word = match[0];
      if (word.length > 16) continue;
      const start = match.index || 0;
      const range = document.createRange();
      range.setStart(run.node, start);
      range.setEnd(run.node, start + word.length);
      const rects = Array.from(range.getClientRects()).filter((rect) => rect.width > 0.5 && rect.height > 0.5);
      if (rects.length < 2 || !rects.some((rect) => Math.abs(rect.top - rects[0].top) > rects[0].height / 2)) continue;
      // Where it broke, for the reader: the first letter drawn on the next line.
      let at = 1;
      for (; at < word.length; at += 1) {
        range.setStart(run.node, start + at);
        range.setEnd(run.node, start + at + 1);
        const one = range.getClientRects()[0];
        if (one !== undefined && Math.abs(one.top - rects[0].top) > rects[0].height / 2) break;
      }
      brokenIn.add(run.element);
      violations.push({ rule: "broken-word", a: nameOf(run.element), detail: `a word is broken across two lines: "${word.slice(0, at)}/${word.slice(at)}"` });
      break;
    }
  }

  /*
   * word-per-line: a phrase drawn one word to a line (W2U-19).
   *
   * Record's Decisions said "Nothing has been decided yet." with each word on
   * a line of its own, in the log's mono face: the sentence was an item of a
   * list whose items are three-column grids, and it fell into the 62 px time
   * column of a panel six hundred wide. Nothing was cut and nothing crossed,
   * so no rule saw it. However narrow the box, three words or more with no
   * two of them on one line is not a sentence a person reads. Lines a block
   * of code draws as they are written are not counted.
   */
  for (const run of runs) {
    if (run.rects.length < (run.element.closest("th") !== null ? 2 : 3)) continue;
    if (run.element.closest("pre, textarea, .sv-code, .sv-block") !== null || getComputedStyle(run.element).whiteSpace.startsWith("pre")) continue;
    const text = run.node.textContent || "";
    const words = Array.from(text.matchAll(/\S+/g));
    // A column's header of two words is a name too: Access's "Given to" drawn "Given / to" at 1280 (W3A-89).
    if (words.length < (run.element.closest("th") !== null ? 2 : 3)) continue;
    const range = document.createRange();
    /** @type {number[]} */
    const tops = [];
    for (const word of words) {
      range.setStart(run.node, word.index || 0);
      range.setEnd(run.node, (word.index || 0) + word[0].length);
      const first = Array.from(range.getClientRects()).find((rect) => rect.width > 0.5 && rect.height > 0.5);
      if (first !== undefined) tops.push(first.top);
    }
    const height = run.rects[0].height;
    const shared = tops.some((top, at) => at > 0 && Math.abs(top - tops[at - 1]) < height / 2);
    if (tops.length >= (run.element.closest("th") !== null ? 2 : 3) && !shared) {
      violations.push({ rule: "word-per-line", a: nameOf(run.element), detail: `drawn one word to a line: "${text.replace(/\s+/g, " ").trim().slice(0, 60)}"` });
    }
  }

  /* clip: text cut by a box that hides its overflow */
  /** @param {Element} element */
  const shortenedWell = (element) => {
    const whole = (element.textContent || "").replace(/\s+/g, " ").trim();
    const title = (element.getAttribute("title") || "").replace(/\s+/g, " ").trim();
    if (title === "" || !title.includes(whole.replace(/…$/, ""))) return false;
    for (let at = element, depth = 0; at !== null && depth < 4; at = at.parentElement, depth += 1) {
      if (at.querySelector("[data-copy]") !== null) return true;
    }
    return false;
  };
  /*
   * What a box that scrolls brings into view, and what it does not (W2U-66).
   *
   * Both walks below stopped at the first box *styled* to scroll: "a scroll can
   * bring it into view". Every table sits in one — `.sv-table-wrap` scrolls
   * sideways, so its other axis computes to `auto` too — and so nothing cut
   * further out was ever counted: an Agents table cut to its header row hid
   * every agent's Stop, and the pass said nothing. Nor was a box that scrolls
   * but is itself out of sight: at 1100×760, *Check again* sat in a list 20 px
   * high and wholly below the visible work area.
   *
   * So, along each axis on its own: a box that hides its overflow — or is
   * styled to scroll and has nothing to scroll along that axis — cuts what is
   * past its edges. One that really scrolls along it can bring what it holds
   * into its own viewport, and from there out it is that viewport which must
   * be seen: enough of it to show the thing, which is 24 px (WCAG 2.5.8's
   * target) or the thing's own size if that is smaller. The walk goes on to
   * the window, which the page scrolling brings things into as well.
   *
   * Down, that is: never sideways (W2U-85; the wave 3a verification, W3A-68).
   * A Mac draws no scroll bar until a person is already scrolling, and nobody
   * scrolls sideways to look for what nothing says is there. So a box, or the
   * window, that scrolls sideways cuts what is past its edges as a box that
   * hides them does. Counted as reachable, Access's Stop 132 px past its
   * table's box passed, and so did Flows' lint cut at the right and the API
   * screen's header values 51 px past theirs.
   */
  const SHOW = 24;
  const root = document.scrollingElement;
  const pageHides = getComputedStyle(document.body).overflow === "hidden";
  const pageScrolls = {
    x: root !== null && root.scrollWidth > root.clientWidth && !pageHides,
    y: root !== null && root.scrollHeight > root.clientHeight && !pageHides,
  };
  /**
   * The box that keeps `box` out of a person's view, or undefined when it can be
   * brought into view. `from` is the first box that can cut it: the text's own
   * element for text, the control's parent for a control. `scrolled` says the
   * thing was inside a box that scrolls, which is itself out of sight or too
   * small to show it; `sideways`, that it is past the edge of a box that
   * scrolls sideways; `at` is null for the window.
   * @param {Element | null} from @param {{left:number,top:number,right:number,bottom:number}} box @param {boolean} toWindow
   * @returns {{ at: Element | null, scrolled: boolean, sideways?: boolean } | undefined}
   */
  const keptOut = (from, box, toWindow) => {
    const axes = [
      { axis: "x", lo: box.left, hi: box.right, need: box.right - box.left, whole: true },
      { axis: "y", lo: box.top, hi: box.bottom, need: box.bottom - box.top, whole: true },
    ];
    for (let at = from; at !== null && at !== document.body && at !== document.documentElement; at = at.parentElement) {
      const style = getComputedStyle(at);
      for (const one of axes) {
        const overflow = one.axis === "x" ? style.overflowX : style.overflowY;
        const styled = /(auto|scroll)/.test(overflow);
        if (!styled && !/(hidden|clip)/.test(overflow)) continue;
        const edge = at.getBoundingClientRect();
        const lo = one.axis === "x" ? edge.left : edge.top;
        const hi = one.axis === "x" ? edge.right : edge.bottom;
        const really = styled && (one.axis === "x" ? at.scrollWidth > at.clientWidth + tolerance : at.scrollHeight > at.clientHeight + tolerance);
        if (really && one.axis === "y") {
          one.lo = lo;
          one.hi = hi;
          one.need = Math.min(one.need, SHOW);
          one.whole = false;
          if (one.hi - one.lo < one.need - tolerance) return { at, scrolled: true };
        } else if (one.whole) {
          if (one.lo < lo - tolerance || one.hi > hi + tolerance) return { at, scrolled: false, sideways: really };
        } else {
          one.lo = Math.max(one.lo, lo);
          one.hi = Math.min(one.hi, hi);
          if (one.hi - one.lo < one.need - tolerance) return { at, scrolled: true };
        }
      }
    }
    if (!toWindow) return undefined;
    for (const one of axes) {
      if (one.axis === "y" && pageScrolls.y) continue;
      const end = one.axis === "x" ? viewport.right : viewport.bottom;
      if (one.whole ? one.lo < -tolerance || one.hi > end + tolerance : Math.min(one.hi, end) - Math.max(one.lo, 0) < one.need - tolerance) {
        return { at: null, scrolled: !one.whole };
      }
    }
    return undefined;
  };

  /** @type {Set<Element>} */
  const clipped = new Set();
  for (const run of runs) {
    // What a select or a field draws inside itself is the control's to show.
    if (run.element.closest("input, textarea, select") !== null) continue;
    // The run's own element, or an ancestor, hides its overflow and the text runs past it…
    let at = /** @type {Element | null} */ (null);
    let sideways = false;
    for (const rect of run.rects) {
      const out = keptOut(run.element, rect, false);
      if (out !== undefined) {
        at = out.at;
        sideways = out.sideways === true;
        break;
      }
    }
    // …or draws it short: an ellipsis, a line clamp.
    for (let one = run.element; at === null && one !== null && one !== document.body; one = one.parentElement) {
      const style = getComputedStyle(one);
      const cutsX = /(hidden|clip)/.test(style.overflowX);
      const ellipsis = cutsX && style.textOverflow === "ellipsis" && one.scrollWidth > one.clientWidth + tolerance;
      const clamp = style.webkitLineClamp !== "none" && style.webkitLineClamp !== "" && one.scrollHeight > one.clientHeight + tolerance;
      if (ellipsis || clamp) at = one;
    }
    if (at === null || clipped.has(at)) continue;
    clipped.add(at);
    if (shortenedWell(at) || shortenedWell(run.element)) continue;
    violations.push({
      rule: "clip",
      a: nameOf(at),
      detail: `text is cut: "${(run.node.textContent || "").replace(/\s+/g, " ").trim().slice(0, 50)}" (in ${nameOf(run.element)})${sideways ? ", past the edge of a box that scrolls sideways" : ""}`,
    });
  }

  /*
   * clip: a placeholder cut by its own field (W2U-20).
   *
   * The walk above reads text the page draws as nodes, and stops at a field:
   * what a field draws inside itself is its own. A placeholder is drawn by the
   * field, not by a node, so nothing measured it, and Import's said "The
   * prototype's databas". It is measured here with the field's own font
   * against the field's content box — while it shows, which is while the
   * field is empty.
   */
  const pen = document.createElement("canvas").getContext("2d");
  for (const field of Array.from(document.querySelectorAll("input[placeholder]"))) {
    const input = /** @type {HTMLInputElement} */ (field);
    if (pen === null || input.value !== "" || input.placeholder.trim() === "" || !shown(input) || !measured(input)) continue;
    const style = getComputedStyle(input);
    pen.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const spacing = Number.parseFloat(style.letterSpacing);
    const wide = pen.measureText(input.placeholder).width + (Number.isNaN(spacing) ? 0 : spacing * input.placeholder.length);
    const room = input.clientWidth - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight);
    if (wide > room + tolerance) {
      violations.push({ rule: "clip", a: nameOf(input), detail: `its placeholder is cut: "${input.placeholder.slice(0, 50)}" needs ${Math.ceil(wide)} px and has ${Math.floor(room)}` });
    }
  }

  /*
   * heading: a heading drawn larger than the screen's title (W2U-21).
   *
   * The title is the screen's `h1`, and every other heading names a part of
   * it. Two were drawn bigger than it, both by the browser's own size for an
   * `h2`: Session's "What you can connect to here", 19.5 px under a 16 px
   * "Session", and Say's inspector heading "Will be written", 21 px and flush
   * against the inspector's edge. A screen with no `h1` has nothing to compare.
   */
  const title = Array.from(document.querySelectorAll("h1")).find((one) => shown(one) && measured(one));
  if (title !== undefined) {
    const size = Number.parseFloat(getComputedStyle(title).fontSize);
    for (const heading of Array.from(document.querySelectorAll("h2, h3, h4, h5, h6, [role=heading]:not(h1)"))) {
      if (!shown(heading) || !measured(heading)) continue;
      const own = Number.parseFloat(getComputedStyle(heading).fontSize);
      if (own > size + 0.5) violations.push({ rule: "heading", a: nameOf(heading), detail: `a heading drawn larger (${own} px) than the screen's title (${size} px)` });
    }
  }

  /*
   * primary: more than one primary action in sight (W3A-89). The window a
   * project did not open in drew "Open a project…" and its alert's "Choose
   * another folder" both as the one thing to press — the same thing, twice —
   * and Session, after a connect that failed, Connect beside the failure's
   * own fix, "Install the browser".
   */
  const primaries = Array.from(document.querySelectorAll(".sv-btn-primary")).filter((one) => shown(one) && measured(one) && !(/** @type {HTMLButtonElement} */ (one).disabled));
  if (primaries.length > 1) violations.push({ rule: "primary", a: nameOf(primaries[0]), b: nameOf(primaries[1]), detail: `${primaries.length} primary actions in sight` });

  /*
   * repeat: a table's caption drawn where the screen's title already says the
   * same (W3A-89). Runs drew "Runs" over its table under the title "Runs",
   * and Bindings "Bindings"; inside a titled section a caption is its
   * table's name and is not drawn, and anywhere else it is drawn only where
   * it says more than the title.
   */
  if (title !== undefined) {
    const said = (title.textContent || "").replace(/\s+/g, " ").trim().toLowerCase();
    for (const caption of Array.from(document.querySelectorAll("caption"))) {
      if (!shown(caption) || !measured(caption)) continue;
      if ((caption.textContent || "").replace(/\s+/g, " ").trim().toLowerCase() === said) violations.push({ rule: "repeat", a: nameOf(caption), detail: `a caption that repeats the screen's title, "${said}"` });
    }
  }

  /*
   * empty-column: a column of a table whose every row says "—" (W3A-89). On
   * Linux no permission is given to a program, and Access's "Given to"
   * column said "—" on every row: a header and a column of dashes in a table
   * already too narrow for what its rows say.
   */
  for (const table of Array.from(document.querySelectorAll("table"))) {
    if (!shown(table) || !measured(table)) continue;
    const headers = Array.from(table.querySelectorAll("thead th"));
    const rows = Array.from(table.querySelectorAll("tbody tr"));
    if (rows.length < 2) continue;
    headers.forEach((header, at) => {
      const name = (header.textContent || "").trim();
      if (name === "") return;
      if (rows.every((row) => (row.children[at]?.textContent || "").trim() === "—")) violations.push({ rule: "empty-column", a: nameOf(header), detail: `every row of "${name}" says "—"` });
    });
  }

  /*
   * disabled: a control that cannot be used, drawn as one that can (W2U-25).
   *
   * WCAG 1.4.11 asks 3:1 of the shape that tells a person a control is there to
   * be used, and excuses a disabled one from it: a disabled control's fill that
   * reaches 3:1 against what is behind it presents it as usable. In the dark
   * theme a disabled primary was the brand's mint at half opacity over the
   * page — 3.4:1, a solid green button beside an enabled one outlined in grey
   * — and read as the thing to press. Opacity and a translucent fill are
   * composited over the backgrounds behind the control, as the window draws
   * them.
   */
  /** A computed colour as [r, g, b, alpha], or undefined. @param {string} text */
  const colour = (text) => {
    const rgb = /^rgba?\(([^)]+)\)$/.exec(text);
    if (rgb !== null) {
      const parts = rgb[1].split(/[\s,/]+/).filter(Boolean).map(Number);
      return [parts[0], parts[1], parts[2], parts.length > 3 ? parts[3] : 1];
    }
    const srgb = /^color\(srgb ([^)]+)\)$/.exec(text);
    if (srgb !== null) {
      const parts = srgb[1].split(/[\s/]+/).filter(Boolean).map(Number);
      return [parts[0] * 255, parts[1] * 255, parts[2] * 255, parts.length > 3 ? parts[3] : 1];
    }
    return undefined;
  };
  /** One colour over another. @param {number[]} top @param {number[]} under */
  const over = (top, under) => [0, 1, 2].map((at) => top[at] * top[3] + under[at] * (1 - top[3])).concat([1]);
  /** What is drawn behind an element: its ancestors' backgrounds, composited. @param {Element} element */
  const behind = (element) => {
    /** @type {Element[]} */
    const chain = [];
    for (let at = element.parentElement; at !== null; at = at.parentElement) chain.unshift(at);
    let drawn = [255, 255, 255, 1];
    for (const one of chain) {
      const fill = colour(getComputedStyle(one).backgroundColor);
      if (fill !== undefined && fill[3] > 0) drawn = over(fill, drawn);
    }
    return drawn;
  };
  /** @param {number[]} rgb */
  const luminance = (rgb) => {
    const linear = rgb.slice(0, 3).map((value) => {
      const one = value / 255;
      return one <= 0.03928 ? one / 12.92 : ((one + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
  };
  /** @param {number[]} a @param {number[]} b */
  const contrast = (a, b) => {
    const one = luminance(a);
    const two = luminance(b);
    return (Math.max(one, two) + 0.05) / (Math.min(one, two) + 0.05);
  };
  for (const element of outer) {
    if (!element.matches(":disabled, [aria-disabled=true]")) continue;
    const fill = colour(getComputedStyle(element).backgroundColor);
    if (fill === undefined || fill[3] === 0) continue;
    let opacity = 1;
    for (let at = /** @type {Element | null} */ (element); at !== null; at = at.parentElement) opacity *= Number(getComputedStyle(at).opacity);
    const back = behind(element);
    const ratio = contrast(over([fill[0], fill[1], fill[2], fill[3] * opacity], back), back);
    if (ratio >= 3) violations.push({ rule: "disabled", a: nameOf(element), detail: `a control that cannot be used is drawn as one that can: its fill stands out at ${ratio.toFixed(1)}:1` });
  }

  /* reach: a control a person cannot get to */
  for (const element of outer) {
    const out = keptOut(element.parentElement, element.getBoundingClientRect(), true);
    if (out === undefined) continue;
    violations.push({
      rule: "reach",
      a: nameOf(element),
      detail:
        out.at === null
          ? "outside the window, and nothing scrolls to it"
          : out.sideways === true
            ? `past the edge of a box that scrolls sideways, which a Mac draws no scroll bar for (${nameOf(out.at)})`
            : out.scrolled
              ? `inside a box that scrolls, which is itself out of sight or too small to show it (${nameOf(out.at)})`
              : "inside a box that hides its overflow and cannot scroll",
    });
  }

  /*
   * in-view: a control a person must always see, drawn whole without a scroll
   * (W2U-13). At 200 % zoom a waiting request's answers were reachable by
   * scrolling its panel, and not in sight: a person read the ask, and the
   * buttons to answer it were under the panel's fold; and the chip's Stop was
   * past the window's edge.
   */
  for (const element of outer) {
    if (!element.matches("[data-in-view]")) continue;
    const seen = boxes.get(element);
    if (seen === undefined) continue;
    const whole =
      seen.part !== undefined &&
      seen.part.left <= seen.box.left + tolerance &&
      seen.part.top <= seen.box.top + tolerance &&
      seen.part.right >= seen.box.right - tolerance &&
      seen.part.bottom >= seen.box.bottom - tolerance;
    if (!whole) violations.push({ rule: "in-view", a: nameOf(element), detail: "a control a person must always see is cut, or out of sight until something is scrolled" });
  }

  /* target: smaller than 24 × 24, with its circle meeting another control's */
  const RADIUS = 12;
  for (const element of outer) {
    const seen = boxes.get(element);
    if (seen === undefined) continue;
    let box = seen.box;
    // A checkbox or radio is as big as itself and its label: pressing the label presses it.
    if (element.matches("input[type=checkbox], input[type=radio]")) {
      const labels = Array.from(/** @type {HTMLInputElement} */ (element).labels || []);
      for (const label of labels) {
        const theirs = label.getBoundingClientRect();
        box = /** @type {DOMRect} */ ({
          left: Math.min(box.left, theirs.left),
          top: Math.min(box.top, theirs.top),
          right: Math.max(box.right, theirs.right),
          bottom: Math.max(box.bottom, theirs.bottom),
          width: Math.max(box.right, theirs.right) - Math.min(box.left, theirs.left),
          height: Math.max(box.bottom, theirs.bottom) - Math.min(box.top, theirs.top),
        });
      }
    }
    if (box.width >= 24 - 0.5 && box.height >= 24 - 0.5) continue;
    // An inline link inside a sentence is excepted.
    if (element.tagName === "A" && element.parentElement !== null && Array.from(element.parentElement.childNodes).some((child) => child.nodeType === 3 && (child.textContent || "").trim() !== "")) continue;
    const cx = (box.left + box.right) / 2;
    const cy = (box.top + box.bottom) / 2;
    const circle = { left: cx - RADIUS, top: cy - RADIUS, right: cx + RADIUS, bottom: cy + RADIUS };
    const meets = outer.some((other) => {
      if (other === element || other.contains(element) || element.contains(other)) return false;
      const theirs = boxes.get(other);
      return theirs !== undefined && crosses(circle, theirs.box);
    });
    if (meets) violations.push({ rule: "target", a: nameOf(element), detail: `${Math.round(box.width)}×${Math.round(box.height)} px, and its 24 px circle meets another control` });
  }

  /* ── every other string drawn ──────────────────────────────────────────── */

  for (const element of Array.from(document.querySelectorAll("[aria-label], [placeholder], img[alt]"))) {
    if (!shown(element) && !element.matches("[role=status], [role=region], [role=dialog], nav, main, aside, header, footer, section")) continue;
    if (exempt(element)) continue;
    const code = element.closest("code, kbd, pre, samp, .sv-code, [data-command]") !== null;
    const yours = element.closest("[data-yours]") !== null;
    for (const [attribute, source] of /** @type {const} */ ([
      ["aria-label", "aria-label"],
      ["placeholder", "placeholder"],
      ["alt", "aria-label"],
    ])) {
      const value = element.getAttribute(attribute);
      if (value !== null && value.trim() !== "") strings.push({ text: value.replace(/\s+/g, " ").trim(), where: nameOf(element), source, code, yours });
    }
  }

  /* What a screen reader reads and an eye does not — a live region, a hidden caption — is still a rendered string (EX-04). */
  for (const element of Array.from(document.querySelectorAll(".sv-visually-hidden, [aria-live], caption"))) {
    if (exempt(element)) continue;
    const whole = textOutsideExempt(element).replace(/\s+/g, " ").trim();
    if (whole === "" || whole.length > 400) continue;
    const yours = element.closest("[data-yours]") !== null;
    strings.push({ text: whole, where: nameOf(element), source: "text", code: false, yours });
  }

  return { violations, strings, size: { width: window.innerWidth, height: window.innerHeight } };
}
