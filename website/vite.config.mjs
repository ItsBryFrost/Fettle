import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const { releases } = JSON.parse(readFileSync(here("changelog.json"), "utf8"));

// The newest version people can download. While a release is a draft, its notes are already in the file.
const version = process.env.FETTLE_VERSION || releases[0].version;
const at = releases.findIndex((r) => r.version === version);
if (at < 0) throw new Error(`${version} has no patch notes`);
const published = releases.slice(at);

export default defineConfig({
  root: here("."),
  base: "/Fettle/",
  // Not shared with the app, so both can run at once.
  cacheDir: here("../node_modules/.vite-website"),
  // The app's 3D models.
  publicDir: here("../public"),
  define: { __RELEASES__: JSON.stringify(published) },
  build: { outDir: here("dist"), emptyOutDir: true, chunkSizeWarningLimit: 800 },
  server: { port: 1440, strictPort: true, fs: { allow: [here("..")] } },
  preview: { port: 1440, strictPort: true },
  plugins: [
    {
      name: "fixed-addresses",
      apply: "build",
      generateBundle() {
        // The studio's website reads the newest patch note from here.
        this.emitFile({ type: "asset", fileName: "changelog.json", source: JSON.stringify(published) });
        this.emitFile({ type: "asset", fileName: "share.png", source: readFileSync(here("share.png")) });
        this.emitFile({ type: "asset", fileName: "fonts-license.txt", source: readFileSync(here("fonts/LICENSE.txt")) });
      },
    },
  ],
});
