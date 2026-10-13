/** One thing a person would trip on, by rule (EX-03). */
export interface Violation {
  readonly rule: "overlap" | "clip" | "reach" | "target" | "in-view" | "broken-word" | "word-per-line" | "heading" | "disabled" | "primary" | "repeat" | "empty-column";
  /** The element, by id or by its nearest id and its words. */
  readonly a: string;
  /** The other element, for an overlap. */
  readonly b?: string;
  readonly detail: string;
}

/** A string the page drew, for the words check (EX-04). */
export interface SeenString {
  readonly text: string;
  readonly where: string;
  readonly source: "text" | "aria-label" | "placeholder";
  /** Inside `code`, `kbd` or `[data-command]`: a command a person may type. */
  readonly code: boolean;
  /** Inside `[data-yours]`: the person's own content, not Yam's words. */
  readonly yours: boolean;
}

export interface Seen {
  readonly violations: readonly Violation[];
  readonly strings: readonly SeenString[];
  readonly size: { readonly width: number; readonly height: number };
}

export declare function measure(options?: { tolerance?: number }): Seen;
