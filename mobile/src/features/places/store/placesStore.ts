import { create } from "zustand";
import { Place } from "../types";

interface PlacesState {
  places: Place[];
  setPlaces: (places: Place[]) => void;
  addPlace: (place: Place) => void;
  removePlace: (placeId: string) => void;
}

export const usePlacesStore = create<PlacesState>((set) => ({
  places: [],
  setPlaces: (places) => set({ places }),
  addPlace: (place) => set((state) => ({ places: [...state.places, place] })),
  removePlace: (placeId) =>
    set((state) => ({
      places: state.places.filter((p) => p.id !== placeId),
    })),
}));
