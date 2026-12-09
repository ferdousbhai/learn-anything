import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vite-plus";

export default defineConfig({
	// The admin token's secret has a test value here; the real one is only on Cloudflare.
	plugins: [cloudflareTest({ config: true, miniflare: { bindings: { ADMIN_TOKEN: "test-admin-token" } } })],
});
