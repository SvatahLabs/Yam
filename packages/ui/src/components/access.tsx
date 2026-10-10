/**
 * The two primitives the Access screen needs and the library lacked
 * (computer-control design §16.2; CA-U03): a confirmation dialog and a switch.
 *
 * Both follow the named-control rule (`named.ts`): a label a person reads and
 * an id a flow sentence or an accessibility client can find it by.
 */
import { useEffect, useRef } from "react";
import { requireNamed, type Named } from "../named.js";

export interface ConfirmDialogProps extends Named {
  readonly open: boolean;
  /** What will happen, in a sentence or two; the label is the question. */
  readonly body?: React.ReactNode;
  readonly confirmLabel: string;
  readonly cancelLabel?: string;
  /** A confirmation that lowers nothing — granting, asking the OS — is drawn as danger. */
  readonly danger?: boolean;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}

/**
 * Ask before doing something that cannot be taken back quietly — asking macOS
 * for a permission it asks about only once per program, granting a shell.
 *
 * Focus goes to Cancel, never to the confirming button: Enter on arrival must
 * not do the thing the dialog exists to slow down. Escape cancels.
 */
export function ConfirmDialog(props: ConfirmDialogProps): React.JSX.Element | null {
  const label = requireNamed("ConfirmDialog", props);
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (props.open) cancel.current?.focus();
  }, [props.open]);
  if (!props.open) return null;
  return (
    <div
      className="sv-picker sv-confirm"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby={`${props.id}-title`}
      {...(props.body === undefined ? {} : { "aria-describedby": `${props.id}-body` })}
      id={props.id}
      onKeyDown={(event) => {
        if (event.key === "Escape") props.onCancel();
      }}
    >
      <h2 id={`${props.id}-title`}>{label}</h2>
      {props.body === undefined ? null : (
        <div className="sv-confirm-body" id={`${props.id}-body`}>
          {props.body}
        </div>
      )}
      <div className="sv-confirm-actions">
        <button type="button" ref={cancel} id={`${props.id}-cancel`} className="sv-btn" onClick={props.onCancel}>
          {props.cancelLabel ?? "Cancel"}
        </button>
        <button
          type="button"
          id={`${props.id}-confirm`}
          className={props.danger === true ? "sv-btn sv-btn-danger" : "sv-btn"}
          onClick={props.onConfirm}
        >
          {props.confirmLabel}
        </button>
      </div>
    </div>
  );
}

export interface SwitchProps extends Named {
  readonly checked: boolean;
  readonly disabled?: boolean;
  /** A sentence beside it, read after the name rather than as part of it. */
  readonly hint?: string;
  readonly onChange?: (checked: boolean) => void;
}

/**
 * On or off, said as a switch (`role="switch"`, `aria-checked`): a setting
 * that takes effect at once, unlike a checkbox in a form that waits for Save.
 */
export function Switch(props: SwitchProps): React.JSX.Element {
  const label = requireNamed("Switch", props);
  const hintId = `${props.id}-hint`;
  return (
    <div className="sv-switch-row">
      <button
        type="button"
        role="switch"
        id={props.id}
        className={props.checked ? "sv-switch sv-switch-on" : "sv-switch"}
        aria-checked={props.checked}
        disabled={props.disabled === true}
        {...(props.hint === undefined ? {} : { "aria-describedby": hintId })}
        onClick={() => props.onChange?.(!props.checked)}
      >
        <span className="sv-switch-knob" aria-hidden="true" />
        <span className="sv-switch-label">{label}</span>
      </button>
      {props.hint === undefined ? null : (
        <span className="sv-switch-hint" id={hintId}>
          {props.hint}
        </span>
      )}
    </div>
  );
}
