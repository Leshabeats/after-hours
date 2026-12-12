import { defineConfig } from "vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { nitro } from "nitro/vite";

// Limit the on-demand optimizer to the existing local hero and three widths.
const images = {
  sizes: [720, 1280, 1792],
  domains: [],
  localPatterns: [{ pathname: "^/hero[.]jpg$", search: "" }],
  formats: ["image/webp" as const],
  qualities: [80],
  minimumCacheTTL: 86400,
};
const heroSources = images.sizes
  .map((w) => "/_vercel/image?url=%2Fhero.jpg&w=" + w + "&q=80 " + w + "w")
  .join(", ");

export default defineConfig(({ command, isPreview }) => ({
  define: {
    "import.meta.env.VITE_HERO_SOURCES": JSON.stringify(
      process.env.NITRO_PRESET === "vercel" ? heroSources : "",
    ),
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
  },
  preview: {
    host: "127.0.0.1",
    port: 4173,
    strictPort: true,
  },
  resolve: { tsconfigPaths: true },
  plugins: [
    tailwindcss(),
    tanstackStart(),
    ...(command === "build" || isPreview
      ? [
          nitro({
            preset: process.env.NITRO_PRESET || "node-server",
            vercel: {
              config: { version: 3, images },
              functions: { regions: ["fra1"], runtime: "nodejs22.x" },
            },
          }),
        ]
      : []),
    viteReact(),
  ],
}));
