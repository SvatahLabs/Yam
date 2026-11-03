/**
 * What the X11 scenarios read from the person's `yam access watch`
 * (scripts/display-scenarios.mjs).
 */

/**
 * The id of the first request in `said`, the watch's text, once it is there
 * whole; undefined before. Since W5-294 the watch says it once, in the
 * command under the request's keys, "To allow it from another terminal: yam
 * access approve ar_…", or in the sentence that says to run that command
 * elsewhere while an agent may type into a terminal: the end of a line or a
 * space ends it. Before, it was in the request's sentence, "(risk high, id
 * ar_…)", where a ")" ended it.
 */
export function requestIn(said) {
  return /(ar_[0-9a-z]+)[)\s]/.exec(said)?.[1];
}
