import { create } from "zustand";

type AppBootStore = {
  /** True once the boot splash overlay has been removed and the app is usable. */
  bootComplete: boolean;
  markBootComplete: () => void;
};

export const useAppBootStore = create<AppBootStore>((set) => ({
  bootComplete: false,
  markBootComplete: () => set({ bootComplete: true }),
}));
