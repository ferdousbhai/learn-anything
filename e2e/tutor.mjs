// Start a course, answer twice, level up, reload; check the key only ever goes to Google.
import { BASE, check, fakeGemini, launch, skillmap } from "./lib.mjs";

const KEY = "AIzaFAKEKEY123";
const skills = (lv) => [
	{ name: "Base cases", level: lv, focus: true },
	{ name: "The call stack", level: 1, focus: false },
	{ name: "Recursive structure", level: 0, focus: false },
];
const replies = [
	"I'll ask a few questions to see where you are.\n\n**What happens with no base case?**" + skillmap("Recursion", skills(0), "diagnostic"),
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
r.errors = errors;
await browser.close();

const f = [];
if (firstText.includes("skillmap")) f.push("skillmap block leaked into the message");
if (r.xp !== "45 XP") f.push(`xp ${r.xp}, expected 45 XP`);
if (r.spent !== "5¢") f.push(`spent ${r.spent}, expected 5¢`);
if (r.focusPips !== 3) f.push("level 3 not kept after reload");
if (r.keyToOurServer) f.push("the Gemini key reached our server");
if (r.cookiesToGoogle) f.push("cookies were sent to Google");
if (r.referers.some((x) => x !== `${new URL(BASE).origin}/`)) f.push(`Referer to Google: ${r.referers}`);
if (!r.thoughtSignatureKept) f.push("thought signature not sent back");
if (r.thinkingLevel !== "high") f.push("thinking level is not high");
if (BASE.startsWith("https://") && r.trustedTypes !== "blocked") f.push("Trusted Types not enforced");
if (errors.length) f.push(`page errors: ${errors}`);
check(r, f);
