/**
 * The cockpit's rule for two agents of one name (W5-906), in the app (W5-1181).
 *
 * This is packages/tui/src/told-apart.ts as it stands, below this note: the
 * app's window had no such rule, so its Agents list drew two connected
 * agents that both call themselves "claude-code" as two identical rows, each
 * with its own Stop, while the cockpit numbered them. The app cannot import
 * the cockpit (an Ink package), and the rule belongs in screens beside
 * agentName; until it moves there (R/c122/c123-note.md), the two copies say
 * one thing and the app's frame test (agents-told-apart) holds this one to it.
 */

/**
 * Two agents of one name, told apart one way everywhere they are named
 * (W5-906): by the order they connected in, "Claude Code #1" for the one that
 * connected first. The top bar's chip said "Claude Code in TextEdit: waits for
 * your hands", panel 2 "Claude Code will move and click…", pane 3 "Request
 * from Claude Code", and Recent "Claude Code", with two of them connected;
 * Agents said a time at 111x33 and "#1/#2" in the list's order at 80x24 and
 * 120x40. A person allowing an act could not tell which of the two asked.
 *
 * A number, not the time it connected: two that connect in one minute have one
 * time, and "#2" fits beside its state in pane 1 and in the chip at 80
 * columns. The order is by when each connected (its own `since`, or its first
 * connection's), so it does not change as the list is sorted.
 */
import { agentName, type AccessState } from "@svatah/yam-screens";

type Agent = AccessState["agents"][number];

const nameOf = (one: Agent): string => (one.folder === undefined ? one.name : `${one.name} in ${one.folder}`);
const connectedAt = (one: Agent): number => {
  const at = Date.parse(one.since ?? one.connections?.find((each) => each.since !== undefined)?.since ?? "");
  return Number.isNaN(at) ? Number.POSITIVE_INFINITY : at;
};

/** Each agent's name, and the name it is told apart by, under every id it is known by: its own and its connections'. */
function tags(state: AccessState): ReadonlyMap<string, { readonly name: string; readonly told: string; readonly group: string }> {
  const groups = new Map<string, Agent[]>();
  /*
   * Among those connected now: one that is gone is no longer asked about, and
   * one nobody paired is told apart by its mark, "Unpaired Claude Code" (W3A-21).
   */
  for (const one of state.agents.filter((each) => each.connected)) {
    const key = `${one.paired ? "" : "unpaired:"}${nameOf(one)}`;
    groups.set(key, [...(groups.get(key) ?? []), one]);
  }
  const told = new Map<string, { name: string; told: string; group: string }>();
  for (const [key, group] of groups) {
    if (group.length < 2) continue;
    // Stable: two with no time keep the list's order, after those with one.
    [...group]
      .sort((a, b) => connectedAt(a) - connectedAt(b))
      .forEach((one, at) => {
        const tag = { name: one.name, told: `${one.name} #${String(at + 1)}`, group: key };
        for (const id of [one.id, ...(one.connections ?? []).map((each) => each.id)]) told.set(id, tag);
      });
  }
  return told;
}

/** Who asked each request the state lists, by its id: the ids the asker is known by (W5-1204). */
export function askersOf(state: AccessState | undefined): ReadonlyMap<string, ReadonlyArray<string | undefined>> {
  const asker = new Map<string, ReadonlyArray<string | undefined>>();
  for (const one of state?.requests ?? []) asker.set(one.id, [one.agent, one.principal]);
  for (const one of state?.presence ?? []) for (const act of [one.allowed, one.notRun]) if (act?.agent !== undefined) asker.set(act.request, [act.agent]);
  return asker;
}

/** A name in a sentence, as a word of its own, and not already told apart: "claude-code's", not "claude-code #2" or "my-claude-code". */
const nameIn = (name: string): RegExp => new RegExp(`(?<![\\w-])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-]| #\\d)`);

/**
 * The access state with each of two same-named agents called by its number
 * wherever it is named (W5-906). `asked` is who asked the requests the
 * window saw before (W5-1204): one answered leaves the list, and its line in
 * Recent kept "claude-code" while Access and Agents said #1 and #2.
 */
