/**
 * Layout the design draws and the built screens did not, measured in Chromium
 * at 1100×732, 1280×800 and 1280×800 zoomed to 200 %, on darwin and linux
 * (W5-215 to W5-219, from c23's frames: R/c23/evidence/frames/).
 *
 * Each case asks the page a geometry or computed-style question a person
 * would answer by looking: is there room between two boxes, is a name drawn
 * whole, which comes first, does a list say it scrolls, can a grey reason be
 * read. The frames that show each one, before and after, are in
 * R/c25/evidence/frames/, and for W5-251 to W5-256 in R/c27/evidence/frames/.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "@playwright/test";
import { bridgeScript, buildRenderer, settle, startHost, type SeeHost } from "./see/host.js";
import { open } from "./see/run.js";
import { SEE_NOW, SEE_STATES, goTo, type SeeSize } from "./see/states.js";

const AGENT = {
  darwin: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Yam/0.2.0 Chrome/138 Electron/37 Safari/537.36",
  linux: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36",
} as const;
type System = keyof typeof AGENT;
const SYSTEMS = ["darwin", "linux"] as const;
const SIZES: readonly SeeSize[] = [
  { name: "1100x732", width: 1100, height: 732 },
  { name: "1280x800", width: 1280, height: 800 },
  { name: "1280x800-at-200", width: 640, height: 400, scale: 2 },
];

let renderer: ReturnType<typeof buildRenderer>;
let host: SeeHost;
let browser: Browser;
beforeAll(async () => {
  renderer = buildRenderer();
  host = await startHost(renderer.dir);
  browser = await chromium.launch();
}, 300_000);
afterAll(async () => {
  await browser?.close();
  await host?.close();
  renderer?.remove();
});

async function windowOf(size: SeeSize, system: System, theme = "light", name = "session-empty"): Promise<{ page: Page; close: () => Promise<void> }> {
  const state = SEE_STATES.find((one) => one.name === name)!;
  const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.scale ?? 1, reducedMotion: "reduce", userAgent: AGENT[system] });
  await context.addInitScript(bridgeScript());
  const page = await context.newPage();
  await page.clock.setFixedTime(new Date(SEE_NOW));
  await open(page, host, state, theme);
  return { page, close: () => context.close() };
}

/*
 * Data, once it has drawn its table (W5-256's case passed only on a retry on
 * Windows, CI run 50374454421; the failed try's words were not logged). After
 * the rail's click `settle` waits until nothing the window asked for is on its
 * way and the page holds still for three frames, but the answer is drawn a task
 * or two after it arrives, and on a loaded runner, where Chromium favours
 * frames after a click, three frames of "Loading…" can come first. So the
 * cases wait for what they measure: the table's first cell drawn, then still.
 */
async function toData(page: Page): Promise<void> {
  await goTo(page, "data");
  await page.locator("#data-table tbody td").first().waitFor({ timeout: 30_000 });
  await settle(page);
}

/** Each system at each size, with what went wrong at each said where. */
async function everywhere(check: (page: Page) => Promise<string[]>, before?: (page: Page) => Promise<void>, theme = "light", state = "session-empty"): Promise<string[]> {
  const faults: string[] = [];
  for (const system of SYSTEMS) {
    for (const size of SIZES) {
      const { page, close } = await windowOf(size, system, theme, state);
      try {
        if (before !== undefined) await before(page);
        for (const fault of await check(page)) faults.push(`${system} ${size.name}: ${fault}`);
      } finally {
        await close();
      }
    }
  }
  return faults;
}

describe("a box keeps room around it (W5-215)", () => {
  it("Data's alert is 12 px or more above the table it is about", async () => {
    const faults = await everywhere(
      (page) =>
        page.evaluate(() => {
          const alert = document.querySelector("#data-secret-unset")?.getBoundingClientRect();
          const caption = document.querySelector("#data-table caption, #data-table")?.getBoundingClientRect();
          if (alert === undefined || caption === undefined) return ["no alert or no table"];
          const gap = Math.round(caption.top - alert.bottom);
          return gap >= 12 ? [] : [`the alert's foot is ${String(gap)} px above "Run data"`];
        }),
      (page) => toData(page),
    );
    expect(faults).toEqual([]);
  });

  it("a disclosure in a column starts on the column's line, inset from both of its edges", async () => {
    const faults = await everywhere((page) =>
      page.evaluate(() => {
        const found: string[] = [];
        // Connect an agent, under Nothing selected: the inspector's 18 px line, as its heading is.
        const agent = document.querySelector("#inspector-agent")?.getBoundingClientRect();
        const inspector = document.querySelector("#inspector")?.getBoundingClientRect();
        if (agent === undefined || inspector === undefined) found.push("no Connect an agent");
        else {
          const left = Math.round(agent.left - inspector.left);
          const right = Math.round(inspector.right - agent.right);
          if (left < 18 || right < 18) found.push(`Connect an agent is ${String(left)} px from the inspector's left and ${String(right)} px from its right`);
        }
        // Not ready on this computer, under the ready list: the list's own line.
        const other = document.querySelector("#surfaces-other-ways")?.getBoundingClientRect();
        const row = document.querySelector("#surfaces-ready > li")?.getBoundingClientRect();
        const list = document.querySelector("#surfaces-discovery")?.getBoundingClientRect();
        if (other !== undefined && row !== undefined && list !== undefined) {
          if (Math.abs(other.left - row.left) > 1) found.push(`Not ready on this computer starts at ${String(Math.round(other.left))}, the list at ${String(Math.round(row.left))}`);
          const right = Math.round(list.right - other.right);
          if (right < 16) found.push(`Not ready on this computer is ${String(right)} px from the list's right`);
        }
        return found;
      }),
    );
    expect(faults).toEqual([]);
  });
});

describe("Data's inspector draws a variable's name whole, and a file's name one way (W5-216)", () => {
  const chooseSecret = async (page: Page, key: string): Promise<void> => {
    await page.locator("#data-table tr", { hasText: key }).first().click();
    await settle(page);
  };

  for (const key of ["user.password", "card.number"]) {
    it(`${key}'s variable is on one line and inside the inspector, or scrolls there`, async () => {
      const faults = await everywhere(
        (page) =>
          page.evaluate(() => {
            const value = [...document.querySelectorAll<HTMLElement>("#inspector .sv-kv-value")].find((one) => (one.textContent ?? "").startsWith("${"));
            const inspector = document.querySelector("#inspector")?.getBoundingClientRect();
            if (value === undefined || inspector === undefined) return ["no Reads value"];
            const range = document.createRange();
            range.selectNodeContents(value);
            const rects = [...range.getClientRects()].filter((one) => one.width > 0 && one.height > 0);
            const lines = new Set(rects.map((one) => Math.round(one.top + one.height / 2))).size;
            const found: string[] = [];
            if (lines !== 1) found.push(`${value.textContent ?? ""} is drawn on ${String(lines)} lines`);
            const scroller = value.querySelector<HTMLElement>(".sv-whole") ?? value;
            const scrolls = getComputedStyle(scroller).overflowX === "auto" && scroller.scrollWidth > scroller.clientWidth;
            const right = Math.max(...rects.map((one) => one.right));
            if (!scrolls && right > inspector.right - 8) found.push(`${value.textContent ?? ""} ends at ${String(Math.round(right))}, past the inspector's ${String(Math.round(inspector.right))} less its inset`);
            return found;
          }),
        (page) => toData(page).then(() => chooseSecret(page, key)),
      );
      expect(faults).toEqual([]);
    });
  }

  it("data.yaml is drawn in the mono face everywhere in the secret's note", async () => {
    const faults = await everywhere(
      (page) =>
        page.evaluate(() => {
          const note = document.querySelector("#data-value-note");
          if (note === null) return ["no note"];
          const found: string[] = [];
          const walker = document.createTreeWalker(note, NodeFilter.SHOW_TEXT);
          for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
            const text = node.textContent ?? "";
            if (!text.includes("data.yaml")) continue;
            const face = getComputedStyle(node.parentElement!).fontFamily;
            // A text node that is the file's name alone is drawn as one; one that only holds it inside a sentence is not.
            if (text.trim() !== "data.yaml" || !/mono/i.test(face)) found.push(`"${text.trim().slice(0, 60)}" in ${face.split(",")[0] ?? "?"}`);
          }
          return found;
        }),
      (page) => toData(page).then(() => chooseSecret(page, "user.password")),
    );
    expect(faults).toEqual([]);
  });
});

