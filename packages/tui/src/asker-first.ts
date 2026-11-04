/**
 * Whose request waits, said in the chip before another agent's work (W5-945;
 * the desktop's W5-942, in the same words). With two Claude Codes and #2
 * asking, the chip said "Claude Code #1: waits for your hands" while #2's
 * request was what panel 2 offered to allow: a person reading the chip and
 * then the panel could take the request for #1's. The asker leads, the work
 * comes second, and the fewest words still say a request waits, never only
 * the other agent. Its kind is kept, so `^x stop` stays.
 *
 * Where screens' chip already leads with a request, nothing is added: it says
 * this itself there (c87, for the agent at work).
 */
import type { AccessState, chipOf } from "@svatah/yam-screens";

type Chip = ReturnType<typeof chipOf>;

const LEADS = /'s request waits|'s \d+ requests wait|\d+ requests? waiting/;
const nameOf = (agent: string): string => agent.replace(/^(?:Unpaired|An unpaired) /, "");

export function askerFirst(state: AccessState | undefined, chip: Chip): Chip {
  if (state === undefined || (chip.kind !== "paused" && chip.kind !== "controlling") || chip.agent === undefined || chip.agent === "" || LEADS.test(chip.words)) return chip;
  const agent = nameOf(chip.agent);
  const others = state.requests.filter((one) => one.name !== agent);
  if (others.length === 0) return chip;
  const askers = [...new Set(others.map((one) => one.name))];
  const count = others.length === 1 ? "1 request waiting" : `${String(others.length)} requests waiting`;
  const lead = askers.length !== 1 ? count : others.length === 1 ? `${askers[0]!}'s request waits` : `${askers[0]!}'s ${String(others.length)} requests wait`;
  // The work second, only in words that name whose it is: "Allowed: waiting" after another's request read as that request's.
  const shorter = (chip.shorter ?? []).filter((one) => one.includes(agent));
  const place = chip.target === undefined || shorter.some((one) => one.startsWith(`${agent} in ${chip.target!}`)) ? [] : [`${agent} in ${chip.target}`];
  const work = [...place, ...shorter];
  return { ...chip, words: `${lead} · ${chip.words}`, shorter: [...new Set([...work.map((one) => `${lead} · ${one}`), lead, count])] };
}
