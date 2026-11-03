/**
 * The keys sheet (`?`; LLD §13.7, the App-Session and UX-1 to UX-4 artboards'
 * status bar, which says "? keys").
 *
 * A button draws its accelerator beside its label and hides it from a screen
 * reader, because "Run command enter" reads the key as part of the name
 * (`controls.tsx`). This is where the keys are said instead: the keys of the
 * screen in front, and the window's own. The cockpit's `?` draws the same
 * list (`packages/tui`), from its key map.
 *
 * The rows come in as props, as the palette's do: this package may not import
 * the screen model, so the sheet cannot have an opinion about which keys exist.
 * The app passes only keys it binds (`apps/desktop/test/keys-reach.test.tsx`).
 *
 * On Radix's `Dialog`, as the palette is: the focus trap, `Escape` and a named
 * `role="dialog"`. Radix gives focus back to a `Dialog.Trigger`, and the sheet
 * has none — `?` opens it from anywhere — so it gives focus back itself, to
 * wherever it was when the sheet opened.
 */
import * as Dialog from "@radix-ui/react-dialog";
import { useEffect, useRef, useState } from "react";
import { Kbd } from "./controls.js";
import { portalHost } from "./portal.js";

/** One key and what it does, in the words and key names the window uses. */
export interface KeysSheetRow {
  readonly keys: string;
  readonly label: string;
}

/** A group of keys under a heading: "On Flows", "Everywhere". */
export interface KeysSheetSection {
  readonly title: string;
  readonly rows: readonly KeysSheetRow[];
}

export interface KeysSheetProps {
  readonly open: boolean;
  readonly sections: readonly KeysSheetSection[];
  readonly onClose: () => void;
  /** The id the desktop adapters address the dialog by. */
  readonly id?: string;
}

export function KeysSheet(props: KeysSheetProps): React.JSX.Element {
  const id = props.id ?? "keys-sheet";
  const [host, setHost] = useState<HTMLElement | undefined>(() => portalHost());
  useEffect(() => {
    setHost((one) => one ?? portalHost());
  }, []);
  const before = useRef<HTMLElement | null>(null);
  const sections = props.sections.filter((one) => one.rows.length > 0);

  return (
    <Dialog.Root
      open={props.open}
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <Dialog.Portal {...(host === undefined ? {} : { container: host })}>
        <Dialog.Overlay className="sv-keys-sheet-overlay" />
        <Dialog.Content
          className="sv-keys-sheet"
          id={id}
          aria-describedby={undefined}
          onOpenAutoFocus={() => {
            const active = document.activeElement;
            before.current = active instanceof HTMLElement && active !== document.body ? active : null;
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            before.current?.focus();
            before.current = null;
          }}
        >
          <div className="sv-keys-sheet-head">
            <Dialog.Title className="sv-keys-sheet-title">Keys</Dialog.Title>
            <Dialog.Close asChild>
              <button type="button" id={`${id}-close`} className="sv-btn sv-btn-ghost">
                <span className="sv-btn-label">Close</span>
                <Kbd aria-hidden>Esc</Kbd>
              </button>
            </Dialog.Close>
          </div>
          <div className="sv-keys-sheet-body">
            {sections.map((section, at) => (
              <section key={section.title} aria-labelledby={`${id}-section-${String(at)}`}>
                <h3 className="sv-keys-sheet-section" id={`${id}-section-${String(at)}`}>
                  {section.title}
                </h3>
                <dl className="sv-keys-sheet-list">
                  {section.rows.map((row) => (
                    <div className="sv-keys-sheet-row" key={`${row.keys} ${row.label}`}>
                      <dt>
                        <Kbd>{row.keys}</Kbd>
                      </dt>
                      <dd>{row.label}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            ))}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