describe("Session's title comes first, as the artboard draws it (W5-217)", () => {
  it("the toolbar's title is above the line that says what the mode does, and before it in the page", async () => {
    const faults = await everywhere((page) =>
      page.evaluate(() => {
        const title = document.querySelector("#toolbar-title");
        const explain = document.querySelector("#session-mode-explain");
        if (title === null || explain === null) return ["no title or no line"];
        const found: string[] = [];
        if (!(title.compareDocumentPosition(explain) & Node.DOCUMENT_POSITION_FOLLOWING)) found.push("the line is before the title in the page");
        const t = title.getBoundingClientRect();
        const e = explain.getBoundingClientRect();
        if (e.top < t.bottom) found.push(`the line's top ${String(Math.round(e.top))} is above the title's foot ${String(Math.round(t.bottom))}`);
        return found;
      }),
    );
    expect(faults).toEqual([]);
  });
});

describe("Session's discovery list says it scrolls (W5-218)", () => {
  it("while more of it is below its foot, the foot is shaded, as the small window's request is", async () => {
    const faults = await everywhere((page) =>
      page.evaluate(() => {
        const list = document.querySelector<HTMLElement>("#surfaces-discovery");
        if (list === null) return ["no list"];
        const style = getComputedStyle(list);
        const scrolls = style.overflowY === "auto" && list.scrollHeight > list.clientHeight + 1;
        if (!scrolls) return [];
        const layers = style.backgroundImage.split(/,\s*(?=linear-gradient)/).filter((one) => one.startsWith("linear-gradient")).length;
        const attachments = style.backgroundAttachment.split(",").map((one) => one.trim());
        if (layers < 2 || !attachments.includes("local") || !attachments.includes("scroll"))
          return [`the list scrolls (${String(list.scrollHeight)} in ${String(list.clientHeight)}) and its foot has no shade (${style.backgroundImage.slice(0, 40)}; ${style.backgroundAttachment})`];
        return [];
      }),
    );
    expect(faults).toEqual([]);
  });
});

