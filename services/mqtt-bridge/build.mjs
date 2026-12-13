// Bundles the bridge and ALL of its runtime dependencies into one self-contained file,
// so the production image needs no node_modules at all.
import { build } from "esbuild";

await build({
  entryPoints: ["src/index.ts"],
  outfile: "dist/bridge.mjs",
  bundle: true,
  platform: "node",
  target: "node24",
  format: "esm",
  // Bundled CommonJS dependencies (mqtt, ws, pino…) call require(); give ESM one.
  banner: { js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);" },
  // The bundle is the production artefact: drops the dev-only pino-pretty transport.
  define: { "process.env.NODE_ENV": '"production"' },
  // Optional native speed-ups that ws loads only if installed.
  external: ["bufferutil", "utf-8-validate"],
  legalComments: "none",
  logLevel: "info",
});
