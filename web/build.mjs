import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.join(__dirname, "dist");

fs.rmSync(distDir, { recursive: true, force: true });
fs.mkdirSync(distDir, { recursive: true });

for (const file of ["index.html", "styles.css", "app.js", "robots.txt"]) {
  fs.copyFileSync(path.join(__dirname, file), path.join(distDir, file));
}

const config = {
  supabaseUrl: (process.env.PUBLIC_SUPABASE_URL || process.env.VITE_SUPABASE_URL || "").trim().replace(/\/+$/, ""),
  supabaseAnonKey: (process.env.PUBLIC_SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || "").trim(),
  mapStyleUrl:
    (process.env.PUBLIC_MAP_STYLE_URL || process.env.VITE_MAP_STYLE_URL || "").trim() ||
    "https://tiles.openfreemap.org/styles/liberty",
  pollIntervalMs: 7000,
};

const configJs = `window.SAFECORDON_LIVE_CONFIG = ${JSON.stringify(config, null, 2)};\n`;
fs.writeFileSync(path.join(distDir, "config.js"), configJs, "utf8");

console.log("Built SafeCordon live viewer into web/dist");
if (!config.supabaseUrl) {
  console.warn(
    "Warning: PUBLIC_SUPABASE_URL is not set. Set PUBLIC_SUPABASE_URL in Vercel project env vars before serving live links.",
  );
}
