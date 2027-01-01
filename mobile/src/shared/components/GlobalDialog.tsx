/* eslint-disable react-hooks/refs */
import React, { useCallback, useRef } from "react";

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
  const lastDialogRef = useRef(dialog);
  if (dialog) lastDialogRef.current = dialog;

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

  // Keep the modal mounted with `visible={false}` so the native fade-out can
  // finish instead of the dialog disappearing in one frame.
  const shownDialog = dialog ?? lastDialogRef.current;
  if (!shownDialog) return null;

  return (
    <GlassDialog
      visible={!!dialog}
      icon={shownDialog.icon}
      tone={shownDialog.tone ?? "default"}
      title={shownDialog.title}
      message={shownDialog.message}
      confirmLabel={shownDialog.confirmLabel}
      cancelLabel={shownDialog.cancelLabel}
      loading={shownDialog.loading}
      error={shownDialog.error}
      onConfirm={() => void handleConfirm()}
      onCancel={handleCancel}
    >
      {shownDialog.children}
    </GlassDialog>
  );
}