describe("the palette's greyed row reads as unavailable, and its reason can be read (W5-219)", () => {
  for (const theme of ["light", "dark"]) {
    it(`in ${theme}: the reason is 4.5:1 or more, not louder than its name, and the name is greyer than an available one`, async () => {
      const faults = await everywhere(
        (page) =>
          page.evaluate(() => {
            const rgb = (colour: string): number[] => (colour.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
            const lum = (colour: string): number => {
              const [r, g, b] = rgb(colour).map((one) => {
                const c = one / 255;
                return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
              });
              return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
            };
            const ratio = (a: string, b: string): number => {
              const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
              return (x! + 0.05) / (y! + 0.05);
            };
            const row = document.querySelector<HTMLElement>('button.sv-palette-row[aria-label="Save data"]');
            const palette = document.querySelector<HTMLElement>(".sv-palette");
            if (row === null || palette === null) return ["no Save data row"];
            const own = getComputedStyle(row).backgroundColor;
            const ground = own === "rgba(0, 0, 0, 0)" || own === "transparent" ? getComputedStyle(palette).backgroundColor : own;
            const label = row.querySelector<HTMLElement>(".sv-palette-label")!;
            const detail = row.querySelector<HTMLElement>(".sv-palette-detail");
            if (detail === null) return ["the greyed row has no reason"];
            const name = ratio(getComputedStyle(label).color, ground);
            const why = ratio(getComputedStyle(detail).color, ground);
            const found: string[] = [];
            if (why < 4.5) found.push(`the reason is ${why.toFixed(2)}:1`);
            if (why > name + 0.05) found.push(`the reason (${why.toFixed(2)}:1) is darker than the name it qualifies (${name.toFixed(2)}:1)`);
            if (!row.matches(":disabled")) found.push("the row is not disabled");
            // An available row's name, for what "greyer" is measured against.
            const available = document.createElement("button");
            available.className = "sv-palette-row";
            available.innerHTML = '<span class="sv-palette-label">Probe</span>';
            row.parentElement!.append(available);
            const open = ratio(getComputedStyle(available.querySelector(".sv-palette-label")!).color, ground);
            available.remove();
            if (name >= open - 0.5) found.push(`the greyed name (${name.toFixed(2)}:1) is as dark as an available one (${open.toFixed(2)}:1)`);
            // The reason is its own line under the name, so the two do not read as one sentence.
            const nameBox = label.firstChild === null ? undefined : (() => {
              const range = document.createRange();
              range.selectNodeContents(label.firstChild);
              return range.getBoundingClientRect();
            })();
            if (nameBox !== undefined && detail.getBoundingClientRect().top < nameBox.bottom - 1) found.push("the reason runs on from the name on its line");
            return found;
          }),
        async (page) => {
          await toData(page);
          await page.keyboard.press("Meta+k");
          await page.locator(".sv-palette-input").fill("save data");
          await settle(page);
        },
        theme,
      );
      expect(faults).toEqual([]);
    });
  }
});

describe("the record view says what is true while its session runs (W5-251)", () => {
  /* Beside its Stop: Disconnect is not offered for the service's own session since W5-564. */
  it("says nothing of nothing connected beside a running session's Stop", async () => {
    const faults = await everywhere(
      (page) =>
        page.evaluate(() => {
          const found: string[] = [];
          const said = document.querySelector("#session-record-needs-surface");
          if (said !== null) found.push(`it says "${(said.textContent ?? "").trim()}"`);
          const bar = document.querySelector(".sv-toolbar")?.textContent ?? "";
          if (/Nothing connected/.test(bar)) found.push(`its bar says "${bar.slice(0, 80)}"`);
          if (document.querySelector("#action-record-stop") === null && !/Stop/.test(bar)) found.push("no Stop: not the state this is about");
          if (document.querySelector("#action-surface-disconnect") !== null) found.push("Disconnect offered with nothing of the broker's connected (W5-564)");
          return found;
        }),
      undefined,
      "light",
      "session-record",
    );
    expect(faults).toEqual([]);
  });
});

describe("a line in the do view starts on its column's line (W5-252)", () => {
  it("the needs-project hint starts where the mode's line does, and Connect something else's words where Open sessions does", async () => {
    const faults = await everywhere(
      (page) =>
        page.evaluate(() => {
          const at = (e: Element | null): { left: number; top: number; bottom: number } | undefined => {
            if (e === null) return undefined;
            const r = document.createRange();
            r.selectNodeContents(e);
            const one = [...r.getClientRects()].find((b) => b.width > 0);
            return one === undefined ? undefined : { left: Math.round(one.left), top: Math.round(one.top), bottom: Math.round(one.bottom) };
          };
          const found: string[] = [];
          const explain = at(document.querySelector("#session-mode-explain"));
          const hint = at(document.querySelector("#session-do-record-needs-project"));
          if (explain === undefined || hint === undefined) found.push("no mode line or no hint");
          else if (Math.abs(hint.left - explain.left) > 1) found.push(`the hint starts at ${String(hint.left)}, the mode's line at ${String(explain.left)}`);
          const pane = document.querySelector("#surfaces-sessions-pane");
          const heading = [...(pane?.querySelectorAll("caption, h2, h3, .sv-table-caption") ?? [])].find((one) => (one.textContent ?? "").trim() === "Open sessions") ?? null;
          const open = at(heading);
          const another = at(document.querySelector("#surfaces-connect-another .sv-btn-label"));
          if (open === undefined || another === undefined) found.push("no Open sessions or no Connect something else");
          else if (Math.abs(another.left - open.left) > 1) found.push(`Connect something else starts at ${String(another.left)}, Open sessions at ${String(open.left)}`);
          return found;
        }),
      undefined,
      "light",
      "session-do-no-project",
    );
    expect(faults).toEqual([]);
  });
});

describe("the top bar is one row (W5-253)", () => {
  it("with a project open, at 1100, 1280 and 1280 at 200 %: \"No agents\" is not alone on a second row", async () => {
    const faults = await everywhere((page) =>
      page.evaluate(() => {
        const bar = document.querySelector(".sv-topbar");
        if (bar === null) return ["no top bar"];
        const middles = [...bar.children].map((one) => one.getBoundingClientRect()).filter((r) => r.width > 0).map((r) => Math.round(r.top + r.height / 2));
        const spread = Math.max(...middles) - Math.min(...middles);
        return spread <= 4 ? [] : [`its items' middles are ${String(spread)} px apart (${middles.join(", ")}): it wrapped`];
      }),
    );
    expect(faults).toEqual([]);
  });
});

describe("an empty inspector says what it is, and its sentence starts on its heading's line (W5-254)", () => {
  for (const [state, heading] of [["session-empty", "Nothing selected"], ["session-record", "Nothing to decide yet"]] as const) {
    it(`${state}: "${heading}", not "Inspector", with its sentence under it`, async () => {
      const faults = await everywhere(
        (page) =>
          page.evaluate(
            (want) => {
              const at = (e: Element | null): { left: number; top: number; bottom: number } | undefined => {
            if (e === null) return undefined;
            const r = document.createRange();
            r.selectNodeContents(e);
            const one = [...r.getClientRects()].find((b) => b.width > 0);
            return one === undefined ? undefined : { left: Math.round(one.left), top: Math.round(one.top), bottom: Math.round(one.bottom) };
          };
              const found: string[] = [];
              const title = document.querySelector("#inspector-empty-heading");
              if ((title?.textContent ?? "").trim() !== want) found.push(`its heading is "${(title?.textContent ?? "").trim()}"`);
              const head = at(title);
              const said = at(document.querySelector("#inspector-empty > .sv-empty"));
              if (head === undefined || said === undefined) return [...found, "no heading or no sentence"];
              if (Math.abs(said.left - head.left) > 1) found.push(`the sentence starts at ${String(said.left)}, the heading at ${String(head.left)}`);
              if (said.top - head.bottom > 16) found.push(`the sentence is ${String(said.top - head.bottom)} px under its heading`);
              return found;
            },
            heading,
          ),
        undefined,
        "light",
        state,
      );
      expect(faults).toEqual([]);
    });
  }
});

describe("Session's discovery list keeps its heading in sight, and says it scrolls (W5-255)", () => {
  it("scrolled, its heading stays at the list's top on the window's ground; while more is below, its foot is darker by a tenth or more", async () => {
    const faults = await everywhere(
      (page) =>
        page.evaluate(() => {
          const list = document.querySelector<HTMLElement>("#surfaces-discovery");
          const head = document.querySelector<HTMLElement>("#surfaces-discovery > .sv-panel-head");
          if (list === null || head === null) return ["no list or no heading"];
          const found: string[] = [];
          if (list.scrollHeight > list.clientHeight + 1 && list.scrollTop > 0) {
            const gap = Math.round(head.getBoundingClientRect().top - list.getBoundingClientRect().top);
            if (Math.abs(gap) > 1) found.push(`scrolled by ${String(list.scrollTop)}, the heading is ${String(gap)} px from the list's top`);
            const ground = getComputedStyle(head).backgroundColor;
            if (ground === "rgba(0, 0, 0, 0)" || ground === "transparent") found.push("the heading has no ground of its own: the rows show through it");
          }
          // The shade's strength: the alpha its second layer ends at, as the browser resolves the ink mixed into nothing.
          const image = getComputedStyle(list).backgroundImage;
          const shade = image.slice(image.indexOf("linear-gradient", image.indexOf("linear-gradient") + 1));
          const alphas = [...shade.matchAll(/(?:\/ ?|rgba\([^)]*, )([\d.]+)\)/g)].map((one) => Number(one[1]));
          const share = alphas.length === 0 ? undefined : Math.round(Math.max(...alphas) * 100);
          if (list.scrollHeight > list.clientHeight + 1 && (share === undefined || share < 14)) found.push(`the foot's shade is ${String(share)} % ink`);
          return found;
        }),
      async (page) => {
        await page.evaluate(() => {
          const list = document.querySelector<HTMLElement>("#surfaces-discovery");
          if (list !== null) list.scrollTop = 60;
        });
        await settle(page);
      },
    );
    expect(faults).toEqual([]);
  });
});

