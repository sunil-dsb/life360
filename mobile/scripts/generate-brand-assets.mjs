/**
 * Brand asset generator.
 *
 * The pin is pure geometry (see MemberPin.tsx): a squircle teardrop with a
 * 3-unit white ring, a short tapered tail and a green globe mark. Authoring it
 * once as SVG and rasterising gives exact 1:1 consistency across the splash,
 * launcher and monochrome layers — no per-size redrawing, no diffusion models.
 *
 * Usage: npm run assets:brand
 */
import { Resvg } from "@resvg/resvg-js";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ASSETS = path.join(ROOT, "assets");
const BRAND = path.join(ASSETS, "brand");

// Pin geometry, mirrored from MemberPin.tsx (PIN_OUTER=68, PIN_RING=3, tail=10).
const PIN_W = 68;
const PIN_H = 75;
const RING_RADIUS = PIN_W * 0.4; // 27.2 — squircle, not a circle
const DISC_INSET = 3; // PIN_RING
const DISC_SIZE = PIN_W - DISC_INSET * 2; // 62
const DISC_RADIUS = RING_RADIUS - DISC_INSET; // 24.2

// Palette.
const GLOW = "#3E0078";

/** Centered transform that fits the 68x75 mark into `height` of a square canvas. */
function fit(canvas, height) {
  const scale = height / PIN_H;
  const width = PIN_W * scale;
  return {
    scale,
    tx: (canvas - width) / 2,
    ty: (canvas - height) / 2,
  };
}

/** Shared <defs>: gradients and the soft drop-shadow filter. */
function defs() {
  return `
  <defs>
    <linearGradient id="ring" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#FFFFFF"/>
      <stop offset="1" stop-color="#EFE9FA"/>
    </linearGradient>
    <radialGradient id="disc" cx="0.32" cy="0.22" r="0.95">
      <stop offset="0" stop-color="#3D0070"/>
      <stop offset="0.55" stop-color="#240047"/>
      <stop offset="1" stop-color="#14002A"/>
    </radialGradient>
    <radialGradient id="globe" cx="0.35" cy="0.28" r="0.8">
      <stop offset="0" stop-color="#3EE0A0"/>
      <stop offset="0.55" stop-color="#10B981"/>
      <stop offset="1" stop-color="#0B8A61"/>
    </radialGradient>
    <radialGradient id="bg" cx="0.5" cy="0.42" r="0.78">
      <stop offset="0" stop-color="${GLOW}"/>
      <stop offset="0.55" stop-color="#2A0055"/>
      <stop offset="1" stop-color="#16002C"/>
    </radialGradient>
    <filter id="soft" x="-40%" y="-40%" width="180%" height="180%">
      <feGaussianBlur stdDeviation="3.4"/>
    </filter>
  </defs>`;
}

/** Tail + ring + disc + globe, drawn in the 68x75 local space. */
function pin({ discFill, detailFill = "#FFFFFF" }) {
  const g = DISC_INSET + DISC_SIZE / 2; // 34
  return `
    <polygon points="22,65 46,65 34,75" fill="url(#ring)"/>
    <rect x="0" y="0" width="${PIN_W}" height="${PIN_W}" rx="${RING_RADIUS}" fill="url(#ring)"/>
    <rect x="${DISC_INSET}" y="${DISC_INSET}" width="${DISC_SIZE}" height="${DISC_SIZE}" rx="${DISC_RADIUS}" fill="${discFill}"/>
    <circle cx="${g}" cy="${g}" r="16.12" fill="url(#globe)"/>
    <circle cx="${g}" cy="${g}" r="12.4" fill="none" stroke="${detailFill}" stroke-width="2.2" opacity="0.95"/>
    <path d="M${g} 21.6 A12.4 12.4 0 0 0 ${g} 46.4 Z" fill="${detailFill}" opacity="0.95"/>
    <ellipse cx="28.5" cy="27.5" rx="4.6" ry="3.2" fill="#FFFFFF" opacity="0.16" transform="rotate(-22 28.5 27.5)"/>
  `;
}

/** Baked drop shadow so every rasteriser renders it identically. */
function shadow() {
  return `
    <g opacity="0.20" filter="url(#soft)" transform="translate(0 1.6)">
      <polygon points="22,65 46,65 34,75" fill="#000000"/>
      <rect x="0" y="0" width="${PIN_W}" height="${PIN_W}" rx="${RING_RADIUS}" fill="#000000"/>
    </g>
  `;
}

