/**
 * History pin generator.
 *
 * Renders the four classic teardrop map pins used by the location-history
 * screen — one per time-of-day bucket (morning / afternoon / evening / night).
 * Matching the Google-style pins in the reference screenshot: colored body,
 * white outline, white center dot, tip anchored at the bottom of the bitmap.
 *
 * Usage: npm run assets:pins
 */
import { Resvg } from "@resvg/resvg-js";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "assets", "pins");

// Keep in sync with TIME_OF_DAY in src/features/locations/utils/timeOfDay.ts.
const PINS = [
  { name: "pin-morning.png", fill: "#F2B01E" },
  { name: "pin-afternoon.png", fill: "#C23B2E" },
  { name: "pin-evening.png", fill: "#20308A" },
  { name: "pin-night.png", fill: "#3C3F44" },
];

// 72x96 local space. Tip at (36, 94); the bitmap is rendered at 54x72 so it
// stays crisp at the on-map size (~32x43dp with icon-size 0.6).
const VIEW_W = 72;
const VIEW_H = 96;
const OUT_W = 54;
const OUT_H = 72;

function pinSvg(fill) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${OUT_W}" height="${OUT_H}" viewBox="0 0 ${VIEW_W} ${VIEW_H}">
  <path
    d="M36 4 C17.9 4 4 17.9 4 32 C4 50 22 74 36 94 C50 74 68 50 68 32 C68 17.9 54.1 4 36 4 Z"
    fill="${fill}"
    stroke="#FFFFFF"
    stroke-width="4"
    stroke-linejoin="round"
  />
  <circle cx="36" cy="31" r="9.5" fill="#FFFFFF"/>
</svg>`;
}

async function main() {
  await mkdir(OUT, { recursive: true });
  for (const pin of PINS) {
    const png = new Resvg(pinSvg(pin.fill), {
      fitTo: { mode: "width", value: OUT_W },
    })
      .render()
      .asPng();
    await writeFile(path.join(OUT, pin.name), png);
    console.log(`wrote assets/pins/${pin.name} (${OUT_W}x${OUT_H}px, ${png.length} bytes)`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
