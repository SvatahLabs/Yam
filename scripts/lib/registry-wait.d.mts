export interface PublishedPackage {
  name: string;
  version: string;
}
export interface WaitResult {
  ok: boolean;
  missing: PublishedPackage[];
  waitedMs: number;
}
/** Ask until every package is listed on the registry, or the limit has passed. */
export declare function waitUntilListed(options: {
  packages: readonly PublishedPackage[];
  listed: (one: PublishedPackage) => boolean;
  sleep: (ms: number) => Promise<void>;
  now?: () => number;
  timeoutMs: number;
  everyMs: number;
  say?: (line: string) => void;
}): Promise<WaitResult>;
