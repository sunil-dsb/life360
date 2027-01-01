/**
 * History pin generator.
 *
 * Renders the four time-of-day map pins used by the location-history screen,
 * in a normal and an active (halo) state. Each pin has a layered teardrop body
 * with a soft shadow, a white rim and an inner white badge carrying a simple
 * time-of-day glyph so the pins still read without relying on color alone.
 *
 * Usage: npm run assets:pins
 */
import { Resvg } from "@resvg/resvg-js";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "assets", "pins");

// Keep in sync with TIME_OF_DAY in src/features/locations/history/timeOfDay.ts.
const PINS = [
  {
    slug: "morning",
    glyph: "sunrise",
    light: "#F8C65B",
    color: "#E29A1C",
    deep: "#B97006",
    ink: "#8F5504",
  },
  {
    slug: "afternoon",
    glyph: "sun",
    light: "#F6836B",
    color: "#DD523C",
    deep: "#B73724",
    ink: "#A93424",
  },
  {
    slug: "evening",
    glyph: "sunset",
    light: "#7C72EE",
    color: "#5146D2",
    deep: "#342BA6",
    ink: "#332B9E",
  },
  {
    slug: "night",
    glyph: "moon",
    light: "#5C647C",
    color: "#3A4155",
    deep: "#1D2231",
    ink: "#1F2433",
  },
];

// 104x136 local canvas. Tip at (52, 120); output at 2x so pins stay crisp on
// 3x screens at the on-map icon size (~35x46dp for the resting pin).
const VIEW_W = 104;
const VIEW_H = 136;
const OUT_W = 208;
const OUT_H = 272;

const BODY_PATH =
  "M52 14 C32.7 14 17 29.7 17 49 C17 71 36 96 52 120 C68 96 87 71 87 49 C87 29.7 71.3 14 52 14 Z";

function strokeRound(width = 3.2) {
  return `fill="none" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"`;
}

function glyphSvg(kind, ink) {
  if (kind === "sunrise") {
    // Half sun on the horizon with three rays rising above it.
    return `
      <g stroke="${ink}" ${strokeRound(3.1)}>
        <path d="M40 59 H64"/>
        <path d="M44 59 A8 8 0 0 1 60 59"/>
        <path d="M52 43 V46"/>
        <path d="M40.4 47.4 L42.9 49.9"/>
        <path d="M63.6 47.4 L61.1 49.9"/>
      </g>`;
  }
  if (kind === "sun") {
    // Full sun with eight crisp rays.
    return `
      <g stroke="${ink}" ${strokeRound(3.1)}>
        <circle cx="52" cy="49" r="8.4"/>
        <path d="M52 36.2 V31.6"/>
        <path d="M52 61.8 V66.4"/>
        <path d="M39.2 49 H34.6"/>
        <path d="M64.8 49 H69.4"/>
        <path d="M43 40 L39.7 36.7"/>
        <path d="M61 40 L64.3 36.7"/>
        <path d="M43 58 L39.7 61.3"/>
        <path d="M61 58 L64.3 61.3"/>
      </g>`;
  }
  if (kind === "sunset") {
    // Half sun on the horizon with a downward arrow above it.
    return `
      <g stroke="${ink}" ${strokeRound(3.1)}>
        <path d="M40 60 H64"/>
        <path d="M44 60 A8 8 0 0 1 60 60"/>
        <path d="M52 39.5 V47.5"/>
        <path d="M47.7 43.4 L52 47.7 L56.3 43.4"/>
      </g>`;
  }
  // Crescent moon with a small four-point star.
  return `
    <g fill="${ink}">
      <circle cx="50.5" cy="49" r="11.8"/>
      <circle cx="56" cy="44" r="10.2" fill="#FFFFFF"/>
      <path d="M62.4 46.8 L63.6 50.7 L67.5 51.9 L63.6 53.1 L62.4 57 L61.2 53.1 L57.3 51.9 L61.2 50.7 Z"/>
    </g>`;
}

