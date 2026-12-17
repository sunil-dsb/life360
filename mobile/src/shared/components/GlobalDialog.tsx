import React, { useCallback } from "react";

import { GlassDialog } from "./GlassDialog";
import { useDialogStore } from "../store/dialogStore";

/**
 * Global host for GlassDialog mounted once in RootLayout so any screen can
 * trigger alerts or confirmations via `showDialog` / `confirmDialog`.
 */
export function GlobalDialog() {
  const dialog = useDialogStore((s) => s.dialog);
  const hide = useDialogStore((s) => s.hide);
  const setState = useDialogStore((s) => s.setState);

  const handleCancel = useCallback(() => {
    if (!dialog || dialog.loading) return;
    const currentId = dialog.id;
    dialog.onCancel?.();
    if (useDialogStore.getState().dialog?.id === currentId) {
      hide();
    }
  }, [dialog, hide]);

  const handleConfirm = useCallback(async () => {
    if (!dialog || dialog.loading) return;
    const currentId = dialog.id;

    if (!dialog.onConfirm) {
      hide();
      return;
    }

    try {
      const result = dialog.onConfirm();
      if (result && typeof (result as Promise<void>).then === "function") {
        setState(currentId, { loading: true, error: null });
        await result;
      }
      if (useDialogStore.getState().dialog?.id === currentId) {
        hide();
      }
    } catch (e) {
      setState(currentId, {
        loading: false,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }, [dialog, hide, setState]);

  if (!dialog) return null;

  return (
    <GlassDialog
      visible
      icon={dialog.icon}
      tone={dialog.tone ?? "default"}
      title={dialog.title}
      message={dialog.message}
      confirmLabel={dialog.confirmLabel}
      cancelLabel={dialog.cancelLabel}
      loading={dialog.loading}
      error={dialog.error}
      onConfirm={() => void handleConfirm()}
      onCancel={handleCancel}
    >
      {dialog.children}
    </GlassDialog>
  );
}
