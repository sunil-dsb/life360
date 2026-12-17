import type { ReactNode } from "react";
import { create } from "zustand";
import type Ionicons from "@expo/vector-icons/Ionicons";

import type { GlassDialogTone } from "../components/GlassDialog";

export interface AppDialogOptions {
  tone?: GlassDialogTone;
  icon?: keyof typeof Ionicons.glyphMap;
  title: string;
  message?: string;
  children?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  onConfirm?: () => void | Promise<void>;
  onCancel?: () => void;
}

export interface ActiveDialog extends AppDialogOptions {
  id: number;
  loading: boolean;
  error: string | null;
}

interface DialogState {
  dialog: ActiveDialog | null;
  show: (options: AppDialogOptions) => number;
  hide: () => void;
  setState: (id: number, patch: Partial<Pick<ActiveDialog, "loading" | "error">>) => void;
}

let nextDialogId = 1;

export const useDialogStore = create<DialogState>((set) => ({
  dialog: null,
  show: (options) => {
    const id = nextDialogId++;
    set({
      dialog: {
        ...options,
        id,
        loading: false,
        error: null,
      },
    });
    return id;
  },
  hide: () => set({ dialog: null }),
  setState: (id, patch) =>
    set((state) =>
      state.dialog && state.dialog.id === id
        ? { dialog: { ...state.dialog, ...patch } }
        : state
    ),
}));

/** Opens the global GlassDialog from any screen or service. */
export function showDialog(options: AppDialogOptions): number {
  return useDialogStore.getState().show(options);
}

/** Convenience wrapper with default Confirm / Cancel labels. */
export function confirmDialog(options: AppDialogOptions): number {
  return showDialog({
    confirmLabel: "Confirm",
    cancelLabel: "Cancel",
    ...options,
  });
}

/** Closes the currently active global dialog. */
export function hideDialog(): void {
  useDialogStore.getState().hide();
}
