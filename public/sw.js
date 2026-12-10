// Keeps the page itself available offline. Progress lives in IndexedDB (see
// src/client/local.ts); this worker caches only the app shell, never /api/* or Google.
const CACHE = "learn-anything-shell-v2";
const PRECACHE = [];
const SHELL = "/";

// A missing asset falls back to the HTML page with status 200; never cache that as a script.
const isAsset = (response) => response.ok && !(response.headers.get("content-type") ?? "").includes("text/html");

async function addAsset(cache, url) {
	const response = await fetch(url);
	if (isAsset(response)) await cache.put(url, response);
}

const assetsIn = (html) => [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]);

async function storeShell(response) {
	const cache = await caches.open(CACHE);
	const html = await response.clone().text();
	await cache.put(SHELL, response);
	const keep = new Set([...PRECACHE, ...assetsIn(html), "/favicon.svg"].map((p) => new URL(p, location.origin).href));
	await Promise.all(
		[...keep].map(async (url) => {
			if (!(await cache.match(url, { ignoreVary: true }))) await addAsset(cache, url);
		}),
	);
	// Drop assets from older deploys.
	for (const req of await cache.keys()) {
		if (new URL(req.url).pathname.startsWith("/assets/") && !keep.has(req.url)) await cache.delete(req);
	}
}

self.addEventListener("install", (event) => {
	event.waitUntil(fetch(SHELL, { cache: "no-store" }).then(storeShell));
	self.skipWaiting();
});

self.addEventListener("activate", (event) => {
	event.waitUntil(
		(async () => {
			for (const name of await caches.keys()) if (name !== CACHE) await caches.delete(name);
			await self.clients.claim();
		})(),
	);
});

self.addEventListener("fetch", (event) => {
	const { request } = event;
	const url = new URL(request.url);
	if (request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/")) return;

	if (request.mode === "navigate") {
		// Fresh page when online; the cached shell when not. Every route is the same SPA shell.
		event.respondWith(
			fetch(request)
				.then((response) => {
					if (response.ok) event.waitUntil(storeShell(response.clone()));
					return response;
				})
				.catch(async () => (await caches.match(SHELL, { ignoreVary: true })) ?? Response.error()),
		);
		return;
	}

	if (url.pathname.startsWith("/assets/") || url.pathname === "/favicon.svg") {
		// Hashed file names never change, so the cache is always right.
		event.respondWith(
			caches.match(request, { ignoreVary: true }).then(
				(hit) =>
					hit ??
					fetch(request).then(async (response) => {
						if (isAsset(response)) await (await caches.open(CACHE)).put(request, response.clone());
						return response;
					}),
			),
		);
	}
});
