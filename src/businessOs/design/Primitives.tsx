import { useLayoutEffect, useId, useRef, type ButtonHTMLAttributes, type ReactNode } from "react";

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "quiet" | "outline";
  busy?: boolean;
};

export function Button({ variant = "quiet", className, type = "button", busy = false, disabled, children, ...props }: ButtonProps) {
  return (
    <button {...props} type={type} className={`vu-button ${className ?? ""}`} data-variant={variant}
      disabled={disabled || busy} aria-busy={busy || undefined}>
      {busy && <span className="vu-busy-indicator" aria-hidden="true" />}
      {children}
    </button>
  );
}

export interface FieldControl {
  id: string;
  "aria-describedby"?: string;
  "aria-invalid"?: true;
}

export function Field({ label, error, help, children }: {
  label: string;
  error?: string;
  help?: string;
  children: (control: FieldControl) => ReactNode;
}) {
  const id = useId();
  const helpId = help ? `${id}-help` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  return (
    <div className="vu-field">
      <label htmlFor={id}>{label}</label>
      {children({ id, "aria-describedby": [helpId, errorId].filter(Boolean).join(" ") || undefined,
        "aria-invalid": error ? true : undefined })}
      {help && <p id={helpId}>{help}</p>}
      {error && <p id={errorId} role="alert">{error}</p>}
    </div>
  );
}

export function Modal({ title, closeLabel, onClose, children, view, variant = "dialog" }: {
  title: string;
  closeLabel: string;
  onClose: () => void;
  children: ReactNode;
  view: string;
  variant?: "dialog" | "drawer";
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    element.showModal();
    return () => element.close();
  }, []);
  useLayoutEffect(() => {
    const element = dialog.current;
    (element?.querySelector<HTMLElement>("[data-dialog-initial]") ??
      element?.querySelector<HTMLElement>(".vu-modal-close"))?.focus();
  }, [view]);
  return (
    <dialog ref={dialog} className="vu-modal" data-variant={variant} aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onKeyDown={(event) => {
        if (event.key !== "Tab") return;
        const focusable = [...event.currentTarget.querySelectorAll<HTMLElement>(
          'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]'
        )].filter((element) => element.getClientRects().length > 0);
        const edge = event.shiftKey ? focusable[0] : focusable[focusable.length - 1];
        const target = event.shiftKey ? focusable[focusable.length - 1] : focusable[0];
        if (target && document.activeElement === edge) {
          event.preventDefault();
          target.focus();
        }
      }}>
      <div className="vu-modal-heading">
        <h2 id={titleId}>{title}</h2>
        <Button className="vu-modal-close" onClick={onClose} aria-label={closeLabel}><span aria-hidden="true">×</span></Button>
      </div>
      {children}
    </dialog>
  );
}
