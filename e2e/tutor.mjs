// Start a course, answer twice, level up, reload; check the key only ever goes to Google.
import { BASE, check, fakeGemini, LOCAL, launch, skillmap, sources } from "./lib.mjs";

const KEY = "AIzaFAKEKEY123";
const skills = (lv) => [
	{ name: "Base cases", level: lv, focus: true },
	{ name: "The call stack", level: 1, focus: false },
	{ name: "Recursive structure", level: 0, focus: false },
];
const replies = [
	"I'll ask a few questions to see where you are.\n\n**What happens with no base case?**" +
		sources(["https://docs.python.org/3/tutorial/controlflow.html", "https://broken.example/recursion"]) +
		skillmap("Recursion", skills(0), "diagnostic"),
	"Right.\n\n- one\n- `two`\n\n**What does each call push onto the stack?**" + skillmap("Recursion", skills(2)),
	"Level 3 on base cases.\n\n**Write a base case for factorial.**" + skillmap("Recursion", skills(3)),
];
const gemini = fakeGemini((i) => replies[Math.min(i, replies.length - 1)]);
const browser = await launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
await ctx.route("https://generativelanguage.googleapis.com/**", gemini.handler);
const page = await ctx.newPage();
const errors = [];
const toOurApi = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("request", (r) => r.url().includes("/api/") && toOurApi.push((r.postData() ?? "") + JSON.stringify(r.headers())));

await page.goto(BASE);
await page.fill("input.topic", "Recursion");
await page.click("button.go");
await page.fill("dialog input[type=password]", KEY);
await page.click("dialog button.go");
await page.waitForFunction(() => document.querySelectorAll(".skills li").length === 3);
const firstText = await page.textContent(".msg.tutor");
await page.fill("textarea.reply", "It never stops and overflows the stack");
await page.keyboard.press("Enter");
await page.waitForFunction(() => document.querySelectorAll(".msg.tutor").length === 2 && !document.querySelector(".thinking"));
await page.fill("textarea.reply", "The return address and locals");
await page.click("button.send");
await page.waitForSelector(".levelup");
// The learner adds a source of their own.
await page.fill("input.source-url", "https://en.wikipedia.org/wiki/Recursion");
await page.press("input.source-url", "Enter");
const r = {
	xp: await page.textContent(".stat.xp"),
	spent: await page.textContent(".spent"),
	trustedTypes: await page.evaluate(() => {
		try {
			document.body.insertAdjacentHTML("beforeend", "<b>x</b>");
			return "allowed";
		} catch {
			return "blocked";
		}
	}),
};
await page.waitForTimeout(800);
await page.reload();
await page.waitForFunction(() => document.querySelectorAll(".msg.tutor").length === 3);
r.focusPips = await page.locator(".skills li.focus .pips i.on").count();
r.keyToOurServer = toOurApi.some((b) => b.includes(KEY));
r.referers = [...new Set(gemini.seen.referers)];
r.cookiesToGoogle = gemini.seen.cookies.length;
r.thoughtSignatureKept = JSON.stringify(gemini.seen.bodies[2]?.contents).includes("sig1");
r.thinkingLevel = gemini.seen.bodies[0]?.generationConfig?.thinkingConfig?.thinkingLevel;
r.urlContextOn = gemini.seen.bodies.every((b) => JSON.stringify(b.tools) === '[{"url_context":{}}]');
const systemOf = (n) => gemini.seen.bodies[n]?.systemInstruction?.parts?.[0]?.text ?? "";
r.sourcesSent = [systemOf(0).includes("None yet"), systemOf(1).includes("- https://docs.python.org/"), systemOf(2).includes("broken.example")];
r.sourceStates = await page.$$eval(".source-list li", (lis) => lis.map((li) => li.className));
// The course went to the shared catalog as an outline: topic, skills and the sources read, nothing said.
const listed = await (await fetch(`${BASE}/api/catalog?q=recursion`)).json();
const entry = listed.entries.find((e) => e.topic === "Recursion");
r.shared = entry ? { skills: entry.skills.length, sources: entry.sources, leaked: JSON.stringify(entry).includes("overflows") } : null;
r.topicChecks = gemini.seen.checks ?? 0;
r.errors = errors;
await browser.close();

const f = [];
if (firstText.includes("skillmap") || firstText.includes("sources")) f.push("an app block leaked into the message");
if (!r.urlContextOn) f.push("URL context tool not on every request");
if (r.sourcesSent.join() !== "true,true,false") f.push(`sources in the prompt: ${r.sourcesSent}`);
if (r.sourceStates.join() !== "read,failed,unread") f.push(`source states: ${r.sourceStates}`);
if (r.xp !== "45 XP") f.push(`xp ${r.xp}, expected 45 XP`);
if (r.spent !== "5¢") f.push(`spent ${r.spent}, expected 5¢`);
if (r.focusPips !== 3) f.push("level 3 not kept after reload");
if (r.keyToOurServer) f.push("the Gemini key reached our server");
if (r.cookiesToGoogle) f.push("cookies were sent to Google");
if (r.referers.some((x) => x !== `${new URL(BASE).origin}/`)) f.push(`Referer to Google: ${r.referers}`);
if (!r.thoughtSignatureKept) f.push("thought signature not sent back");
if (r.thinkingLevel !== "high") f.push("thinking level is not high");
if (BASE.startsWith("https://") && r.trustedTypes !== "blocked") f.push("Trusted Types not enforced");
if (LOCAL && (!r.shared || r.shared.skills !== 3 || r.shared.sources.join() !== "https://docs.python.org/3/tutorial/controlflow.html"))
	f.push(`catalog entry: ${JSON.stringify(r.shared)}`);
if (r.shared?.leaked) f.push("the conversation reached the catalog");
if (LOCAL && r.topicChecks !== 1) f.push(`topic checked ${r.topicChecks} times, expected once`);
if (errors.length) f.push(`page errors: ${errors}`);
check(r, f);