function pinSvg(pin, active) {
  const halo = active
    ? `
      <path
        d="${BODY_PATH}"
        fill="${pin.color}"
        stroke="${pin.color}"
        stroke-width="9"
        stroke-linejoin="round"
        opacity="0.42"
        filter="url(#glow)"
      />`
    : "";

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${OUT_W}" height="${OUT_H}" viewBox="0 0 ${VIEW_W} ${VIEW_H}">
  <defs>
    <linearGradient id="body" x1="34" y1="16" x2="68" y2="112" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="${pin.light}"/>
      <stop offset="0.48" stop-color="${pin.color}"/>
      <stop offset="1" stop-color="${pin.deep}"/>
    </linearGradient>
    <linearGradient id="gloss" x1="34" y1="14" x2="56" y2="66" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#FFFFFF" stop-opacity="0.38"/>
      <stop offset="0.55" stop-color="#FFFFFF" stop-opacity="0.06"/>
      <stop offset="1" stop-color="#FFFFFF" stop-opacity="0"/>
    </linearGradient>
    <radialGradient id="badge" cx="0.38" cy="0.3" r="0.8">
      <stop offset="0" stop-color="#FFFFFF"/>
      <stop offset="0.72" stop-color="#FCFBFE"/>
      <stop offset="1" stop-color="#F1EEF7"/>
    </radialGradient>
    <filter id="glow" x="-40%" y="-30%" width="180%" height="170%">
      <feGaussianBlur stdDeviation="4.2"/>
    </filter>
    <filter id="shadow" x="-40%" y="-25%" width="180%" height="165%">
      <feGaussianBlur in="SourceAlpha" stdDeviation="3.6"/>
      <feOffset dx="0" dy="4.6" result="offsetblur"/>
      <feComponentTransfer in="offsetblur" result="softblur">
        <feFuncA type="linear" slope="0.34"/>
      </feComponentTransfer>
      <feMerge>
        <feMergeNode in="softblur"/>
        <feMergeNode in="SourceGraphic"/>
      </feMerge>
    </filter>
    <filter id="badgeShadow" x="-30%" y="-30%" width="160%" height="170%">
      <feGaussianBlur in="SourceAlpha" stdDeviation="1.6"/>
      <feOffset dx="0" dy="1.2" result="offsetblur"/>
      <feComponentTransfer in="offsetblur" result="softblur">
        <feFuncA type="linear" slope="0.16"/>
      </feComponentTransfer>
      <feMerge>
        <feMergeNode in="softblur"/>
        <feMergeNode in="SourceGraphic"/>
      </feMerge>
    </filter>
  </defs>
  ${halo}
  <g filter="url(#shadow)">
    <path d="${BODY_PATH}" fill="url(#body)" stroke="#FFFFFF" stroke-width="4.6" stroke-linejoin="round"/>
    <path d="${BODY_PATH}" fill="url(#gloss)" stroke="none"/>
  </g>
  <g filter="url(#badgeShadow)">
    <circle cx="52" cy="49" r="19" fill="url(#badge)"/>
  </g>
  <circle cx="52" cy="49" r="19" fill="none" stroke="rgba(24, 12, 48, 0.07)" stroke-width="0.9"/>
  ${glyphSvg(pin.glyph, pin.ink)}
</svg>`;
}

async function main() {
  await mkdir(OUT, { recursive: true });
  for (const pin of PINS) {
    for (const active of [false, true]) {
      const name = active ? `pin-${pin.slug}-active.png` : `pin-${pin.slug}.png`;
      const png = new Resvg(pinSvg(pin, active), {
        fitTo: { mode: "width", value: OUT_W },
      })
        .render()
        .asPng();
      await writeFile(path.join(OUT, name), png);
      console.log(`wrote assets/pins/${name} (${OUT_W}x${OUT_H}px, ${png.length} bytes)`);
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
