import { create } from "zustand";
import { Circle } from "../types";

interface CirclesState {
  currentCircle: Circle | null;
  setCurrentCircle: (circle: Circle) => void;
  clearCurrentCircle: () => void;
}

export const useCirclesStore = create<CirclesState>((set) => ({
  currentCircle: null,
  setCurrentCircle: (circle) => set({ currentCircle: circle }),
  clearCurrentCircle: () => set({ currentCircle: null }),
}));
