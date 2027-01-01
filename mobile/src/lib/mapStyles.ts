/**
 * MapLibre style definitions used by the SafeCordon map.
 *
 * Picklist trimmed to the four styles kept by the team:
 * - Streets: OpenFreeMap's liberty vector style.
 * - OSM Standard: OpenStreetMap community raster tiles (fair-use server).
 * - Hybrid: Esri World Imagery satellite with boundaries/places and road
 *   labels overlaid.
 * - Fiord: OpenFreeMap's slate-blue night vector style with readable roads
 *   and labels.
 *
 * Attribution required by each provider is carried in the style's raster
 * sources; vector styles carry their own source attribution.
 */
import type Ionicons from "@expo/vector-icons/Ionicons";
import type { ImageSourcePropType } from "react-native";
import type { StyleSpecification } from "@maplibre/maplibre-gl-style-spec";

const ESRI_SERVICES =
  "https://server.arcgisonline.com/ArcGIS/rest/services/";

const ESRI_IMAGERY_ATTRIBUTION =
  "© Esri, Maxar, GeoEye, Earthstar Geographics, CNES/Airbus DS, USDA, USGS, AeroGRID, IGN, and the GIS User Community";

export const MAP_STYLE_STREETS =
  "https://tiles.openfreemap.org/styles/liberty";

export const MAP_STYLE_FIORD =
  "https://tiles.openfreemap.org/styles/fiord";

type RasterLayerSpec = {
  id: string;
  /** ArcGIS Online service path, or provide `tiles` directly. */
  service?: string;
  tiles?: string[];
  attribution: string;
  maxzoom?: number;
};

function esriTiles(service: string): string[] {
  return [`${ESRI_SERVICES}${service}/MapServer/tile/{z}/{y}/{x}`];
}

function buildRasterStyle(
  specs: RasterLayerSpec[],
  backgroundColor = "#F2EFE9",
): StyleSpecification {
  const sources: Record<string, any> = {};
  const layers: any[] = [
    {
      id: "raster-background",
      type: "background",
      paint: { "background-color": backgroundColor },
    },
  ];
  for (const spec of specs) {
    const maxzoom = spec.maxzoom ?? 19;
    const tiles = spec.tiles ?? esriTiles(spec.service ?? "");
    sources[spec.id] = {
      type: "raster",
      tiles,
      tileSize: 256,
      attribution: spec.attribution,
      maxzoom,
    };
    // Omit layer.maxzoom so MapLibre scales/overzooms the zoom-19 tiles
    // cleanly at or slightly past maxzoom instead of hiding the layer.
    layers.push({
      id: `${spec.id}-layer`,
      type: "raster",
      source: spec.id,
      minzoom: 0,
    });
  }
  return { version: 8, sources, layers };
}

export const MAP_STYLE_OSM_STANDARD = buildRasterStyle(
  [
    {
      id: "osm-standard",
      tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
      attribution: "© OpenStreetMap contributors",
    },
  ],
  "#F2EFE9",
);

export const MAP_STYLE_HYBRID = buildRasterStyle(
  [
    {
      id: "esri-imagery",
      service: "World_Imagery",
      attribution: ESRI_IMAGERY_ATTRIBUTION,
    },
    {
      id: "esri-boundaries-places",
      service: "Reference/World_Boundaries_and_Places",
      attribution: "© Esri",
    },
    {
      id: "esri-transportation",
      service: "Reference/World_Transportation",
      attribution: "© Esri",
    },
  ],
  "#111827",
);

export type MapStyleId = "streets" | "osm-standard" | "hybrid" | "fiord";

export type MapStyleGroup = "streets" | "dark" | "satellite";

export const MAP_STYLE_GROUPS: readonly { id: MapStyleGroup; title: string }[] = [
  { id: "streets", title: "Streets" },
  { id: "dark", title: "Dark" },
  { id: "satellite", title: "Satellite" },
] as const;

export type MapStyleOption = {
  id: MapStyleId;
  group: MapStyleGroup;
  label: string;
  /** Compact single-word label shown underneath thumbnail previews. */
  shortLabel?: string;
  icon: keyof typeof Ionicons.glyphMap;
  /** Bundled top-down preview tile used by the map style picker sheet. */
  preview: ImageSourcePropType;
  style: string | StyleSpecification;
  /** Camera tilt in degrees for this style (nonzero enables 3D buildings). */
  pitch?: number;
};

export const MAP_STYLES: readonly MapStyleOption[] = [
  {
    id: "streets",
    group: "streets",
    label: "Streets",
    shortLabel: "Streets",
    icon: "map-outline",
    preview: require("../../assets/map-styles/streets.jpg"),
    style: MAP_STYLE_STREETS,
  },
  {
    id: "osm-standard",
    group: "streets",
    label: "OSM Standard",
    shortLabel: "OSM",
    icon: "map-outline",
    preview: require("../../assets/map-styles/osm-standard.jpg"),
    style: MAP_STYLE_OSM_STANDARD,
  },
  {
    id: "fiord",
    group: "dark",
    label: "Fiord",
    shortLabel: "Fiord",
    icon: "moon-outline",
    preview: require("../../assets/map-styles/fiord.jpg"),
    style: MAP_STYLE_FIORD,
  },
  {
    id: "hybrid",
    group: "satellite",
    label: "Satellite",
    shortLabel: "Satellite",
    icon: "images-outline",
    preview: require("../../assets/map-styles/hybrid.jpg"),
    style: MAP_STYLE_HYBRID,
  },
] as const;
