/**
 * MapLibre style definitions used by the SafeCordon map.
 *
 * Every provider below is usable without an API key:
 * - OpenFreeMap: free vector styles (liberty, bright, positron, fiord, dark).
 * - CARTO basemaps: free vector GL styles with attribution (Voyager, Dark Matter).
 * - Esri ArcGIS Online: raster basemaps (imagery, labels, canvas, topo, NatGeo).
 * - OpenTopoMap: topographic raster tiles (CC-BY-SA).
 *
 * Attribution required by each provider is carried in the style's raster
 * sources; vector styles carry their own source attribution.
 */
import type Ionicons from "@expo/vector-icons/Ionicons";
import type { StyleSpecification } from "@maplibre/maplibre-gl-style-spec";

const ESRI_SERVICES =
  "https://server.arcgisonline.com/ArcGIS/rest/services/";

const ESRI_COMMUNITY_ATTRIBUTION =
  "© Esri, HERE, Garmin, FAO, NOAA, USGS, © OpenStreetMap contributors, and the GIS User Community";

const ESRI_IMAGERY_ATTRIBUTION =
  "© Esri, Maxar, GeoEye, Earthstar Geographics, CNES/Airbus DS, USDA, USGS, AeroGRID, IGN, and the GIS User Community";

export const MAP_STYLE_STREETS =
  "https://tiles.openfreemap.org/styles/liberty";

export const MAP_STYLE_BRIGHT =
  "https://tiles.openfreemap.org/styles/bright";

export const MAP_STYLE_POSITRON =
  "https://tiles.openfreemap.org/styles/positron";

export const MAP_STYLE_FIORD =
  "https://tiles.openfreemap.org/styles/fiord";

export const MAP_STYLE_DARK = "https://tiles.openfreemap.org/styles/dark";

export const MAP_STYLE_CARTO_VOYAGER =
  "https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json";

export const MAP_STYLE_CARTO_DARK_MATTER =
  "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json";

export const MAP_STYLE_CARTO_POSITRON =
  "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json";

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
  specs: RasterLayerSpec[]
): StyleSpecification {
  const sources: Record<string, any> = {};
  const layers: any[] = [];
  for (const spec of specs) {
    const maxzoom = spec.maxzoom ?? 19;
    const tiles =
      spec.tiles ?? esriTiles(spec.service ?? "");
    sources[spec.id] = {
      type: "raster",
      tiles,
      tileSize: 256,
      attribution: spec.attribution,
      maxzoom,
    };
    layers.push({
      id: `${spec.id}-layer`,
      type: "raster",
      source: spec.id,
      minzoom: 0,
      maxzoom,
    });
  }
  return { version: 8, sources, layers };
}

export const MAP_STYLE_SATELLITE = buildRasterStyle([
  {
    id: "esri-imagery",
    service: "World_Imagery",
    attribution: ESRI_IMAGERY_ATTRIBUTION,
  },
]);

export const MAP_STYLE_HYBRID = buildRasterStyle([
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
]);

export const MAP_STYLE_ESRI_STREET = buildRasterStyle([
  {
    id: "esri-street",
    service: "World_Street_Map",
    attribution: ESRI_COMMUNITY_ATTRIBUTION,
  },
]);

export const MAP_STYLE_ESRI_LIGHT_GRAY = buildRasterStyle([
  {
    id: "esri-light-gray-base",
    service: "Canvas/World_Light_Gray_Base",
    attribution: ESRI_COMMUNITY_ATTRIBUTION,
  },
  {
    id: "esri-light-gray-reference",
    service: "Canvas/World_Light_Gray_Reference",
    attribution: "© Esri",
  },
]);

export const MAP_STYLE_ESRI_DARK_GRAY = buildRasterStyle([
  {
    id: "esri-dark-gray-base",
    service: "Canvas/World_Dark_Gray_Base",
    attribution: ESRI_COMMUNITY_ATTRIBUTION,
  },
  {
    id: "esri-dark-gray-reference",
    service: "Canvas/World_Dark_Gray_Reference",
    attribution: "© Esri",
  },
]);

export const MAP_STYLE_TERRAIN = buildRasterStyle([
  {
    id: "esri-topo",
    service: "World_Topo_Map",
    attribution: ESRI_COMMUNITY_ATTRIBUTION,
  },
]);

