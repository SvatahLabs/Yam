/**
 * What the X11 scenarios read from the person's `yam access watch`
 * (scripts/display-scenarios.mjs).
 */

/**
 * The id of the first request in `said`, the watch's text, once it is there
 * whole; undefined before. Since W5-155 the watch keeps the id at the end of
 * the request's sentence, "(risk high, id ar_…)", so a ")" ends it; when it
 * led the line, a space did.
 */
export function requestIn(said) {
  return /(ar_[0-9a-z]+)[)\s]/.exec(said)?.[1];
}
