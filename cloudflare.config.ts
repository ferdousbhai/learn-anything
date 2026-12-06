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
		observability: { enabled: true, redactQueryString: true },
		// The page is static; only /api/* reaches the Worker.
		assets: {
			notFoundHandling: "single-page-application",
			runWorkerFirst: ["/api/*"],
		},
		// One SQLite-backed Durable Object per learner holds their courses and streak.
		exports: {
			Learner: exports.durableObject({ storage: "sqlite" }),
		},
		env: {
			API_RATE_LIMITER: bindings.rateLimit({
				namespace: "2001",
				simple: { limit: 120, period: 60 },
			}),
		},
	},
});