export const MAP_STYLE_OPEN_TOPO = buildRasterStyle([
  {
    id: "opentopomap",
    tiles: ["https://tile.opentopomap.org/{z}/{x}/{y}.png"],
    attribution:
      "Map data: © OpenStreetMap contributors, SRTM | Map style: © OpenTopoMap (CC-BY-SA)",
    maxzoom: 17,
  },
]);

export const MAP_STYLE_NATGEO = buildRasterStyle([
  {
    id: "esri-natgeo",
    service: "NatGeo_World_Map",
    attribution:
      "© Esri, National Geographic, DeLorme, HERE, UNEP-WCMC, USGS, NASA, ESA, METI, NRCAN, GEBCO, NOAA, increment P Corp.",
    maxzoom: 16,
  },
]);

// Community OSM raster styles. These are free public tile servers with
// fair-use policies: expect slower tiles and possible throttling under load.
export const MAP_STYLE_OSM_STANDARD = buildRasterStyle([
  {
    id: "osm-standard",
    tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
    attribution: "© OpenStreetMap contributors",
  },
]);

export const MAP_STYLE_OSM_GERMANY = buildRasterStyle([
  {
    id: "osm-germany",
    tiles: ["https://tile.openstreetmap.de/{z}/{x}/{y}.png"],
    attribution: "© OpenStreetMap contributors",
  },
]);

export const MAP_STYLE_OSM_FRANCE = buildRasterStyle([
  {
    id: "osm-france",
    tiles: ["https://a.tile.openstreetmap.fr/osmfr/{z}/{x}/{y}.png"],
    attribution: "© OpenStreetMap contributors",
  },
]);

export const MAP_STYLE_HOT = buildRasterStyle([
  {
    id: "osm-hot",
    tiles: ["https://a.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png"],
    attribution:
      "© OpenStreetMap contributors, Humanitarian OpenStreetMap Team (HOT)",
  },
]);

export const MAP_STYLE_CYCLOSM = buildRasterStyle([
  {
    id: "cyclosm",
    tiles: [
      "https://a.tile-cyclosm.openstreetmap.fr/cyclosm/{z}/{x}/{y}.png",
    ],
    attribution: "© OpenStreetMap contributors, CyclOSM",
  },
]);

export const MAP_STYLE_OCEAN = buildRasterStyle([
  {
    id: "esri-ocean-base",
    service: "Ocean/World_Ocean_Base",
    attribution:
      "© Esri, GEBCO, NOAA, National Geographic, DeLorme, HERE, Geonames.org, and other contributors",
    maxzoom: 16,
  },
  {
    id: "esri-ocean-reference",
    service: "Ocean/World_Ocean_Reference",
    attribution: "© Esri",
    maxzoom: 16,
  },
]);

export const MAP_STYLE_NAUTICAL = buildRasterStyle([
  {
    id: "esri-nautical",
    service: "Specialty/World_Navigation_Charts",
    attribution:
      "© Esri, NOAA, National Geospatial-Intelligence Agency, and other contributors",
    maxzoom: 10,
  },
]);

export const MAP_STYLE_USA_TOPO = buildRasterStyle([
  {
    id: "esri-usa-topo",
    service: "USA_Topo_Maps",
    attribution: "© Esri, USGS, NOAA, © OpenStreetMap contributors",
    maxzoom: 15,
  },
]);

export type MapStyleId =
  | "streets"
  | "bright"
  | "positron"
  | "voyager"
  | "esri-street"
  | "light-gray"
  | "fiord"
  | "dark"
  | "dark-matter"
  | "dark-gray"
  | "satellite"
  | "hybrid"
  | "opentopo"
  | "esri-topo"
  | "natgeo"
  | "osm-standard"
  | "osm-germany"
  | "osm-france"
  | "hot"
  | "cyclosm"
  | "carto-positron"
  | "ocean"
  | "nautical"
  | "usa-topo";

export type MapStyleGroup =
  | "streets"
  | "dark"
  | "satellite"
  | "topo"
  | "specialty";

export const MAP_STYLE_GROUPS: readonly { id: MapStyleGroup; title: string }[] = [
  { id: "streets", title: "Streets" },
  { id: "dark", title: "Dark" },
  { id: "satellite", title: "Satellite" },
  { id: "topo", title: "Topographic" },
  { id: "specialty", title: "Specialty" },
] as const;

export type MapStyleOption = {
  id: MapStyleId;
  group: MapStyleGroup;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  style: string | StyleSpecification;
};

