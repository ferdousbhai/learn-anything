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
	expect(await res.json()).toEqual({ profile: null, courses: [] });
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
	expect(state).toEqual({ profile: null, courses: [] });
});
