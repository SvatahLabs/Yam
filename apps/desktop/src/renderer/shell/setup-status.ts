/**
 * What the Access screen's setup panel says (D3): whether Yam's broker runs
 * under Yam, and each macOS permission still missing, with the System
 * Settings pane that grants it.
 *
 * The owner's direction (2026-11-10): one-click setup. A person who pressed
 * "Connect Claude Code" needs to see, in the same place, what is still in the
 * way: the broker under another program, or a permission macOS has not given.
 */
import type { AccessState } from "@svatah/yam-screens";

/** The four macOS permissions computer control uses, as the doctor names them. */
export const MAC_PERMISSIONS = ["Accessibility", "Screen Recording", "Input Monitoring", "Automation"] as const;

/** The System Settings pane for each, where a row did not carry its own. */
export const MAC_PANES: Readonly<Record<(typeof MAC_PERMISSIONS)[number], string>> = {
  Accessibility: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility",
  "Screen Recording": "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
  "Input Monitoring": "x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent",
  Automation: "x-apple.systempreferences:com.apple.preference.security?Privacy_Automation",
};

/** What each one is for, in a person's words (HM-08): a permission named alone does not say why Yam needs it. */
export const MAC_USES: Readonly<Record<(typeof MAC_PERMISSIONS)[number], string>> = {
  Accessibility: "to click, type and drive applications",
  "Screen Recording": "to see the screen",
  "Input Monitoring": "to notice when you take the keyboard or mouse back",
  Automation: "to reach other applications through System Events",
};

export interface BrokerUnder {
  readonly under: "yam" | "other" | "none";
  readonly where?: string;
  /** For `other`: a copy of Yam that has closed left it. */
  readonly left?: boolean;
  readonly platform: string;
}

export interface SetupStatus {
  /** One sentence on where Yam's background service runs. */
  readonly broker: string;
  /** Whether that is under Yam. */
  readonly underYam: boolean;
  /** Each missing macOS permission, once, with its pane. */
  readonly missing: ReadonlyArray<{ readonly permission: string; readonly settings: string; readonly use: string }>;
}

export function setupStatus(os: AccessState["os"], broker: BrokerUnder): SetupStatus {
  /*
   * macOS is named only on a Mac (0.2.6 fix 4, N6): Ubuntu's Set up said "the
   * macOS permissions it needs are Yam's", about permissions it does not have.
   */
  const mac = broker.platform === "darwin";
  const started = `Computer control was started by ${broker.where ?? "another program"}, not Yam`;
  const takeOver = "End the agent's session there, then quit and reopen Yam: Yam takes it over.";
  const sentence =
    broker.under === "yam"
      ? mac
        ? "Computer control runs inside Yam, so the macOS permissions it needs are Yam's."
        : "Computer control runs inside Yam."
      : broker.under === "other" && broker.left === true
        ? "Yam was closed while an agent was connected, and that agent still uses the computer control it left running. Live view does not work there. When the agent's session ends, Yam takes over by itself."
      : broker.under === "other"
        ? mac
          ? `${started}, so macOS checks that program's permissions instead of Yam's. ${takeOver}`
          : `${started}. ${takeOver}`
        : "Computer control is not running yet. Yam starts it inside itself when an agent first connects.";
  if (broker.platform !== "darwin") return { broker: sentence, underYam: broker.under === "yam", missing: [] };
  const missing: Array<{ permission: string; settings: string; use: string }> = [];
  for (const permission of MAC_PERMISSIONS) {
    const rows = os.filter((row) => row.permission === permission);
    if (rows.length === 0 || rows.every((row) => row.state === "granted" || row.state === "not-applicable")) continue;
    missing.push({ permission, settings: rows.find((row) => row.settings !== undefined)?.settings ?? MAC_PANES[permission], use: MAC_USES[permission] });
  }
  return { broker: sentence, underYam: broker.under === "yam", missing };
}
