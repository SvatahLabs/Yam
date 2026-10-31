/**
 * Whether this computer is a virtual machine, for what may only be done in a
 * guest (W4-145).
 *
 * A screenshot through `screencapture` takes a box of the whole screen,
 * whatever is drawn there: retaken on the owner's Mac, the shoot script's AX
 * shot captured the owner's own window. macOS sets `kern.hv_vmm_present` to 1
 * in a virtual machine (Virtualization.framework's guests among them) and 0 on
 * a computer of its own; nothing else counts as a guest.
 *
 * @param {string} platform  `process.platform`.
 * @param {(name: string) => string | undefined} sysctl  Reads a sysctl by name; undefined when it cannot.
 * @returns {boolean}
 */
export function inGuest(platform, sysctl) {
  if (platform !== "darwin") return false;
  return sysctl("kern.hv_vmm_present")?.trim() === "1";
}
