/**
 * One open of a project at a time (W5-1001).
 *
 * Two presses of "Start Yam's service again", 180 ms apart, started two
 * `yam serve` for one project: the service is kept only once its handshake has
 * come back, so the second press found none, closed nothing and spawned again,
 * and `service` kept only the last, leaving the first running unheld. An open
 * of a directory while one is starting now joins it, and is answered what it
 * is answered. Once it has settled, a press opens again, as it did.
 */
import { resolve } from "node:path";

export function oneOpenPerDirectory<T>(open: (directory: string, remember: boolean) => Promise<T>): (directory: string, remember?: boolean) => Promise<T> {
  const starting = new Map<string, Promise<T>>();
  return async (directory, remember = true) => {
    const key = resolve(directory);
    const joining = starting.get(key);
    if (joining !== undefined) return await joining;
    const attempt = open(directory, remember);
    starting.set(key, attempt);
    try {
      return await attempt;
    } finally {
      if (starting.get(key) === attempt) starting.delete(key);
    }
  };
}
