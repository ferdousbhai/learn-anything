import { bindings, defineConfig, exports } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
	worker: {
		name: "learn-anything",
		compatibilityDate: "2026-11-23",
		entrypoint,
		workersDev: false,
		previewUrls: false,
		domains: ["learn.ferdousbhai.com"],
		observability: { enabled: true, redactQueryString: true, traces: { enabled: true } },
		// The page is static; only /api/* reaches the Worker.
		assets: {
			notFoundHandling: "single-page-application",
			runWorkerFirst: ["/api/*"],
		},
		// One SQLite-backed Durable Object per learner holds their courses and streak; one more holds the shared
		// catalog of course outlines.
		exports: {
			Learner: exports.durableObject({ storage: "sqlite" }),
			Catalog: exports.durableObject({ storage: "sqlite" }),
		},
		env: {
			// The owner's token for removing a catalog entry (the page's /admin view).
			ADMIN_TOKEN: bindings.secret(),
			API_RATE_LIMITER: bindings.rateLimit({
				namespace: "2001",
				simple: { limit: 120, period: 60 },
			}),
		},
	},
});