describe("an alert's mark sits on its first line, and Data's box keeps the table's line (W5-256)", () => {
  /*
   * The record view's "Nothing is connected" alert put its "!" 7 px above its
   * sentence at 1100 wide, where "Choose what to connect" shared the first
   * line and made it taller. That alert is shown less now (W5-251), so the
   * case puts a ghost button on the first line of Data's alert, as that one
   * had, and asks the same of it.
   */
  it("an alert whose first line holds a button keeps its \"!\" on that line", async () => {
    const faults = await everywhere(
      (page) =>
        page.evaluate(() => {
          const alert = document.querySelector("#data-secret-unset");
          const words = alert?.children[1];
          const button = document.querySelector("#open-project")?.cloneNode(true) as HTMLElement | undefined;
          if (alert === null || words === undefined || button === undefined) return ["no alert"];
          button.removeAttribute("id");
          words.prepend(button, " ");
          const bottom = (node: Node): number | undefined => {
            const r = document.createRange();
            r.selectNodeContents(node);
            const one = [...r.getClientRects()].find((b) => b.width > 0);
            return one === undefined ? undefined : Math.round(one.bottom);
          };
          const mark = bottom(alert.children[0]!);
          const text = [...words.childNodes].find((one) => one.nodeType === Node.TEXT_NODE && (one.textContent ?? "").trim() !== "");
          const said = text === undefined ? undefined : bottom(text);
          if (mark === undefined || said === undefined) return ["no mark or no sentence"];
          return Math.abs(mark - said) <= 2 ? [] : [`the mark's line ends at ${String(mark)}, its sentence's first at ${String(said)}`];
        }),
      (page) => toData(page),
    );
    expect(faults).toEqual([]);
  });

  it("Data: the alert's box starts on the line of the table's words under it", async () => {
    const faults = await everywhere(
      (page) =>
        page.evaluate(() => {
          const at = (e: Element | null): { left: number; top: number; bottom: number } | undefined => {
            if (e === null) return undefined;
            const r = document.createRange();
            r.selectNodeContents(e);
            const one = [...r.getClientRects()].find((b) => b.width > 0);
            return one === undefined ? undefined : { left: Math.round(one.left), top: Math.round(one.top), bottom: Math.round(one.bottom) };
          };
          const alert = document.querySelector("#data-secret-unset")?.getBoundingClientRect();
          const caption = at(document.querySelector("#data-table caption"));
          const cell = at(document.querySelector("#data-table tbody td"));
          if (alert === undefined || caption === undefined || cell === undefined) return ["no alert or no table"];
          const found: string[] = [];
          if (Math.abs(Math.round(alert.left) - caption.left) > 1) found.push(`the alert's box starts at ${String(Math.round(alert.left))}, "Run data" at ${String(caption.left)}`);
          if (Math.abs(cell.left - caption.left) > 1) found.push(`the first cell's words start at ${String(cell.left)}, "Run data" at ${String(caption.left)}`);
          return found;
        }),
      (page) => toData(page),
    );
    expect(faults).toEqual([]);
  });
});

describe("Data's inspector breaks a value only where it must (W5-257)", () => {
  it("user.email's value is one line, under its key where it does not fit beside it", async () => {
    const faults = await everywhere(
      (page) =>
        page.evaluate(() => {
          const value = [...document.querySelectorAll("#inspector .sv-kv-value")].find((one) => (one.textContent ?? "").includes("@"));
          if (value === undefined) return ["no value"];
          const range = document.createRange();
          range.selectNodeContents(value);
          const lines = new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top)));
          return lines.size === 1 ? [] : [`"${value.textContent ?? ""}" is drawn on ${String(lines.size)} lines`];
        }),
      async (page) => {
        await toData(page);
        await page.locator("#data-table tr", { hasText: "user.email" }).first().click();
        await settle(page);
      },
    );
    expect(faults).toEqual([]);
  });
});

describe("a ghost button in a column of text puts its words on the column's line (W5-282)", () => {
  /*
   * A ghost button is drawn as its words: its box and border are transparent.
   * Set where its box starts, the words stood 9 or 13 px in from the text
   * above them — "Details" under "No picture…", "Copy id" under "this
   * request's id" — or, in Runs' inspector, 20 px out of the card it explains.
   */
  const cases = [
    { state: "access-one-request", button: "#inspector-request-copy-id", text: "#inspector-request-copy-id-value" },
    { state: "session-one", button: "#inspector-session-copy-id", text: "#inspector-session-copy-id-value" },
    { state: "session-one", button: "#surfaces-preview-details", text: "#surfaces-preview-unavailable" },
    { state: "session-do-no-project", button: "#inspector-promote-open-project", text: "#inspector-promote-needs-project" },
    { state: "runs", button: "#inspector-failure-details", text: "#inspector-failure-why" },
    { state: "import", button: "#import-writes-copy", text: "#import-writes-copy-value" },
  ] as const;
  it.each(cases)("$button in $state: on a line of its own, its words start where $text's do", async ({ state, button, text }) => {
    const faults = await everywhere(
      (page) =>
        page.evaluate(
          ([button, text]) => {
            const first = (e: Element | null): DOMRect | undefined => {
              if (e === null) return undefined;
              const r = document.createRange();
              r.selectNodeContents(e);
              return [...r.getClientRects()].find((b) => b.width > 0);
            };
            const words = first(document.querySelector(`${button} .sv-btn-label`));
            const line = first(document.querySelector(text));
            if (words === undefined || line === undefined) return [`${button} or ${text} is not drawn`];
            // On the line of the text it follows, a button is not in the column's line; it is when it starts a line.
            if (words.top < line.bottom - 1) return [];
            return Math.abs(words.left - line.left) > 1 ? [`${button}'s words start at ${String(Math.round(words.left))}, ${text}'s at ${String(Math.round(line.left))}`] : [];
          },
          [button, text] as const,
        ),
      undefined,
      "light",
      state,
    );
    expect(faults).toEqual([]);
  }, 240_000);
});

describe("the top bar stays one row, stopped or not (W5-285)", () => {
  /*
   * At 1280 x 800 at 200 % while every agent was stopped, the bar wrapped to
   * two rows, "Agents stopped · Resume" alone on the second, and took 82 of
   * the window's 400 px; on Access it wrapped too with an agent at work, and
   * on the first run, with recent projects in it, at every size. The
   * project's name, which may be drawn short, kept its whole width while the
   * chip went to a row of its own.
   */
  const sizes: readonly SeeSize[] = [{ name: "1100x732", width: 1100, height: 732 }, { name: "1280x800-at-200", width: 640, height: 400, scale: 2 }, { name: "740x680", width: 740, height: 680 }];
  const states = ["access-stopped", "session-stopped", "access-controls", "access-one-request", "session-controlling", "session-first-run"] as const;
  it.each(states)("%s: one row, nothing past its edge or over its neighbour, the chip's button whole", async (state) => {
    const faults: string[] = [];
    for (const system of SYSTEMS) {
      for (const size of sizes) {
        const { page, close } = await windowOf(size, system, "light", state);
        try {
          await settle(page);
          const found = await page.evaluate(() => {
            const bar = document.querySelector(".sv-topbar");
            if (bar === null) return ["no top bar"];
            const edge = bar.getBoundingClientRect();
            const items = [...bar.children].map((one) => ({ id: one.id || one.className.split(" ")[0] || one.tagName, r: one.getBoundingClientRect(), e: one as HTMLElement })).filter((one) => one.r.width > 0);
            const out: string[] = [];
            const middles = items.map((one) => Math.round(one.r.top + one.r.height / 2));
            const spread = Math.max(...middles) - Math.min(...middles);
            if (spread > 4) out.push(`it wrapped: its items' middles are ${String(spread)} px apart, ${String(Math.round(edge.height))} px tall`);
            for (const one of items) if (one.r.right > edge.right + 0.5) out.push(`${one.id} runs ${String(Math.round(one.r.right - edge.right))} px past the bar's edge`);
            for (let at = 1; at < items.length; at += 1) {
              const [a, b] = [items[at - 1]!, items[at]!];
              if (Math.abs(a.r.top - b.r.top) < 4 && b.r.left < a.r.right - 0.5) out.push(`${b.id} is drawn over ${a.id}`);
            }
            for (const one of bar.querySelectorAll<HTMLElement>("button")) {
              const r = one.getBoundingClientRect();
              if (r.width > 0 && one.scrollWidth > one.clientWidth + 1 && one.id !== "open-project" && !one.id.startsWith("project-recent-")) out.push(`#${one.id}'s words are cut`);
            }
            return out;
          });
          for (const fault of found) faults.push(`${system} ${size.name}: ${fault}`);
        } finally {
          await close();
        }
      }
    }
    expect(faults).toEqual([]);
  }, 240_000);
});

