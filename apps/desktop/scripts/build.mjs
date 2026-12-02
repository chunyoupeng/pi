// Bundles the main process, the preload script and the renderer into dist/.
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");
mkdirSync(dist, { recursive: true });

const common = { bundle: true, sourcemap: "linked", logLevel: "warning", target: "es2023" };

await Promise.all([
	build({
		...common,
		entryPoints: [join(root, "src/main/main.ts")],
		outfile: join(dist, "main.mjs"),
		platform: "node",
		format: "esm",
		external: ["electron"],
	}),
	// Sandboxed preload scripts must be CommonJS.
	build({
		...common,
		entryPoints: [join(root, "src/preload/preload.ts")],
		outfile: join(dist, "preload.cjs"),
		platform: "node",
		format: "cjs",
		external: ["electron"],
	}),
	build({
		...common,
		entryPoints: [join(root, "src/renderer/main.tsx")],
		outfile: join(dist, "renderer.js"),
		platform: "browser",
		format: "esm",
		jsx: "automatic",
		define: { "process.env.NODE_ENV": '"production"' },
	}),
]);

copyFileSync(join(root, "src/renderer/index.html"), join(dist, "index.html"));
copyFileSync(join(root, "src/renderer/styles.css"), join(dist, "styles.css"));
