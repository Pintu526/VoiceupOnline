import { Button, Modal } from "../../businessOs/design/Primitives";
import type { OwnerTranslate } from "./copy";

export function ConfirmAction({ title, message, confirmLabel, t, cancelTarget, fallback, onDismiss, onConfirm }: {
  title: string; message: string; confirmLabel: string; t: OwnerTranslate;
  cancelTarget: HTMLElement | null; fallback: HTMLElement | null;
  onDismiss: () => void; onConfirm: () => void;
}) {
  function close(confirmed: boolean) {
    onDismiss();
    if (confirmed) onConfirm();
    requestAnimationFrame(() => {
      const trigger = !confirmed && cancelTarget?.isConnected && cancelTarget.getClientRects().length ? cancelTarget : fallback;
      if (trigger?.isConnected) trigger.focus();
    });
  }
  return <Modal title={title} closeLabel={t("close")} view="confirmation" onClose={() => close(false)}>
    <p>{message}</p>
    <div className="eo-form-actions">
      <Button data-dialog-initial variant="outline" onClick={() => close(false)}>{t("cancel")}</Button>
      <Button variant="primary" onClick={() => close(true)}>{confirmLabel}</Button>
    </div>
  </Modal>;
}