describe("a ghost button that starts a line puts its words on the line's edge (W5-287)", () => {
  /*
   * A ghost is drawn as its words; its box, 13 px past them each side, is not
   * seen. What a person lines up is what is drawn: a bordered button's edge, a
   * line's first letter. Back to Do, starting the line under the session's
   * name, stood 13 px in from it, and More answers, where it wrapped under
   * Allow once, 13 px in from that button's edge: each read as a step in.
   * After another button on its line, a ghost keeps the bar's gap.
   */
  const sizes: readonly SeeSize[] = [{ name: "1100x732", width: 1100, height: 732 }, { name: "1280x800-at-200", width: 640, height: 400, scale: 2 }, { name: "740x680", width: 740, height: 680 }, { name: "1440x900", width: 1440, height: 900 }];
  const cases = [
    { state: "session-record", ghost: "#session-back-to-do" },
    { state: "access-one-request", ghost: "#inspector-request-more" },
    { state: "session-request", ghost: "#request-panel-more" },
  ] as const;
  it.each(cases)("$state: $ghost's words start the line where its bar's edge is, and after a button it keeps the gap", async ({ state, ghost }) => {
    const faults: string[] = [];
    let measured = 0;
    for (const system of SYSTEMS) {
      for (const size of sizes) {
        const { page, close } = await windowOf(size, system, "light", state);
        try {
          await settle(page);
          const found = await page.evaluate((selector) => {
            const one = document.querySelector<HTMLElement>(selector);
            const bar = one?.parentElement;
            // Its first mark: a way back's arrow, which comes before its words (W5-337), or its words.
            const words = one?.querySelector(".sv-btn-icon") ?? one?.querySelector(".sv-btn-label");
            if (one === null || one === undefined || bar === null || bar === undefined || words === null || words === undefined) return undefined;
            const box = one.getBoundingClientRect();
            if (box.width === 0) return undefined;
            const style = getComputedStyle(bar);
            const edge = bar.getBoundingClientRect().left + (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.borderLeftWidth) || 0);
            let before: DOMRect | undefined;
            for (let at = one.previousElementSibling; at !== null && before === undefined; at = at.previousElementSibling) {
              const r = at.getBoundingClientRect();
              if (r.width > 0) before = r;
            }
            const starts = before === undefined || before.bottom <= box.top + 1;
            const gap = Number.parseFloat(style.columnGap) || 0;
            return { starts, words: Math.round(words.getBoundingClientRect().left), edge: Math.round(edge), after: before === undefined ? 0 : Math.round(box.left - before.right), gap: Math.round(gap) };
          }, ghost);
          if (found === undefined) continue;
          measured += 1;
          if (found.starts && Math.abs(found.words - found.edge) > 1) faults.push(`${system} ${size.name}: it starts its line, and its words are at ${String(found.words)}, its bar's edge at ${String(found.edge)}`);
          if (!found.starts && Math.abs(found.after - found.gap) > 1) faults.push(`${system} ${size.name}: after a button, it stands ${String(found.after)} px from it, the bar's gap ${String(found.gap)}`);
        } finally {
          await close();
        }
      }
    }
    expect(measured, "the ghost is in sight somewhere").toBeGreaterThan(0);
    expect(faults).toEqual([]);
  }, 240_000);
});

describe("the dock's answers start on the request's own line (W5-310)", () => {
  /*
   * In the request panel over Session the answers bar kept the inspector's
   * 16 px inset inside the panel's own 18 px, so "Allow until it disconnects"
   * stood 16 px in from "Claude Code asks…" above it (227 vs 211 at 1100) and
   * read as a step in. The small window's bar was on its line already.
   */
  const sizes: readonly SeeSize[] = [{ name: "1100x732", width: 1100, height: 732 }, { name: "1280x800-at-200", width: 640, height: 400, scale: 2 }, { name: "740x680", width: 740, height: 680 }];
  it.each(["session-request", "session-batch"])("%s: each answers bar's first button starts where the panel's words do, with More answers open too", async (state) => {
    const faults: string[] = [];
    let measured = 0;
    for (const system of SYSTEMS) {
      for (const size of sizes) {
        const { page, close } = await windowOf(size, system, "light", state);
        try {
          await settle(page);
          await page.click("#request-panel-more");
          await settle(page);
          const found = await page.evaluate(() => {
            const panel = document.querySelector<HTMLElement>("#request-panel");
            if (panel === null) return undefined;
            const style = getComputedStyle(panel);
            const edge = panel.getBoundingClientRect().left + (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.borderLeftWidth) || 0);
            const range = document.createRange();
            range.selectNodeContents(panel.querySelector(".sv-request-top") ?? panel);
            const words = [...range.getClientRects()].find((one) => one.width > 0);
            const bars = [...panel.querySelectorAll(".sv-access-decide")].map((bar) => bar.querySelector(".sv-btn")?.getBoundingClientRect().left);
            return { edge: Math.round(edge), words: words === undefined ? undefined : Math.round(words.left), bars: bars.map((one) => (one === undefined ? undefined : Math.round(one))) };
          });
          if (found === undefined) continue;
          measured += 1;
          if (found.bars.length < 2) faults.push(`${system} ${size.name}: ${String(found.bars.length)} answers bar(s) with More answers open`);
          if (found.words !== undefined && Math.abs(found.words - found.edge) > 1) faults.push(`${system} ${size.name}: who asks starts at ${String(found.words)}, the panel's edge is ${String(found.edge)}`);
          for (const [at, left] of found.bars.entries()) if (left === undefined || Math.abs(left - found.edge) > 1) faults.push(`${system} ${size.name}: answers bar ${String(at + 1)} starts at ${String(left)}, the request's words at ${String(found.edge)}`);
        } finally {
          await close();
        }
      }
    }
    expect(measured, "the panel is in sight somewhere").toBeGreaterThan(0);
    expect(faults).toEqual([]);
  }, 240_000);
});

