// Offline use, cleared cookies, the progress code, and a delete reaching another device.
import { BASE, check, fakeGemini, launch, skillmap } from "./lib.mjs";

const gemini = fakeGemini((i) => `Reply ${i + 1}.\n\n**Question ${i + 1}?**` + skillmap("Tides", [
	{ name: "Gravity", level: Math.min(i + 1, 4), focus: true },
	{ name: "Orbits", level: 0, focus: false },
]));
const browser = await launch();
const r = {};
const errors = [];
const watch = (p) => p.on("pageerror", (e) => errors.push(e.message));

const ctx = await browser.newContext({ viewport: { width: 1100, height: 850 } });
await ctx.route("https://generativelanguage.googleapis.com/**", gemini.handler);
const page = await ctx.newPage();
watch(page);
await page.goto(BASE);
await page.evaluate(() => localStorage.setItem("learn-anything.gemini-key", "AIzaFAKE"));
await page.fill("input.topic", "Tides");
await page.click("button.go");
await page.waitForFunction(() => document.querySelectorAll(".msg.tutor:not(.thinking)").length === 1);
r.serviceWorker = await page
	.waitForFunction(() => navigator.serviceWorker?.controller, null, { timeout: 15000 })
	.then(() => true, () => false);
await page.waitForTimeout(1500); // let the sync flush
const courseUrl = page.url();

// Offline: the page and the course still open, and an answer is queued.
await ctx.setOffline(true);
await page.reload();
await page.waitForSelector(".msg.tutor", { timeout: 10000 });
r.offlineBadge = await page.isVisible(".stat.offline");
await page.fill("textarea.reply", "The moon pulls the water");
await page.click("button.send");
await page.waitForSelector(".msg.offline");
r.xpWhileOffline = await page.textContent(".stat.xp");
await page.goto(BASE);
await page.waitForSelector("a.course-card");
r.offlineHome = await page.textContent("a.course-card .course-name");
await page.goto(courseUrl);
await page.waitForSelector(".msg.offline");

// Back online: the queued answer goes to the tutor by itself.
await ctx.setOffline(false);
await page.waitForFunction(() => document.querySelectorAll(".msg.tutor:not(.thinking)").length === 2, null, { timeout: 15000 });
r.tutorCalls = gemini.seen.calls;
await page.waitForTimeout(1500);

// Cookies cleared: the browser reattaches to the same progress.
const code = (await ctx.cookies()).find((c) => c.name === "la_learner")?.value;
await ctx.clearCookies();
await page.goto(BASE);
await page.waitForSelector("a.course-card");
await page.waitForTimeout(1500);
r.reattached = !!code && (await ctx.cookies()).find((c) => c.name === "la_learner")?.value === code;

// A wiped browser: the progress code brings everything back.
const ctx2 = await browser.newContext();
const p2 = await ctx2.newPage();
watch(p2);
await p2.goto(BASE);
await p2.waitForSelector("h1");
r.freshCards = await p2.locator("a.course-card").count();
await p2.click("button[aria-label=Settings]");
await p2.fill(".codebox input", code);
await p2.click(".codebox button:has-text('Restore')");
await p2.waitForSelector("a.course-card", { timeout: 10000 });
r.restoredCards = await p2.locator("a.course-card").count();
await p2.click("a.course-card");
await p2.waitForFunction(() => document.querySelectorAll(".msg.tutor").length === 2);
r.restoredMessages = await p2.locator(".msg").count();

// Deleted on the second browser, gone from the first on its next sync.
await p2.click("button[aria-label='Delete course']");
await p2.click("dialog .go.danger");
await p2.waitForSelector("h1");
await page.reload();
await page.waitForTimeout(2500);
await page.reload();
await page.waitForSelector("h1");
r.firstBrowserCardsAfterDelete = await page.locator("a.course-card").count();
r.errors = errors;
await browser.close();

const f = [];
if (!r.serviceWorker) f.push("service worker never took control");
if (!r.offlineBadge) f.push("no offline badge");
if (r.xpWhileOffline !== "10 XP") f.push(`xp offline ${r.xpWhileOffline}`);
if (r.offlineHome !== "Tides") f.push("course list missing offline");
if (r.tutorCalls !== 2) f.push(`queued answer not sent (calls ${r.tutorCalls})`);
if (!r.reattached) f.push("did not reattach after cookies were cleared");
if (r.freshCards !== 0 || r.restoredCards !== 1 || r.restoredMessages !== 3) f.push("progress code restore failed");
if (r.firstBrowserCardsAfterDelete !== 0) f.push("delete did not reach the other browser");
if (errors.length) f.push(`page errors: ${errors}`);
check(r, f);
