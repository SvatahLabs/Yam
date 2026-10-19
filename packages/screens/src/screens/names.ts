/**
 * A name as a person reads it, to compare one with another (design §7.1;
 * W2U-32, W3A-27).
 *
 * The fold is the contract's (`@svatah/yam-schema`, names.ts), so the views
 * and the broker read a name alike (W3A-83): the views mark a client that
 * gives a paired agent's name, and the broker refuses a script a holder's
 * name that reads as someone else's.
 */
// The browser-safe entry: the package's index carries Node's `crypto`, which the app's renderer cannot bundle.
export { foldName, lettersAsRead } from "@svatah/yam-schema/names";
