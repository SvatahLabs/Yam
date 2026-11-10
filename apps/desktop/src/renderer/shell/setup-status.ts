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

export interface BrokerUnder {
  readonly under: "yam" | "other" | "none";
  readonly where?: string;
  readonly platform: string;
}

export interface SetupStatus {
  /** One sentence on where Yam's background service runs. */
  readonly broker: string;
  /** Whether that is under Yam. */
  readonly underYam: boolean;
  /** Each missing macOS permission, once, with its pane. */
  readonly missing: ReadonlyArray<{ readonly permission: string; readonly settings: string }>;
}

export function setupStatus(os: AccessState["os"], broker: BrokerUnder): SetupStatus {
  const sentence =
    broker.under === "yam"
      ? "Yam's background service runs under Yam, so macOS asks about Yam."
      : broker.under === "other"
        ? `Yam's background service was started by ${broker.where ?? "another program"}, not Yam, so macOS asks about that program. With no session open, Yam takes it over when it next starts.`
        : "Yam's background service is not running yet; Yam starts it under itself.";
  if (broker.platform !== "darwin") return { broker: sentence, underYam: broker.under === "yam", missing: [] };
  const missing: Array<{ permission: string; settings: string }> = [];
  for (const permission of MAC_PERMISSIONS) {
    const rows = os.filter((row) => row.permission === permission);
    if (rows.length === 0 || rows.every((row) => row.state === "granted" || row.state === "not-applicable")) continue;
    missing.push({ permission, settings: rows.find((row) => row.settings !== undefined)?.settings ?? MAC_PANES[permission] });
  }
  return { broker: sentence, underYam: broker.under === "yam", missing };
}
