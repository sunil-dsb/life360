/**
 * MapLibre style URLs used by the SafeCordon map.
 *
 * Streets: the default liberty style (already configured in APP_CONFIG).
 * Satellite: Esri World Imagery raster tile layer rendered as a MapLibre style,
 *   with the attribution required by the tiles provider left visible.
 */

export const MAP_STYLE_STREETS =
  "https://tiles.openfreemap.org/styles/liberty";

export const MAP_STYLE_SATELLITE = {
  version: 8,
  sources: {
    "esri-imagery": {
      type: "raster",
      tiles: [
        "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
      ],
      tileSize: 256,
      attribution:
        "© Esri, Maxar, GeoEye, Earthstar Geographics, CNES/Airbus DS, USDA, USGS, AeroGRID, IGN, and the GIS User Community",
    },
  },
  layers: [
    {
      id: "esri-imagery-layer",
      type: "raster",
      source: "esri-imagery",
      minzoom: 0,
      maxzoom: 19,
    },
  ],
};

// Satellite + labels is intentionally not bundled: Esri imagery tiles do not
// expose a composite source, so overlaying labels requires a separate vector
// source. Streets mode already includes map labels via the liberty style.
