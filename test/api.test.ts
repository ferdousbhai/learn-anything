import { SELF } from "cloudflare:test";
import { expect, it } from "vite-plus/test";

const origin = "https://example.com";

async function newLearner(): Promise<string> {
	const res = await SELF.fetch(`${origin}/api/state`);
	expect(res.status).toBe(200);
	const cookie = res.headers.get("set-cookie") ?? "";
	expect(cookie).toMatch(/HttpOnly/);
	expect(cookie).toMatch(/SameSite=Strict/);
	return cookie.split(";")[0];
}

const write = (cookie: string, path: string, method: string, body?: unknown) =>
	SELF.fetch(`${origin}${path}`, {
		method,
		headers: { cookie, origin, "content-type": "application/json" },
		body: body === undefined ? undefined : JSON.stringify(body),
	});

it("starts an empty learner and hands out an id cookie", async () => {
	const res = await SELF.fetch(`${origin}/api/state`);
	const body = await res.json<{ learner: string }>();
	expect(body).toMatchObject({ profile: null, courses: [], deleted: [], epoch: 0 });
	expect(res.headers.get("set-cookie")).toContain(`la_learner=${body.learner};`);
	expect(res.headers.get("set-cookie")).toMatch(/^la_learner=[0-9a-f-]{36};/);
});

it("saves, lists, reads and deletes a course", async () => {
	const cookie = await newLearner();
	const course = { id: "abcdef123456", topic: "Recursion", progress: 0.25, contents: [] };
	expect((await write(cookie, "/api/courses/abcdef123456", "PUT", course)).status).toBe(200);

	const state = await (await SELF.fetch(`${origin}/api/state`, { headers: { cookie } })).json<{ courses: { id: string; progress: number }[] }>();
	expect(state.courses).toHaveLength(1);
	expect(state.courses[0]).toMatchObject({ id: "abcdef123456", progress: 0.25 });

	const read = await SELF.fetch(`${origin}/api/courses/abcdef123456`, { headers: { cookie } });
	expect(await read.json()).toEqual(course);

	expect((await write(cookie, "/api/courses/abcdef123456", "DELETE")).status).toBe(200);
	expect((await SELF.fetch(`${origin}/api/courses/abcdef123456`, { headers: { cookie } })).status).toBe(404);
});

it("keeps learners apart", async () => {
	const a = await newLearner();
	const b = await newLearner();
	await write(a, "/api/courses/aaaaaaaaaaaa", "PUT", { id: "aaaaaaaaaaaa", topic: "A" });
	expect((await SELF.fetch(`${origin}/api/courses/aaaaaaaaaaaa`, { headers: { cookie: b } })).status).toBe(404);
});

it("refuses cross-site writes and mismatched ids", async () => {
	const cookie = await newLearner();
	const cross = await SELF.fetch(`${origin}/api/profile`, {
		method: "PUT",
		headers: { cookie, origin: "https://evil.example", "content-type": "application/json" },
		body: "{}",
	});
	expect(cross.status).toBe(403);
	expect((await write(cookie, "/api/courses/abcdef123456", "PUT", { id: "other1234567", topic: "x" })).status).toBe(400);
});

it("refuses an oversized course", async () => {
	const cookie = await newLearner();
	const big = { id: "bigbigbig123", topic: "x", pad: "a".repeat(1_600_000) };
	expect((await write(cookie, "/api/courses/bigbigbig123", "PUT", big)).status).toBe(413);
});

it("forgets everything on request", async () => {
	const cookie = await newLearner();
	await write(cookie, "/api/profile", "PUT", { xp: 50 });
	await write(cookie, "/api/forget", "POST", {});
	const state = await (await SELF.fetch(`${origin}/api/state`, { headers: { cookie } })).json();
	expect(state).toMatchObject({ profile: null, courses: [], deleted: [], epoch: 1 });
});

it("remembers deletes, so a stale copy cannot come back", async () => {
	const cookie = await newLearner();
	const course = { id: "zombie123456", topic: "Old", updatedAt: 1 };
	await write(cookie, "/api/courses/zombie123456", "PUT", course);
	await write(cookie, "/api/courses/zombie123456", "DELETE");
	expect((await write(cookie, "/api/courses/zombie123456", "PUT", course)).status).toBe(410);
	const state = await (await SELF.fetch(`${origin}/api/state`, { headers: { cookie } })).json<{ deleted: string[] }>();
	expect(state.deleted).toEqual(["zombie123456"]);
});

