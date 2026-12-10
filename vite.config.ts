import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig, type Plugin } from "vite-plus";

/** Stamps the built /assets/* chunk list and cache hash into sw.js so lazy chunks work offline. */
function swManifest(): Plugin {
	let outDir = "";
	let assets: string[] = [];
	return {
		name: "sw-manifest",
		apply: "build",
		writeBundle(options, bundle) {
			if (this.environment?.name !== "client" || !options.dir) return;
			outDir = options.dir;
			assets = Object.keys(bundle)
				.filter((f) => f.startsWith("assets/"))
				.map((f) => `/${f}`)
				.sort();
		},
		closeBundle() {
			if (!outDir || !assets.length) return;
			const swPath = join(outDir, "sw.js");
			const hash = createHash("sha256").update(assets.join("\n")).digest("hex").slice(0, 8);
			const next = readFileSync(swPath, "utf8")
				.replace('const CACHE = "learn-anything-shell-v2";', `const CACHE = "learn-anything-${hash}";`)
				.replace("const PRECACHE = [];", `const PRECACHE = ${JSON.stringify(assets)};`);
			writeFileSync(swPath, next);
		},
	};
}

export default defineConfig({
	plugins: [cloudflare(), swManifest()],
	build: {
		target: "es2024",
		cssTarget: ["chrome123", "safari17.5", "firefox128"],
		modulePreload: { polyfill: false },
	},
	environments: {
		ssr: {
			build: { minify: true },
		},
	},
});