function wrap({ canvas, height, background = "", body }) {
  const { tx, ty, scale } = fit(canvas, height);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${canvas}" height="${canvas}" viewBox="0 0 ${canvas} ${canvas}">
  ${defs()}
  ${background}
  <g transform="translate(${tx.toFixed(2)} ${ty.toFixed(2)}) scale(${scale.toFixed(4)})">
    ${body}
  </g>
</svg>`;
}

/** Variant specs. `white` is the icon/splash mark; `color` is the in-app pin. */
const variants = {
  // Transparent white pin for the native splash (background is #240047).
  splash: (canvas = 1024) =>
    wrap({
      canvas,
      height: canvas * 0.86,
      body: shadow() + pin({ discFill: "#FFFFFF" }),
    }),

  // Full-bleed launcher/store icon: white pin on the brand purple.
  icon: (canvas = 1024) =>
    wrap({
      canvas,
      height: canvas * 0.78,
      background: `<rect width="${canvas}" height="${canvas}" fill="url(#bg)"/>`,
      body: shadow() + pin({ discFill: "#FFFFFF" }),
    }),

  // Adaptive icon foreground: white pin on transparency, inside the 66% safe zone.
  foreground: (canvas = 1024) =>
    wrap({
      canvas,
      height: canvas * 0.64,
      body: pin({ discFill: "#FFFFFF" }),
    }),

  // Adaptive icon background: the brand purple wash, no mark.
  background: (canvas = 1024) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="${canvas}" height="${canvas}" viewBox="0 0 ${canvas} ${canvas}">
  ${defs()}
  <rect width="${canvas}" height="${canvas}" fill="url(#bg)"/>
</svg>`,

  // Themed icon: single white silhouette, globe carved out.
  monochrome: (canvas = 1024) => {
    const { tx, ty, scale } = fit(canvas, canvas * 0.64);
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${canvas}" height="${canvas}" viewBox="0 0 ${canvas} ${canvas}">
  <defs>
    <mask id="mono" maskUnits="userSpaceOnUse" x="0" y="0" width="${canvas}" height="${canvas}">
      <rect width="${canvas}" height="${canvas}" fill="#000000"/>
      <g transform="translate(${tx.toFixed(2)} ${ty.toFixed(2)}) scale(${scale.toFixed(4)})">
        <polygon points="22,65 46,65 34,75" fill="#FFFFFF"/>
        <rect x="0" y="0" width="${PIN_W}" height="${PIN_W}" rx="${RING_RADIUS}" fill="#FFFFFF"/>
        <circle cx="34" cy="34" r="16.12" fill="#000000"/>
        <circle cx="34" cy="34" r="12.4" fill="none" stroke="#FFFFFF" stroke-width="2.2"/>
        <path d="M34 21.6 A12.4 12.4 0 0 0 34 46.4 Z" fill="#FFFFFF"/>
      </g>
    </mask>
  </defs>
  <rect width="${canvas}" height="${canvas}" fill="#FFFFFF" mask="url(#mono)"/>
</svg>`;
  },
};

function render(svg, size) {
  const resvg = new Resvg(svg, { fitTo: { mode: "width", value: size } });
  return resvg.render().asPng();
}

async function main() {
  await mkdir(BRAND, { recursive: true });

  // Keep the authored SVG next to the assets so the mark stays editable.
  await writeFile(path.join(BRAND, "pin.svg"), variants.icon(1024), "utf8");
  await writeFile(path.join(BRAND, "pin-white.svg"), variants.splash(1024), "utf8");

  const outputs = [
    ["splash-icon.png", variants.splash(1024), 1024],
    ["icon.png", variants.icon(1024), 1024],
    ["android-icon-foreground.png", variants.foreground(1024), 1024],
    ["android-icon-background.png", variants.background(1024), 1024],
    ["android-icon-monochrome.png", variants.monochrome(1024), 1024],
    ["favicon.png", variants.icon(256), 256],
  ];

  for (const [name, svg, size] of outputs) {
    const png = render(svg, size);
    await writeFile(path.join(ASSETS, name), png);
    console.log(`wrote assets/${name} (${size}px, ${png.length} bytes)`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