describe("Session's \"No picture\", its Details and the tree are one block (W5-311)", () => {
  /*
   * With no picture, "No picture: …" and its Details stood 39 px under the
   * pane's heading and 41 px above the tree they are about (a line is 18 px):
   * an empty state's 24 px padding and a paragraph's margin each side. The
   * tree's words started 4 px left of Details' and the heading's. Details read
   * as a section of its own, the tree as another.
   */
  const sizes: readonly SeeSize[] = [{ name: "1100x732", width: 1100, height: 732 }, { name: "1280x800-at-200", width: 640, height: 400, scale: 2 }, { name: "740x680", width: 740, height: 680 }];
  it.each(["session-one", "session-preview-off"])("%s: under the heading by its usual room, the tree less than a line under Details, and on Details' line", async (state) => {
    const faults: string[] = [];
    let measured = 0;
    for (const system of SYSTEMS) {
      for (const size of sizes) {
        const { page, close } = await windowOf(size, system, "light", state);
        try {
          await settle(page);
          const found = await page.evaluate(() => {
            const p = document.querySelector("#surfaces-preview-unavailable");
            const tree = document.querySelector("#surfaces-tree");
            const head = p?.previousElementSibling;
            if (p === null || p === undefined || tree === null || head === null || head === undefined) return undefined;
            const rects = (e: Element | null) => {
              if (e === null) return [];
              const r = document.createRange();
              r.selectNodeContents(e);
              return [...r.getClientRects()].filter((one) => one.width > 0);
            };
            const said = rects(p);
            const details = rects(document.querySelector("#surfaces-preview-details .sv-btn-label"));
            const branch = rects(tree.querySelector(".sv-code-text"));
            if (said.length === 0 || details.length === 0 || branch.length === 0) return undefined;
            return {
              above: Math.round(Math.min(...said.map((one) => one.top)) - head.getBoundingClientRect().bottom),
              between: Math.round(Math.min(...branch.map((one) => one.top)) - Math.max(...details.map((one) => one.bottom))),
              line: Math.round(said[0]!.height),
              details: Math.round(details[0]!.left),
              tree: Math.round(branch[0]!.left),
            };
          });
          if (found === undefined) continue;
          measured += 1;
          if (found.above > 20) faults.push(`${system} ${size.name}: "No picture" is ${String(found.above)} px under the pane's heading`);
          if (found.between >= found.line) faults.push(`${system} ${size.name}: the tree is ${String(found.between)} px under Details, a line is ${String(found.line)}`);
          if (Math.abs(found.tree - found.details) > 1) faults.push(`${system} ${size.name}: the tree's words start at ${String(found.tree)}, Details' at ${String(found.details)}`);
        } finally {
          await close();
        }
      }
    }
    expect(measured, "No picture is drawn somewhere").toBeGreaterThan(0);
    expect(faults).toEqual([]);
  }, 240_000);
});

describe("a toolbar's actions, wrapped under its title, start on the title's line (W5-340)", () => {
  /*
   * Where a window is narrow (960 px and less) a toolbar's actions go under
   * its title. They kept their place at the bar's right, by their margin, so
   * on Session at 1280 x 800 at 200 % "Disconnect" started 66 px right of
   * "Session" (232 vs 166), on Runs 73, on Bindings 36 at 740: a row hung
   * from nothing. Where the row was full, it still started 4 px in.
   */
  const sizes: readonly SeeSize[] = [{ name: "1280x800-at-200", width: 640, height: 400, scale: 2 }, { name: "740x680", width: 740, height: 680 }];
  const states = ["session-one", "session-record", "access-stopped", "runs", "flows", "heal", "bindings"] as const;
  it.each(states)("%s: under the title, the first action's edge (a ghost's words) is where the title's words start", async (state) => {
    const faults: string[] = [];
    let measured = 0;
    for (const system of SYSTEMS) {
      for (const size of sizes) {
        const { page, close } = await windowOf(size, system, "light", state);
        try {
          await settle(page);
          const found = await page.evaluate(() =>
            [...document.querySelectorAll(".sv-toolbar")].flatMap((bar) => {
              const title = bar.querySelector(".sv-toolbar-title");
              const heading = bar.querySelector(".sv-toolbar-heading")?.getBoundingClientRect();
              const first = [...(bar.querySelector(".sv-shed-bar")?.children ?? [])].find((one) => one.getBoundingClientRect().width > 0);
              if (title === null || heading === undefined || first === undefined) return [];
              const box = first.getBoundingClientRect();
              if (box.top < heading.bottom - 1) return [];
              const range = document.createRange();
              range.selectNodeContents(title);
              const words = [...range.getClientRects()].find((one) => one.width > 0);
              const label = first.classList.contains("sv-btn-ghost") ? first.querySelector(".sv-btn-label")?.getBoundingClientRect() : undefined;
              if (words === undefined) return [];
              return [{ title: (title.textContent ?? "").trim(), words: Math.round(words.left), first: Math.round((label ?? box).left), what: (first.textContent ?? "").trim().slice(0, 20) }];
            }),
          );
          for (const one of found) {
            measured += 1;
            if (Math.abs(one.first - one.words) > 1) faults.push(`${system} ${size.name}: "${one.what}" starts at ${String(one.first)}, under "${one.title}", whose words start at ${String(one.words)}`);
          }
        } finally {
          await close();
        }
      }
    }
    expect(measured, "the actions are under the title somewhere").toBeGreaterThan(0);
    expect(faults).toEqual([]);
  }, 240_000);
});

describe("in the inspector, why Allow waits starts on its card's line (W5-341)", () => {
  /*
   * Under a request's answers in Access's inspector, "Read the whole request
   * before allowing it: 1 more ask below. …" started on the inspector's edge,
   * 16 px left of the answers, the card and the stopped note above it (150 vs
   * 166 at 1280 x 800 at 200 % and at 740 x 680): it read as outside the card.
   */
  const sizes: readonly SeeSize[] = [{ name: "1100x732", width: 1100, height: 732 }, { name: "1280x800-at-200", width: 640, height: 400, scale: 2 }, { name: "740x680", width: 740, height: 680 }];
  it.each(["access-stopped", "access-one-request", "access-batch"])("%s: its words start where the answers' first edge and the card's do", async (state) => {
    const faults: string[] = [];
    let measured = 0;
    for (const system of SYSTEMS) {
      for (const size of sizes) {
        const { page, close } = await windowOf(size, system, "light", state);
        try {
          await settle(page);
          const found = await page.evaluate(() => {
            const card = document.querySelector("#inspector-request-body")?.getBoundingClientRect();
            const answer = document.querySelector("#inspector-request-answers .sv-btn")?.getBoundingClientRect();
            return ["#inspector-request-unread", "#inspector-request-inert"].flatMap((selector) => {
              const e = document.querySelector(selector);
              if (e === null || card === undefined || answer === undefined) return [];
              const range = document.createRange();
              range.selectNodeContents(e);
              const words = [...range.getClientRects()].find((one) => one.width > 0);
              return words === undefined ? [] : [{ selector, words: Math.round(words.left), card: Math.round(card.left), answer: Math.round(answer.left) }];
            });
          });
          for (const one of found) {
            measured += 1;
            if (Math.abs(one.words - one.answer) > 1 || Math.abs(one.words - one.card) > 1) faults.push(`${system} ${size.name}: ${one.selector}'s words start at ${String(one.words)}, the answers at ${String(one.answer)}, the card at ${String(one.card)}`);
          }
        } finally {
          await close();
        }
      }
    }
    expect(measured, "why Allow waits is drawn somewhere").toBeGreaterThan(0);
    expect(faults).toEqual([]);
  }, 600_000);
});