export function toldApart(state: AccessState, asked?: ReadonlyMap<string, ReadonlyArray<string | undefined>>): AccessState;
export function toldApart(state: AccessState | undefined, asked?: ReadonlyMap<string, ReadonlyArray<string | undefined>>): AccessState | undefined;
export function toldApart(state: AccessState | undefined, asked: ReadonlyMap<string, ReadonlyArray<string | undefined>> = new Map()): AccessState | undefined {
  if (state === undefined || state.error !== undefined) return state;
  const told = tags(state);
  if (told.size === 0) return state;
  const of = (...ids: ReadonlyArray<string | undefined>): { readonly name: string; readonly told: string } | undefined => ids.map((id) => (id === undefined ? undefined : told.get(id))).find((one) => one !== undefined);
  const named = (name: string, ...ids: ReadonlyArray<string | undefined>): string => (of(...ids)?.name === name ? of(...ids)!.told : name);
  // A label, "Claude Code (MCP)", read by its name (agentName): its name's words become the told ones.
  const labelled = (label: string, ...ids: ReadonlyArray<string | undefined>): string => {
    const tag = of(...ids);
    return tag === undefined || agentName(label).name !== tag.name ? label : label.replace(tag.name, tag.told);
  };
  // Which agent a line of Recent is about, by the request it asked or ended: listed now, or seen before.
  const asker = new Map([...asked, ...askersOf(state)]);
  /*
   * A line of Recent, told apart where it names the agent (W5-1204): in the
   * agent's column ("claude-code #2 asked to …"), or in its sentence when the
   * column is someone else's ("You allowed claude-code #2's request to …").
   */
  const recentLine = (one: AccessState["recent"][number]): AccessState["recent"][number] => {
    const ids = one.request === undefined ? undefined : asker.get(one.request);
    const tag = ids === undefined ? undefined : of(...ids);
    if (tag === undefined) return one;
    const agent = labelled(one.agent, ...ids!);
    if (agent !== one.agent) return { ...one, agent, ...(one.unpaired === undefined ? {} : { unpaired: one.unpaired.replace(nameIn(tag.name), tag.told) }) };
    return {
      ...one,
      summary: one.summary.replace(nameIn(tag.name), tag.told),
      ...(one.unpaired === undefined ? {} : { unpaired: one.unpaired.replace(nameIn(tag.name), tag.told) }),
      ...(one.about === tag.name ? { about: tag.told } : {}),
    };
  };
  /*
   * Listed in the order of their numbers (W5-947): the broker listed #2 above
   * #1, and the list read against what it says. Each group's rows keep the
   * places the group had in the list, and fill them by number.
   */
  const renamed = state.agents.map((one) => (told.has(one.id) ? { ...one, name: told.get(one.id)!.told, label: labelled(one.label, one.id) } : one));
  const numberOf = (one: Agent): number => Number(/ #(\d+)$/.exec(told.get(one.id)?.told ?? "")?.[1] ?? Number.NaN);
  const groupOf = (one: Agent): string | undefined => told.get(one.id)?.group;
  const agents = renamed.map((one, at) => {
    const group = groupOf(state.agents[at]!);
    if (group === undefined) return one;
    const members = renamed.filter((each, where) => groupOf(state.agents[where]!) === group && told.get(each.id) !== undefined);
    const places = renamed.map((_, where) => where).filter((where) => groupOf(state.agents[where]!) === group);
    const sorted = [...members].sort((a, b) => numberOf(a) - numberOf(b));
    return sorted[places.indexOf(at)] ?? one;
  });
  return {
    ...state,
    agents,
    requests: state.requests.map((one) => ({ ...one, name: named(one.name, one.agent, one.principal) })),
    grants: state.grants.map((one) => ({ ...one, name: named(one.name, one.agent, one.principal) })),
    shares: state.shares.map((one) => ({ ...one, name: named(one.name, one.agent) })),
    ...(state.presence === undefined
      ? {}
      : {
          presence: state.presence.map((one) => ({
            ...one,
            ...(one.allowed === undefined ? {} : { allowed: { ...one.allowed, by: labelled(one.allowed.by, one.allowed.agent) } }),
            ...(one.notRun === undefined ? {} : { notRun: { ...one.notRun, by: labelled(one.notRun.by, one.notRun.agent) } }),
          })),
        }),
    ...(state.input === undefined ? {} : { input: { ...state.input, by: labelled(state.input.by, state.input.agent) } }),
    recent: state.recent.map(recentLine),
  };
}