it("keeps the device's timestamp on a course", async () => {
	const cookie = await newLearner();
	await write(cookie, "/api/courses/stamped12345", "PUT", { id: "stamped12345", topic: "T", updatedAt: 1234 });
	const state = await (await SELF.fetch(`${origin}/api/state`, { headers: { cookie } })).json<{ courses: { updatedAt: number }[] }>();
	expect(state.courses[0].updatedAt).toBe(1234);
});

it("restores progress from a code after cookies are cleared", async () => {
	const cookie = await newLearner();
	const learner = (await (await SELF.fetch(`${origin}/api/state`, { headers: { cookie } })).json<{ learner: string }>()).learner;
	await write(cookie, "/api/courses/keepme123456", "PUT", { id: "keepme123456", topic: "Kept" });

	// A browser with no cookie gets a new, empty learner...
	const fresh = await SELF.fetch(`${origin}/api/state`);
	expect((await fresh.json<{ courses: unknown[] }>()).courses).toEqual([]);

	// ...until it hands back the code it remembered.
	const restored = await SELF.fetch(`${origin}/api/restore`, {
		method: "POST",
		headers: { origin, "content-type": "application/json" },
		body: JSON.stringify({ code: learner.toUpperCase() }),
	});
	expect(restored.status).toBe(200);
	expect(restored.headers.get("set-cookie")).toContain(`la_learner=${learner};`);
	const body = await restored.json<{ learner: string; courses: { id: string }[] }>();
	expect(body.learner).toBe(learner);
	expect(body.courses.map((c) => c.id)).toEqual(["keepme123456"]);
});

it("rejects anything but a real progress code", async () => {
	for (const code of ["", "abc", "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", 42]) {
		const res = await SELF.fetch(`${origin}/api/restore`, {
			method: "POST",
			headers: { origin, "content-type": "application/json" },
			body: JSON.stringify({ code }),
		});
		expect(res.status).toBe(400);
	}
});

it("shares an outline, merges a topic's learners, and lets only the owner remove it", async () => {
	const [one, two] = [await newLearner(), await newLearner()];
	const outline = { topic: "Linear Algebra", skills: ["Vectors", "Matrices"], sources: ["https://example.org/la", "javascript:x"], contents: ["never kept"] };
	const first = await write(one, "/api/catalog", "POST", outline);
	expect(first.status).toBe(200);
	const { key } = await first.json<{ key: string }>();
	// The same topic in other words is the same entry: a second learner counts once, however often they share it.
	for (let i = 0; i < 2; i++)
		expect((await write(two, "/api/catalog", "POST", { topic: "linear  algebra.", skills: ["Vectors", "Eigenvalues"], sources: ["https://example.org/eig"] })).status).toBe(200);
	const listedRes = await SELF.fetch(`${origin}/api/catalog?q=algebra`);
	expect(listedRes.headers.get("set-cookie")).toBeNull();
	const etag = listedRes.headers.get("etag") ?? "";
	expect(etag).toMatch(/^W\/"[0-9a-f]{16}"$/);
	expect((await SELF.fetch(`${origin}/api/catalog?q=algebra`, { headers: { "if-none-match": etag } })).status).toBe(304);
	const listed = await listedRes.json<{ entries: Record<string, unknown>[] }>();
	expect(listed.entries).toHaveLength(1);
	expect(listed.entries[0]).toMatchObject({
		key,
		topic: "Linear Algebra",
		skills: ["Vectors", "Eigenvalues"],
		sources: ["https://example.org/la", "https://example.org/eig"],
		learners: 2,
	});
	expect(JSON.stringify(listed)).not.toContain("never kept");
	expect((await (await SELF.fetch(`${origin}/api/catalog?q=biology`)).json<{ entries: unknown[] }>()).entries).toEqual([]);

	// Only the owner's token removes it, and a removed topic is not listed again.
	expect((await write(one, `/api/catalog/${key}`, "DELETE")).status).toBe(403);
	const asOwner = (method: string, path: string) =>
		SELF.fetch(`${origin}${path}`, { method, headers: { cookie: one, origin, authorization: "Bearer test-admin-token" } });
	expect((await asOwner("GET", "/api/admin")).status).toBe(200);
	expect((await asOwner("DELETE", `/api/catalog/${key}`)).status).toBe(200);
	expect((await SELF.fetch(`${origin}/api/catalog/${key}`)).status).toBe(404);
	expect((await write(two, "/api/catalog", "POST", outline)).status).toBe(410);
	expect((await write(one, "/api/catalog", "POST", { topic: "Empty", skills: [] })).status).toBe(400);
});