describe("an empty section says so under its heading, on its line (W5-343)", () => {
  /*
   * An empty table's sentence had a table's 12 px and an empty state's 20 px
   * and 24 px, and a paragraph's margin: on Access, "Nothing is waiting for
   * you." stood 16 px right of "Waiting for you" (229 vs 213 at 1100) and
   * 58 px under it, and each empty section was a tall box with a sentence
   * floating in it. In the inspector, "Nothing is waiting for you. A request
   * appears here…" stood 40 px under "Requests".
   */
  const sizes: readonly SeeSize[] = [{ name: "1100x732", width: 1100, height: 732 }, { name: "1280x800-at-200", width: 640, height: 400, scale: 2 }, { name: "740x680", width: 740, height: 680 }];
  it.each(["access-quiet", "access-not-a-person", "access-linux"])("%s: each empty section's sentence starts on its heading's line, a row's room under it", async (state) => {
    const faults: string[] = [];
    let measured = 0;
    for (const system of SYSTEMS) {
      for (const size of sizes) {
        const { page, close } = await windowOf(size, system, "light", state);
        try {
          await settle(page);
          const found = await page.evaluate(() => {
            const first = (e: Element | null) => {
              if (e === null) return undefined;
              const r = document.createRange();
              r.selectNodeContents(e);
              return [...r.getClientRects()].find((one) => one.width > 0);
            };
            const out: { where: string; words: number; line: number; under: number }[] = [];
            for (const empty of document.querySelectorAll(".sv-section .sv-table-empty")) {
              const section = empty.closest(".sv-section")!;
              const words = first(empty.querySelector("p") ?? empty);
              const title = first(section.querySelector(".sv-section-title"));
              const head = section.querySelector(".sv-section-head")?.getBoundingClientRect();
              if (words === undefined || title === undefined || head === undefined) continue;
              out.push({ where: (section.querySelector(".sv-section-title")?.textContent ?? "").trim(), words: Math.round(words.left), line: Math.round(title.left), under: Math.round(words.top - head.bottom) });
            }
            const empty = first(document.querySelector("#inspector-request-empty p, #inspector-request-empty"));
            const heading = document.querySelector("#inspector-request-heading");
            const headingWords = first(heading);
            if (empty !== undefined && heading !== null && headingWords !== undefined) out.push({ where: "the inspector's Requests", words: Math.round(empty.left), line: Math.round(headingWords.left), under: Math.round(empty.top - heading.getBoundingClientRect().bottom) });
            return out;
          });
          for (const one of found) {
            measured += 1;
            if (Math.abs(one.words - one.line) > 3) faults.push(`${system} ${size.name}: ${one.where}: the sentence starts at ${String(one.words)}, the heading's words at ${String(one.line)}`);
            if (one.under > 16) faults.push(`${system} ${size.name}: ${one.where}: the sentence is ${String(one.under)} px under the heading`);
          }
        } finally {
          await close();
        }
      }
    }
    expect(measured, "an empty section is drawn somewhere").toBeGreaterThan(0);
    expect(faults).toEqual([]);
  }, 240_000);
});

describe("in a narrow window, what is under a screen's title starts on its line (W5-344)", () => {
  /*
   * At 960 px and less the toolbar's padding went from 20 px to 16, and
   * nothing under it did: at 1280 x 800 at 200 % and 740 x 680, Session's
   * "Connect, look and act; …" and its form, and Access's sections, started
   * 4 px right of the title (170 vs 166). At 1100 they share its line.
   */
  const sizes: readonly SeeSize[] = [{ name: "1100x732", width: 1100, height: 732 }, { name: "1280x800-at-200", width: 640, height: 400, scale: 2 }, { name: "740x680", width: 740, height: 680 }];
  const cases = [
    { state: "session-empty", under: ".sv-modes-row", by: "words" },
    { state: "session-one", under: ".sv-modes-row", by: "words" },
    { state: "access-quiet", under: ".sv-access-sections > .sv-section", by: "box" },
    { state: "access-one-request", under: ".sv-access-sections > .sv-section", by: "box" },
  ] as const;
  it.each(cases)("$state: $under starts where the title's words do", async ({ state, under, by }) => {
    const faults: string[] = [];
    let measured = 0;
    for (const system of SYSTEMS) {
      for (const size of sizes) {
        const { page, close } = await windowOf(size, system, "light", state);
        try {
          await settle(page);
          const found = await page.evaluate(
            ([under, by]) => {
              const first = (e: Element | null) => {
                if (e === null) return undefined;
                const r = document.createRange();
                r.selectNodeContents(e);
                return [...r.getClientRects()].find((one) => one.width > 0);
              };
              const title = first(document.querySelector(".sv-toolbar-title"));
              const below = document.querySelector(under);
              const at = by === "box" ? below?.getBoundingClientRect() : first(below);
              return title === undefined || at === undefined || at.width === 0 ? undefined : { title: Math.round(title.left), below: Math.round(at.left) };
            },
            [under, by] as const,
          );
          if (found === undefined) continue;
          measured += 1;
          if (Math.abs(found.below - found.title) > 1) faults.push(`${system} ${size.name}: ${under} starts at ${String(found.below)}, the title's words at ${String(found.title)}`);
        } finally {
          await close();
        }
      }
    }
    expect(measured, "the screen is drawn somewhere").toBeGreaterThan(0);
    expect(faults).toEqual([]);
  }, 240_000);
});

describe("Session's top reads as a column: Back to Do, what the mode does, then room before the list's heading (W5-370)", () => {
  /*
   * In Record, at every size, the mode row set "Back to Do" and "Yam writes
   * down what you do, as steps you can run again." on one line, the sentence
   * starting at 276 where the title's words start at 170 (at 740), and "Flows
   * to record" sat 9 px under it. In Do, "Open sessions" sat 2 px under "Connect,
   * look and act; …". What the mode does now starts on the title's line under
   * Back to Do, as Do's does, and the list's heading has room above it.
   */
  const sizes: readonly SeeSize[] = [{ name: "1100x732", width: 1100, height: 732 }, { name: "1280x800-at-200", width: 640, height: 400, scale: 2 }, { name: "740x680", width: 740, height: 680 }];
  const cases = [
    { state: "session-record", heading: "Flows to record" },
    { state: "session-one", heading: "Open sessions" },
  ] as const;
  it.each(cases)("$state: the mode's words on the title's line, and room above $heading", async ({ state, heading }) => {
    const faults: string[] = [];
    let measured = 0;
    for (const system of SYSTEMS) {
      for (const size of sizes) {
        const { page, close } = await windowOf(size, system, "light", state);
        try {
          await settle(page);
          const found = await page.evaluate((heading) => {
            const words = (e: Element | null | undefined) => {
              if (e === null || e === undefined) return undefined;
              const r = document.createRange();
              r.selectNodeContents(e);
              const all = [...r.getClientRects()].filter((one) => one.width > 0);
              return all.length === 0 ? undefined : { left: Math.round(Math.min(...all.map((one) => one.left))), top: Math.round(Math.min(...all.map((one) => one.top))), bottom: Math.round(Math.max(...all.map((one) => one.bottom))) };
            };
            const title = words(document.querySelector(".sv-toolbar-title"));
            const explain = words(document.querySelector("#session-mode-explain"));
            // The way back starts at its arrow, before its words (W5-337).
            const back = words(document.querySelector("#session-back-to-do .sv-btn-icon") ?? document.querySelector("#session-back-to-do .sv-btn-label") ?? document.querySelector("#session-back-to-do"));
            const head = words([...document.querySelectorAll(".sv-main caption, .sv-main .sv-table-caption")].find((one) => (one.textContent ?? "").trim() === heading));
            return title === undefined || explain === undefined || head === undefined ? undefined : { title, explain, back, head };
          }, heading);
          if (found === undefined) continue;
          measured += 1;
          const at = `${system} ${size.name}`;
          if (Math.abs(found.explain.left - found.title.left) > 1) faults.push(`${at}: what the mode does starts at ${String(found.explain.left)}, the title's words at ${String(found.title.left)}`);
          if (found.back !== undefined && Math.abs(found.back.left - found.title.left) > 1) faults.push(`${at}: Back to Do starts at ${String(found.back.left)}, the title's words at ${String(found.title.left)}`);
          if (found.back !== undefined && found.explain.top < found.back.bottom) faults.push(`${at}: what the mode does is beside Back to Do, not under it`);
          const room = found.head.top - found.explain.bottom;
          if (room < 14) faults.push(`${at}: ${heading} is ${String(room)} px under what the mode does`);
        } finally {
          await close();
        }
      }
    }
    expect(measured, "the screen is drawn somewhere").toBeGreaterThan(0);
    expect(faults).toEqual([]);
  }, 240_000);
});

