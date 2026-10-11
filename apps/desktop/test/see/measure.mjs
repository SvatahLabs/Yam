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
 *   (`data-copy` beside it);
 * - **reach** — a control outside the window or inside a box that hides its
 *   overflow and cannot be scrolled;
 * - **target** — a control smaller than 24×24 CSS pixels whose 24 px circle
 *   meets another control (WCAG 2.2, 2.5.8), inline links in a sentence aside.
 *
 * And it collects every string drawn — text, `aria-label`, `placeholder` — for
 * the words check, marking what is a command (`code`, `kbd`) and what is the
 * person's own content (`data-yours`: a flow's text, a data value), which is
 * not Yam's vocabulary to police. `title` is not collected: it is where the
 * whole of a shortened value, an exact time or a path is meant to be.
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
    return part === undefined ? undefined : intersect(part, viewport);
  };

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

  /* overlap: a control drawn under something that takes its click */
  for (const element of outer) {
    const seen = boxes.get(element);
    if (seen === undefined || seen.part === undefined) continue;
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
    strings.push({ text: text.replace(/\s+/g, " ").trim(), where: nameOf(element), source: "text", code, yours });
  }

  /* A sentence JSX split into several text nodes is read whole as well: "service " + the address. */
  /** @type {Set<Element>} */
  const joined = new Set();
  for (const run of runs) {
    const element = run.element;
    if (joined.has(element)) continue;
    joined.add(element);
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
  /** @type {Set<Element>} */
  const clipped = new Set();
  for (const run of runs) {
    // The run's own element, or an ancestor, hides overflow and the text runs past it.
    for (let at = run.element; at !== null && at !== document.body; at = at.parentElement) {
      // A box that scrolls can bring the text into view: whatever clips outside it does not cut it.
      if (scrolls(at)) break;
      if (!hides(at)) continue;
      if (at.matches("input, textarea, select")) break;
      const edge = at.getBoundingClientRect();
      const style = getComputedStyle(at);
      const cutX = /(hidden|clip)/.test(style.overflowX);
      const cutY = /(hidden|clip)/.test(style.overflowY);
      const past = run.rects.some(
        (rect) =>
          (cutX && (rect.right > edge.right + tolerance || rect.left < edge.left - tolerance)) ||
          (cutY && (rect.bottom > edge.bottom + tolerance || rect.top < edge.top - tolerance)),
      );
      const ellipsis = style.textOverflow === "ellipsis" && at.scrollWidth > at.clientWidth + tolerance;
      const clamp = style.webkitLineClamp !== "none" && style.webkitLineClamp !== "" && at.scrollHeight > at.clientHeight + tolerance;
      if ((past || ellipsis || clamp) && !clipped.has(at)) {
        clipped.add(at);
        if (shortenedWell(at) || shortenedWell(run.element)) break;
        violations.push({ rule: "clip", a: nameOf(at), detail: `text is cut: "${(run.node.textContent || "").replace(/\s+/g, " ").trim().slice(0, 50)}" (in ${nameOf(run.element)})` });
        break;
      }
    }
  }

  /* reach: a control a person cannot get to */
  for (const element of outer) {
    const box = element.getBoundingClientRect();
    let reachable = true;
    for (let at = element.parentElement; at !== null && at !== document.body; at = at.parentElement) {
      if (scrolls(at)) break; // a scroll can bring it into view
      if (!hides(at)) continue;
      const edge = at.getBoundingClientRect();
      const inside = box.left >= edge.left - tolerance && box.right <= edge.right + tolerance && box.top >= edge.top - tolerance && box.bottom <= edge.bottom + tolerance;
      if (!inside) {
        reachable = false;
        break;
      }
    }
    let scrollable = false;
    for (let at = element.parentElement; at !== null && !scrollable; at = at.parentElement) scrollable = scrolls(at);
    if (!scrollable) {
      const root = document.scrollingElement;
      scrollable = root !== null && (root.scrollHeight > root.clientHeight || root.scrollWidth > root.clientWidth) && getComputedStyle(document.body).overflow !== "hidden";
    }
    const inWindow = box.right > 0 && box.bottom > 0 && box.left < viewport.right && box.top < viewport.bottom && box.right <= viewport.right + tolerance && box.bottom <= viewport.bottom + tolerance;
    if (!reachable || (!inWindow && !scrollable)) {
      violations.push({ rule: "reach", a: nameOf(element), detail: !reachable ? "inside a box that hides its overflow and cannot scroll" : "outside the window, and nothing scrolls to it" });
    }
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
    const whole = (element.textContent || "").replace(/\s+/g, " ").trim();
    if (whole === "" || whole.length > 400) continue;
    const yours = element.closest("[data-yours]") !== null;
    strings.push({ text: whole, where: nameOf(element), source: "text", code: false, yours });
  }

  return { violations, strings, size: { width: window.innerWidth, height: window.innerHeight } };
}
