// The shared catalog: a private course and a declined topic are never listed; picking a listed course starts it
// with its skills and sources.
import { BASE, check, fakeGemini, LOCAL, launch, skillmap } from "./lib.mjs";

// It shares courses, so it runs only against a local server, never a deployed site's real catalog.
if (!LOCAL) {
	console.log("catalog checks skipped: not a local server");
	process.exit(0);
}

const map = (topic) => skillmap(topic, [{ name: "Moves", level: 0, focus: true }], "diagnostic");
const gemini = fakeGemini(() => "Let's see.\n\n**Where does it start?**" + map("Any"));
const browser = await launch();
const errors = [];
const posted = [];
const ctx = await browser.newContext({ viewport: { width: 1100, height: 900 } });
await ctx.route("https://generativelanguage.googleapis.com/**", gemini.handler);
const page = await ctx.newPage();
page.on("pageerror", (e) => errors.push(e.message));
page.on("request", (r) => r.url().endsWith("/api/catalog") && r.method() === "POST" && posted.push(r.postDataJSON().topic));
await page.goto(BASE);
await page.evaluate(() => localStorage.setItem("learn-anything.gemini-key", "AIzaFAKE"));

async function course(topic, keepPrivate) {
	await page.goto(BASE);
	await page.fill("input.topic", topic);
	if (keepPrivate) await page.check("#private");
	await page.click("button.go");
	await page.waitForFunction(() => document.querySelectorAll(".msg.tutor:not(.thinking)").length === 1);
	await page.waitForTimeout(800);
}
await course(`Chess openings ${Date.now()}`, false);
await course("My diary entries", true);
await course("Private matters of my neighbour", false);

const r = { posted: posted.map((t) => t.replace(/ \d+$/, "")) };
// Back home, the shared course is listed; picking it starts a course with its skills and sources.
await page.goto(BASE);
await page.waitForSelector(".shared-card");
await page.fill(".shared-head input.search", "chess openings");
// Wait for the search to narrow the list: every card shown is a chess course.
await page.waitForFunction(() => {
	const names = [...document.querySelectorAll(".shared-card .course-name")].map((n) => n.textContent ?? "");
	return names.length > 0 && names.every((n) => n.startsWith("Chess openings"));
});
r.listed = await page.$$eval(".shared-card .course-name", (n) => n.map((x) => x.textContent));
r.noDiary = !r.listed.some((t) => t.includes("diary") || t.includes("neighbour"));
await page.click(".shared-card");
await page.waitForFunction(() => document.querySelectorAll(".msg.tutor:not(.thinking)").length === 1);
r.firstAsk = JSON.stringify(gemini.seen.bodies.at(-1).contents[0]).includes("Other learners' course on this covered these skills: Moves");
r.errors = errors;
await browser.close();

const f = [];
if (r.posted.join() !== "Chess openings") f.push(`shared: ${r.posted}`);
if (!r.noDiary) f.push("a private or declined course was listed");
if (!r.firstAsk) f.push("a course from the catalog did not start from its skills");
if (errors.length) f.push(`page errors: ${errors}`);
check(r, f);
