/** The lines of an npm debug log about the identity of a publish, and the requests the registry refused. */
export declare function identityLines(log: string): string[];
/** The newest debug log among the names in npm's log directory; undefined when there is none. */
export declare function newestDebugLog(names: readonly string[]): string | undefined;