export const MAP_STYLES: readonly MapStyleOption[] = [
  // Streets / light
  {
    id: "streets",
    group: "streets",
    label: "Streets",
    icon: "map-outline",
    style: MAP_STYLE_STREETS,
  },
  {
    id: "bright",
    group: "streets",
    label: "Bright",
    icon: "sunny-outline",
    style: MAP_STYLE_BRIGHT,
  },
  {
    id: "positron",
    group: "streets",
    label: "Positron",
    icon: "ellipse-outline",
    style: MAP_STYLE_POSITRON,
  },
  {
    id: "voyager",
    group: "streets",
    label: "Voyager",
    icon: "navigate-outline",
    style: MAP_STYLE_CARTO_VOYAGER,
  },
  {
    id: "esri-street",
    group: "streets",
    label: "Street Map",
    icon: "compass-outline",
    style: MAP_STYLE_ESRI_STREET,
  },
  {
    id: "light-gray",
    group: "streets",
    label: "Light Gray",
    icon: "contrast-outline",
    style: MAP_STYLE_ESRI_LIGHT_GRAY,
  },
  {
    id: "osm-standard",
    group: "streets",
    label: "OSM Standard",
    icon: "map-outline",
    style: MAP_STYLE_OSM_STANDARD,
  },
  {
    id: "osm-germany",
    group: "streets",
    label: "OSM Germany",
    icon: "flag-outline",
    style: MAP_STYLE_OSM_GERMANY,
  },
  {
    id: "osm-france",
    group: "streets",
    label: "OSM France",
    icon: "business-outline",
    style: MAP_STYLE_OSM_FRANCE,
  },
  {
    id: "hot",
    group: "streets",
    label: "Humanitarian",
    icon: "heart-outline",
    style: MAP_STYLE_HOT,
  },
  {
    id: "carto-positron",
    group: "streets",
    label: "CARTO Positron",
    icon: "ellipse-outline",
    style: MAP_STYLE_CARTO_POSITRON,
  },

  // Dark
  {
    id: "fiord",
    group: "dark",
    label: "Fiord",
    icon: "moon-outline",
    style: MAP_STYLE_FIORD,
  },
  {
    id: "dark",
    group: "dark",
    label: "Dark",
    icon: "moon-outline",
    style: MAP_STYLE_DARK,
  },
  {
    id: "dark-matter",
    group: "dark",
    label: "Dark Matter",
    icon: "planet-outline",
    style: MAP_STYLE_CARTO_DARK_MATTER,
  },
  {
    id: "dark-gray",
    group: "dark",
    label: "Dark Gray",
    icon: "contrast-outline",
    style: MAP_STYLE_ESRI_DARK_GRAY,
  },

  // Satellite
  {
    id: "satellite",
    group: "satellite",
    label: "Satellite",
    icon: "earth-outline",
    style: MAP_STYLE_SATELLITE,
  },
  {
    id: "hybrid",
    group: "satellite",
    label: "Hybrid",
    icon: "images-outline",
    style: MAP_STYLE_HYBRID,
  },

  // Topographic
  {
    id: "opentopo",
    group: "topo",
    label: "OpenTopo",
    icon: "trail-sign-outline",
    style: MAP_STYLE_OPEN_TOPO,
  },
  {
    id: "esri-topo",
    group: "topo",
    label: "Esri Topo",
    icon: "triangle-outline",
    style: MAP_STYLE_TERRAIN,
  },
  {
    id: "natgeo",
    group: "topo",
    label: "NatGeo",
    icon: "book-outline",
    style: MAP_STYLE_NATGEO,
  },
  {
    id: "cyclosm",
    group: "topo",
    label: "CyclOSM",
    icon: "bicycle-outline",
    style: MAP_STYLE_CYCLOSM,
  },

  // Specialty (marine / US-only)
  {
    id: "ocean",
    group: "specialty",
    label: "Ocean",
    icon: "water-outline",
    style: MAP_STYLE_OCEAN,
  },
  {
    id: "nautical",
    group: "specialty",
    label: "Nautical Charts",
    icon: "boat-outline",
    style: MAP_STYLE_NAUTICAL,
  },
  {
    id: "usa-topo",
    group: "specialty",
    label: "USA Topo",
    icon: "flag-outline",
    style: MAP_STYLE_USA_TOPO,
  },
] as const;

// Satellite + labels is now provided as the "Hybrid" style above using Esri
// reference tile layers (boundaries/places + transportation) over World Imagery.