describe("the inspector's \"It may ask to use this computer\" switch starts on its cards' line (W5-371)", () => {
  /*
   * Connect an agent's switch sat flush with the inspector's edge, its knob at
   * 815 where the cards above and under it start at 833 (1100), 150 against 168
   * at 740: the one control in the section 18 px left of everything else in it.
   */
  const sizes: readonly SeeSize[] = [{ name: "1100x732", width: 1100, height: 732 }, { name: "1280x800-at-200", width: 640, height: 400, scale: 2 }, { name: "740x680", width: 740, height: 680 }];
  it.each(["session-one"])("%s: the switch's knob on the cards' line", async (state) => {
    const faults: string[] = [];
    let measured = 0;
    for (const system of SYSTEMS) {
      for (const size of sizes) {
        const { page, close } = await windowOf(size, system, "light", state);
        try {
          await settle(page);
          const found = await page.evaluate(() => {
            const knob = document.querySelector("#agent-computer-profile .sv-switch-knob")?.getBoundingClientRect();
            const card = document.querySelector("#agent-pairing")?.getBoundingClientRect();
            return knob === undefined || card === undefined || knob.width === 0 || card.width === 0 ? undefined : { knob: Math.round(knob.left), card: Math.round(card.left) };
          });
          if (found === undefined) continue;
          measured += 1;
          if (Math.abs(found.knob - found.card) > 1) faults.push(`${system} ${size.name}: the switch's knob at ${String(found.knob)}, its cards at ${String(found.card)}`);
        } finally {
          await close();
        }
      }
    }
    expect(measured, "the switch is drawn somewhere").toBeGreaterThan(0);
    expect(faults).toEqual([]);
  }, 240_000);
});

describe("a screen's title keeps a readable measure beside its bar, or the bar goes under it (W5-373)", () => {
  /*
   * At 960 px and less a toolbar wraps, and its heading took what the bar
   * left: at 1280 x 800 at 200 % on the Mac, stopped Access's "2 agents
   * connected · 1 request waiting · 1 permission given · every agent stopped"
   * took three lines of 27 characters in the 203 px beside "Let agents act
   * again", and Import's title "Import prototype database" two lines in 199.
   * Beside its bar a heading is now as wide as its own words or 30ch,
   * whichever is less; where the two do not fit side by side, the bar goes
   * under it. A heading of a few words keeps its bar beside it.
   */
  const sizes: readonly SeeSize[] = [{ name: "1280x800-at-200", width: 640, height: 400, scale: 2 }, { name: "740x680", width: 740, height: 680 }];
  const states = ["access-stopped", "access-not-a-person", "import", "access-checking", "access-unreachable", "access-quiet", "session-one", "session-record", "runs", "run", "flows", "heal", "bindings", "settings"] as const;
  it("beside its bar, no heading is narrower than its words or 30ch, on any screen", async () => {
    const faults: string[] = [];
    let beside = 0;
    let under = 0;
    for (const system of SYSTEMS) {
      for (const size of sizes) {
        for (const state of states) {
          const { page, close } = await windowOf(size, system, "light", state);
          try {
            await settle(page);
            const found = await page.evaluate(() => {
              const bar = document.querySelector(".sv-toolbar");
              const heading = bar?.querySelector<HTMLElement>(".sv-toolbar-heading");
              if (bar === null || bar === undefined || heading === null || heading === undefined) return undefined;
              const first = [...(bar.querySelector(".sv-shed-bar")?.children ?? [])].find((one) => one.getBoundingClientRect().width > 0 && getComputedStyle(one).visibility !== "hidden");
              if (first === undefined) return undefined;
              const box = heading.getBoundingClientRect();
              const measure = (node: HTMLElement): number => {
                node.style.cssText = "position:absolute;visibility:hidden;left:0;top:0;flex:none;min-width:0;width:max-content";
                bar.append(node);
                const width = node.getBoundingClientRect().width;
                node.remove();
                return width;
              };
              const zeros = document.createElement("span");
              zeros.textContent = "0".repeat(30);
              zeros.style.font = getComputedStyle(heading).font;
              return {
                beside: first.getBoundingClientRect().top < box.bottom - 1,
                width: Math.round(box.width),
                words: Math.round(measure(heading.cloneNode(true) as HTMLElement)),
                thirty: Math.round(measure(zeros)),
                what: (heading.textContent ?? "").trim().slice(0, 40),
              };
            });
            if (found === undefined) continue;
            if (!found.beside) {
              under += 1;
              continue;
            }
            beside += 1;
            const floor = Math.min(found.words, found.thirty);
            if (found.width < floor - 1) faults.push(`${system} ${size.name} ${state}: "${found.what}" is ${String(found.width)} px beside its bar; its words need ${String(found.words)}, 30ch is ${String(found.thirty)}`);
          } finally {
            await close();
          }
        }
      }
    }
    expect(beside, "some bars are beside their heading").toBeGreaterThan(0);
    expect(under, "some bars are under their heading").toBeGreaterThan(0);
    expect(faults).toEqual([]);
  }, 600_000);

  it("a heading of a few words keeps its bar beside it", async () => {
    const faults: string[] = [];
    for (const system of SYSTEMS) {
      for (const state of ["access-checking", "access-unreachable"] as const) {
        const { page, close } = await windowOf(sizes[0]!, system, "light", state);
        try {
          await settle(page);
          const beside = await page.evaluate(() => {
            const heading = document.querySelector(".sv-toolbar-heading")!.getBoundingClientRect();
            const first = [...(document.querySelector(".sv-toolbar .sv-shed-bar")?.children ?? [])].find((one) => one.getBoundingClientRect().width > 0);
            return first !== undefined && first.getBoundingClientRect().top < heading.bottom - 1;
          });
          if (!beside) faults.push(`${system} ${state}: its bar went under a heading of a few words`);
        } finally {
          await close();
        }
      }
    }
    expect(faults).toEqual([]);
  }, 120_000);
});
