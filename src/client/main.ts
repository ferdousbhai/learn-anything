import "./style.css";
import TUTOR_PROMPT from "./tutor-prompt.md?raw";
import { checkKey, costOf, GeminiError, streamReply, type Content } from "./gemini.ts";
import { keyStore } from "./key.ts";
import { renderMarkdown } from "./markdown.ts";
import { levelUps, parseSkillMap, progressOf, visibleText, type SkillMap } from "./skillmap.ts";
import {
	addSpend,
	api,
	freshProfile,
	monthSpend,
	recordAnswer,
	settle,
	type Course,
	type CourseSummary,
	type Profile,
} from "./store.ts";

const SUGGESTIONS = [
	"How vaccines train the immune system",
	"Bayes' theorem",
	"Chords and why they sound the way they do",
	"How a CPU runs a program",
	"Options pricing",
	"The Spanish subjunctive",
	"Git internals",
	"Game theory",
	"Photosynthesis",
	"SQL joins",
	"Supply and demand",
	"How neural networks learn",
	"Probability puzzles",
	"Plate tectonics",
	"Recursion",
	"The French Revolution",
	"How TLS keeps a connection private",
	"Stoic philosophy",
];

// Long courses send only the recent turns; the saved skill map carries the rest.
const HISTORY_LIMIT = 40;

const $ = <T extends HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector<T>(sel)!;

function el<K extends keyof HTMLElementTagNameMap>(
	tag: K,
	props: Partial<HTMLElementTagNameMap[K]> & { class?: string } = {},
	...children: (Node | string | null | false)[]
): HTMLElementTagNameMap[K] {
	const node = document.createElement(tag);
	const { class: cls, ...rest } = props;
	if (cls) node.className = cls;
	Object.assign(node, rest);
	for (const c of children) if (c !== null && c !== false) node.append(c);
	return node;
}

const app = $("#app");
let profile: Profile = freshProfile();
let courses: CourseSummary[] = [];
let loaded = false;

// ---------- Profile header ----------

function header(): HTMLElement {
	const p = settle(profile);
	const ring = Math.min(1, p.answersToday / p.goal);
	const lit = p.lastDay === p.today;
	return el(
		"header",
		{ class: "bar" },
		el("a", { class: "brand", href: "/", onclick: nav("/") }, el("span", { class: "dot" }), "Learn Anything"),
		el(
			"div",
			{ class: "stats" },
			el(
				"span",
				{ class: `stat streak${lit ? " lit" : ""}`, title: `Best streak: ${p.best} days` },
				el("span", { class: "flame", ariaHidden: "true" }, "🔥"),
				String(p.streak),
			),
			el("span", { class: "stat xp", title: "Experience" }, `${p.xp} XP`),
			el(
				"span",
				{ class: "stat goal", title: `Today: ${p.answersToday} of ${p.goal} answers` },
				ringSvg(ring),
				`${Math.min(p.answersToday, p.goal)}/${p.goal}`,
			),
			el("button", { class: "icon", title: "Settings", ariaLabel: "Settings", onclick: () => openSettings() }, "⚙"),
		),
	);
}

function fillBar(fraction: number): HTMLElement {
	const bar = el("span");
	bar.style.width = `${Math.round(fraction * 100)}%`;
	return bar;
}

function ringSvg(fraction: number): SVGSVGElement {
	const ns = "http://www.w3.org/2000/svg";
	const svg = document.createElementNS(ns, "svg");
	svg.setAttribute("viewBox", "0 0 36 36");
	svg.setAttribute("class", "ring");
	const track = document.createElementNS(ns, "circle");
	const fill = document.createElementNS(ns, "circle");
	for (const c of [track, fill]) {
		c.setAttribute("cx", "18");
		c.setAttribute("cy", "18");
		c.setAttribute("r", "15");
	}
	track.setAttribute("class", "track");
	fill.setAttribute("class", "fill");
	fill.setAttribute("stroke-dasharray", `${(fraction * 94.25).toFixed(1)} 94.25`);
	svg.append(track, fill);
	return svg;
}

// ---------- Routing ----------

function nav(path: string) {
	return (e?: Event) => {
		e?.preventDefault();
		if (location.pathname !== path) history.pushState(null, "", path);
		route();
	};
}

addEventListener("popstate", () => route());

let abort: AbortController | null = null;

async function route(): Promise<void> {
	abort?.abort();
	abort = null;
	if (!loaded) {
		try {
			const state = await api.state();
			profile = settle(state.profile ?? freshProfile());
			courses = state.courses;
		} catch {
			// Offline or blocked: start fresh, saves will retry on the next turn.
		}
		loaded = true;
	}
	const m = location.pathname.match(/^\/c\/([A-Za-z0-9_-]{8,64})$/);
	if (m) await showCourse(m[1]);
	else showHome();
}

// ---------- Home ----------

function showHome(): void {
	document.title = "Learn Anything";
	const picks = [...SUGGESTIONS].sort(() => Math.random() - 0.5).slice(0, 6);
	const input = el("input", {
		class: "topic",
		placeholder: "Anything: calculus, chess openings, how bridges stand up…",
		ariaLabel: "What do you want to learn?",
		maxLength: 200,
		autocomplete: "off",
	});
	const mastery = el("input", { type: "checkbox", id: "mastery" });
	const start = (topic: string) => {
		topic = topic.trim();
		if (topic) startCourse(topic, mastery.checked);
	};
	input.addEventListener("keydown", (e) => {
		if (e.key === "Enter") start(input.value);
	});

	const list = courses.length
		? el(
				"section",
				{ class: "courses" },
				el("h2", {}, "Keep going"),
				...courses.map((c) => {
					const stale = c.progress < 1 && Date.now() - c.updatedAt > 20 * 3600_000;
					return el(
						"a",
						{ class: "course-card", href: `/c/${c.id}`, onclick: nav(`/c/${c.id}`) },
						el(
							"div",
							{ class: "course-top" },
							el("span", { class: "course-name" }, c.topic),
							c.progress >= 1
								? el("span", { class: "badge done" }, "Mastered")
								: stale
									? el("span", { class: "badge due" }, "Review due")
									: null,
						),
						el("div", { class: "meter" }, fillBar(c.progress)),
						el("span", { class: "course-sub" }, `${Math.round(c.progress * 100)}% · ${ago(c.updatedAt)}`),
					);
				}),
			)
		: null;

	app.replaceChildren(
		header(),
		el(
			"main",
			{ class: "home" },
			el("h1", {}, "What do you want to get good at?"),
			el(
				"p",
				{ class: "lede" },
				"A tutor that asks instead of lectures. It finds what you already know, then questions you until you can explain it back.",
			),
			el(
				"div",
				{ class: "ask" },
				input,
				el("button", { class: "go", onclick: () => start(input.value) }, "Start"),
			),
			el("label", { class: "mastery", htmlFor: "mastery" }, mastery, "Aim for full mastery (5/5)"),
			el(
				"div",
				{ class: "chips" },
				...picks.map((t) => el("button", { class: "chip", onclick: () => start(t) }, t)),
			),
			list,
		),
		footer(),
	);
	if (matchMedia("(pointer: fine)").matches) input.focus();
}

function footer(): HTMLElement {
	return el(
		"footer",
		{ class: "foot" },
		"Tutoring method: ",
		el(
			"a",
			{ href: "https://github.com/janestreet/agent_skills", target: "_blank", rel: "noopener" },
			"Jane Street's socratic-tutor skill",
		),
		" (MIT). Model: Gemini 4 Neon on your own key. ",
		el("a", { href: "https://github.com/ferdousbhai/learn-anything", target: "_blank", rel: "noopener" }, "Source"),
	);
}

function ago(t: number): string {
	const m = Math.round((Date.now() - t) / 60000);
	if (m < 1) return "just now";
	if (m < 60) return `${m} min ago`;
	const h = Math.round(m / 60);
	if (h < 24) return `${h} h ago`;
	const d = Math.round(h / 24);
	return d === 1 ? "yesterday" : `${d} days ago`;
}

function newId(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(12));
	return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function startCourse(topic: string, mastery: boolean): Promise<void> {
	if (!keyStore.get() && !(await askForKey())) return;
	const course: Course = {
		id: newId(),
		topic,
		mastery,
		createdAt: Date.now(),
		updatedAt: Date.now(),
		progress: 0,
		map: null,
		contents: [
			{
				role: "user",
				parts: [{ text: `Teach me: ${topic}${mastery ? "\n\nI want full mastery (5/5)." : ""}` }],
			},
		],
	};
	openCourse = course;
	history.pushState(null, "", `/c/${course.id}`);
	await showCourse(course.id, true);
}

// ---------- Course ----------

let openCourse: Course | null = null;

async function showCourse(id: string, fresh = false): Promise<void> {
	let course = openCourse?.id === id ? openCourse : null;
	if (!course) {
		app.replaceChildren(header(), el("main", { class: "loading" }, "Loading…"));
		try {
			course = await api.course(id);
		} catch {
			app.replaceChildren(
				header(),
				el(
					"main",
					{ class: "home" },
					el("h1", {}, "Course not found"),
					el("p", { class: "lede" }, "It may have been deleted, or it was started in another browser."),
					el("a", { class: "go", href: "/", onclick: nav("/") }, "Back home"),
				),
			);
			return;
		}
	}
	openCourse = course;
	document.title = `${course.topic} · Learn Anything`;

	const thread = el("div", { class: "thread", role: "log", ariaLive: "polite" });
	const mapPanel = el("aside", { class: "map" });
	const box = el("textarea", {
		class: "reply",
		rows: 1,
		placeholder: "Your answer…",
		ariaLabel: "Your answer",
		maxLength: 8000,
	});
	const send = el("button", { class: "go send", ariaLabel: "Send" }, "Send");
	const quick = el(
		"div",
		{ class: "quick" },
		...["Just tell me", "Harder", "Easier", "Show progress"].map((q) =>
			el("button", { class: "chip small", onclick: () => submit(q.toLowerCase()) }, q),
		),
	);

	const c = course;
	const spentLabel = el("span", {
		class: "spent",
		title: "Estimated Gemini cost of this course, billed to your key (your AI Pro or Ultra credits first)",
	}, money(c.spent ?? 0));
	const drawMap = () => renderMap(mapPanel, c);
	const autosize = () => {
		box.style.height = "auto";
		box.style.height = `${Math.min(box.scrollHeight, 220)}px`;
	};
	box.addEventListener("input", autosize);
	box.addEventListener("keydown", (e) => {
		if (e.key === "Enter" && !e.shiftKey && !e.isComposing && matchMedia("(pointer: fine)").matches) {
			e.preventDefault();
			submit(box.value);
		}
	});
	send.addEventListener("click", () => submit(box.value));

	app.replaceChildren(
		header(),
		el(
			"div",
			{ class: "course" },
			el(
				"div",
				{ class: "course-head" },
				el("a", { class: "back", href: "/", onclick: nav("/"), ariaLabel: "All courses" }, "←"),
				el("h1", {}, c.topic),
				spentLabel,
				el(
					"button",
					{ class: "icon", title: "Delete course", ariaLabel: "Delete course", onclick: () => removeCourse(c) },
					"🗑",
				),
			),
			mapPanel,
			el("main", { class: "chat" }, thread, el("div", { class: "composer" }, quick, el("div", { class: "row" }, box, send))),
		),
	);
	drawMap();

	// The opening "Teach me" line is shown as a header, not a bubble.
	c.contents.forEach((msg, n) => {
		if (n === 0) return;
		thread.append(bubble(msg));
	});
	scrollDown(thread);

	let busy = false;
	async function submit(text: string): Promise<void> {
		text = text.trim();
		if (!text || busy) return;
		box.value = "";
		autosize();
		c.contents.push({ role: "user", parts: [{ text }] });
		thread.append(bubble(c.contents.at(-1)!));
		profile = recordAnswer(profile);
		await turn();
	}

	async function turn(): Promise<void> {
		const key = keyStore.get();
		if (!key) {
			if (!(await askForKey())) return;
			return turn();
		}
		busy = true;
		send.disabled = true;
		const live = el("div", { class: "msg tutor thinking" }, el("span", { class: "dots" }, "Thinking"));
		thread.append(live);
		scrollDown(thread);
		abort = new AbortController();
		try {
			const { reply, usage } = await streamReply(
				key,
				systemFor(c),
				historyFor(c),
				(text) => {
					const shown = visibleText(text);
					if (!shown) return;
					live.className = "msg tutor";
					live.replaceChildren(renderMarkdown(shown));
					scrollDown(thread, true);
				},
				abort.signal,
			);
			c.contents.push(reply);
			const usd = costOf(usage);
			c.spent = (c.spent ?? 0) + usd;
			addSpend(profile, usd);
			spentLabel.textContent = money(c.spent);
			const map = parseSkillMap(reply.parts[0].text ?? "");
			if (map) {
				for (const up of levelUps(c.map, map)) {
					profile.xp += 25 * (up.to - up.from);
					celebrate(`${up.name}: level ${up.to}`);
				}
				if (map.phase === "complete" && c.map?.phase !== "complete") {
					profile.xp += 200;
					celebrate(`You mastered ${c.topic}`, true);
				}
				c.map = map;
				c.progress = progressOf(map);
				drawMap();
			}
			live.replaceChildren(renderMarkdown(visibleText(reply.parts[0].text ?? "")));
			c.updatedAt = Date.now();
			save(c);
		} catch (err) {
			live.remove();
			if ((err as Error).name === "AbortError") return;
			// Drop the unanswered question so the course stays a clean back-and-forth.
			const lost = c.contents.at(-1)?.role === "user" && c.contents.length > 1 ? c.contents.pop() : null;
			const retry = el("button", { class: "chip small" }, "Try again");
			const note = el("div", { class: "msg error" }, explain(err), " ", retry);
			retry.onclick = () => {
				note.remove();
				if (lost) {
					c.contents.push(lost);
				}
				turn();
			};
			if (lost) thread.lastElementChild?.remove();
			if (lost) thread.append(bubble(lost));
			thread.append(note);
			if (err instanceof GeminiError && (err.status === 400 || err.status === 401 || err.status === 403))
				keyHint(note);
		} finally {
			busy = false;
			send.disabled = false;
			refreshHeader();
			if (matchMedia("(pointer: fine)").matches) box.focus();
		}
	}

	if (fresh || c.contents.at(-1)?.role === "user") await turn();
}

function money(usd: number): string {
	if (usd < 0.995) return `${Math.max(0, Math.round(usd * 100))}¢`;
	return `$${usd.toFixed(2)}`;
}

function bubble(msg: Content): HTMLElement {
	const text = msg.parts.map((p) => p.text ?? "").join("");
	if (msg.role === "user") return el("div", { class: "msg me" }, text);
	return el("div", { class: "msg tutor" }, renderMarkdown(visibleText(text)));
}

function systemFor(c: Course): string {
	if (c.contents.length <= HISTORY_LIMIT || !c.map) return TUTOR_PROMPT;
	return `${TUTOR_PROMPT}\n\n## Where this course stands\n\nThe earlier part of this course is not shown. The course is about: ${c.topic}. The latest skill map was:\n\n\`\`\`skillmap\n${JSON.stringify(c.map)}\n\`\`\``;
}

function historyFor(c: Course): Content[] {
	if (c.contents.length <= HISTORY_LIMIT) return c.contents;
	let recent = c.contents.slice(-HISTORY_LIMIT);
	while (recent.length && recent[0].role !== "user") recent = recent.slice(1);
	return recent;
}

function explain(err: unknown): string {
	if (err instanceof GeminiError) {
		if (err.status === 429)
			return "Gemini says the key is out of quota. Gemini 4 Neon needs billing turned on for the key's project.";
		if (err.status === 400 || err.status === 401 || err.status === 403) return `Gemini refused the key: ${err.message}`;
		return err.message;
	}
	return "Could not reach Gemini. Check your connection.";
}

function keyHint(note: HTMLElement): void {
	note.append(" ", el("button", { class: "chip small", onclick: () => askForKey() }, "Change key"));
}

function scrollDown(thread: HTMLElement, onlyIfNear = false): void {
	const doc = document.scrollingElement ?? document.documentElement;
	if (onlyIfNear && doc.scrollHeight - doc.scrollTop - innerHeight > 240) return;
	requestAnimationFrame(() => doc.scrollTo({ top: doc.scrollHeight }));
	void thread;
}

function renderMap(panel: HTMLElement, c: Course): void {
	const map = c.map;
	if (!map) {
		panel.replaceChildren(
			el("h2", {}, "Skill map"),
			el("p", { class: "muted" }, "Appears after a few warm-up questions."),
		);
		return;
	}
	const phase: Record<SkillMap["phase"], string> = {
		diagnostic: "Finding your level",
		learning: "Learning",
		assessment: "Final assessment",
		complete: "Mastered",
	};
	panel.replaceChildren(
		el(
			"div",
			{ class: "map-head" },
			el("h2", {}, "Skill map"),
			el("span", { class: `phase ${map.phase}` }, phase[map.phase]),
		),
		el("div", { class: "overall" }, fillBar(progressOf(map))),
		el("p", { class: "muted" }, `${Math.round(progressOf(map) * 100)}% to ${map.target}/5 on every skill`),
		el(
			"ul",
			{ class: "skills" },
			...map.skills.map((s) =>
				el(
					"li",
					{ class: `${s.focus ? "focus" : ""}${s.level >= map.target ? " earned" : ""}` },
					el("span", { class: "skill-name" }, s.name),
					el(
						"span",
						{ class: "pips", ariaLabel: `level ${s.level} of 5` },
						...[1, 2, 3, 4, 5].map((n) => el("i", { class: n <= s.level ? "on" : n <= map.target ? "" : "extra" })),
					),
				),
			),
		),
	);
}

function refreshHeader(): void {
	const old = document.querySelector("header.bar");
	old?.replaceWith(header());
	api.saveProfile(profile).catch(() => {});
}

function save(c: Course): void {
	const summary = { id: c.id, topic: c.topic, progress: c.progress, updatedAt: c.updatedAt };
	courses = [summary, ...courses.filter((x) => x.id !== c.id)];
	api.saveCourse(c).catch((e) => toast(`Progress not saved: ${(e as Error).message}`));
}

async function removeCourse(c: Course): Promise<void> {
	if (!(await confirmDialog(`Delete “${c.topic}” and its progress?`, "Delete"))) return;
	await api.deleteCourse(c.id).catch(() => {});
	courses = courses.filter((x) => x.id !== c.id);
	openCourse = null;
	nav("/")();
}

// ---------- Celebration ----------

function celebrate(text: string, big = false): void {
	const t = el("div", { class: `levelup${big ? " big" : ""}` }, el("strong", {}, big ? "Mastered" : "Level up"), text);
	const burst = el("div", { class: "burst", ariaHidden: "true" });
	for (let i = 0; i < (big ? 36 : 18); i++) {
		const bit = el("i");
		bit.style.setProperty("--a", `${(360 / (big ? 36 : 18)) * i}deg`);
		bit.style.setProperty("--d", `${60 + Math.random() * (big ? 140 : 70)}px`);
		bit.style.setProperty("--h", `${Math.floor(Math.random() * 360)}`);
		burst.append(bit);
	}
	t.prepend(burst);
	document.body.append(t);
	navigator.vibrate?.(big ? [30, 60, 30] : 20);
	setTimeout(() => t.remove(), big ? 4200 : 2600);
}

function toast(text: string): void {
	const t = el("div", { class: "toast" }, text);
	document.body.append(t);
	setTimeout(() => t.remove(), 4000);
}

// ---------- Dialogs ----------

function dialog(...children: Node[]): HTMLDialogElement {
	const d = el("dialog", { class: "sheet" }, ...children);
	d.addEventListener("close", () => d.remove());
	document.body.append(d);
	d.showModal();
	return d;
}

function confirmDialog(text: string, action: string): Promise<boolean> {
	return new Promise((resolve) => {
		const d = dialog(
			el("p", {}, text),
			el(
				"div",
				{ class: "actions" },
				el("button", { class: "chip", onclick: () => d.close("no") }, "Cancel"),
				el("button", { class: "go danger", onclick: () => d.close("yes") }, action),
			),
		);
		d.addEventListener("close", () => resolve(d.returnValue === "yes"));
	});
}

const AI_STUDIO = "https://aistudio.google.com";

function link(href: string, text: string): HTMLAnchorElement {
	return el("a", { href, target: "_blank", rel: "noopener noreferrer" }, text);
}

function creditSteps(): HTMLElement {
	return el(
		"ol",
		{ class: "steps" },
		el(
			"li",
			{},
			"Open ",
			link(AI_STUDIO, "Google AI Studio"),
			" with the Google account that pays for AI Pro or Ultra, and click ",
			el("strong", {}, "Claim monthly credits"),
			" in the left menu.",
		),
		el(
			"li",
			{},
			"Keep the ",
			el("strong", {}, "Default Gemini Project"),
			", click ",
			el("strong", {}, "Set up billing"),
			" and buy the $5 minimum. Your credits are spent before that $5, but it has to stay above $0 or the credits pause.",
		),
		el(
			"li",
			{},
			"Click ",
			el("strong", {}, "Redeem and Continue"),
			" with ",
			el("strong", {}, "Auto-apply future credits"),
			" left on, so each month's grant lands by itself: $10 on Pro, $40 or $100 on Ultra.",
		),
		el(
			"li",
			{},
			"Open ",
			link(`${AI_STUDIO}/api-keys`, "API keys"),
			", copy the key of that project and paste it below.",
		),
	);
}

function keySafety(): HTMLElement {
	return el(
		"details",
		{ class: "fineprint" },
		el("summary", {}, "How your key is kept"),
		el(
			"ul",
			{},
			el("li", {}, "It is stored in this browser for this site only, and sent only to Google. This site's server never receives it."),
			el("li", {}, "The page loads no outside scripts, and the browser refuses to run any injected HTML or script."),
			el("li", {}, "Untick “Remember on this device” on a shared computer: the key is then forgotten when the tab closes."),
			el(
				"li",
				{},
				"Cap the damage if it ever leaks: set a ",
				link(`${AI_STUDIO}/spend`, "monthly spend cap"),
				", and in Google Cloud restrict the key to the Generative Language API and the website learn.ferdousbhai.com.",
			),
		),
	);
}

function askForKey(): Promise<boolean> {
	return new Promise((resolve) => {
		const had = keyStore.hint();
		const input = el("input", {
			type: "password",
			class: "topic",
			placeholder: had ? `Saved key ending in ${had}. Paste a new one to replace it` : "Paste your Gemini API key",
			autocomplete: "off",
			spellcheck: false,
		});
		input.setAttribute("autocapitalize", "off");
		const remember = el("input", { type: "checkbox", id: "remember", checked: had ? keyStore.remembered() : true });
		const status = el("p", { class: "muted status" });
		const saveBtn = el("button", { class: "go" }, "Save key");
		const d = dialog(
			el("h2", {}, "Use your Google AI credits"),
			el(
				"p",
				{},
				"The tutor runs on Gemini 4 Neon with your own Gemini API key. Google AI Pro and Ultra include monthly API credits that pay for it. A few cents a turn, so $100 a month covers thousands of questions.",
			),
			el(
				"details",
				{ class: "how", open: !had },
				el("summary", {}, "Point your AI Pro or Ultra credits at this app (2 minutes)"),
				creditSteps(),
				el(
					"p",
					{ class: "muted" },
					"Credits go to the main subscriber of a personal Google account; family members and Workspace accounts don't get them. Already have a key with billing? Paste it below.",
				),
			),
			input,
			el("label", { class: "mastery", htmlFor: "remember" }, remember, "Remember on this device"),
			keySafety(),
			status,
			el(
				"div",
				{ class: "actions" },
				el("button", { class: "chip", onclick: () => d.close("no") }, "Cancel"),
				saveBtn,
			),
		);
		const go = async () => {
			const key = input.value.replace(/\s+/g, "");
			if (!key) {
				if (had) {
					keyStore.set(keyStore.get()!, remember.checked);
					d.close("yes");
				}
				return;
			}
			saveBtn.disabled = true;
			status.textContent = "Checking the key with Google…";
			try {
				await checkKey(key);
				keyStore.set(key, remember.checked);
				input.value = "";
				d.close("yes");
				toast("Key saved. Gemini usage now draws on your credits.");
			} catch (e) {
				status.textContent = e instanceof GeminiError ? `Google says: ${e.message}` : "Could not reach Google.";
				saveBtn.disabled = false;
			}
		};
		saveBtn.onclick = go;
		input.addEventListener("keydown", (e) => {
			if (e.key === "Enter") go();
		});
		d.addEventListener("close", () => {
			input.value = "";
			resolve(d.returnValue === "yes");
		});
		if (matchMedia("(pointer: fine)").matches) input.focus();
	});
}

function openSettings(): void {
	const has = !!keyStore.get();
	const goal = el("select", { ariaLabel: "Daily goal" });
	for (const n of [5, 10, 20, 40]) goal.append(el("option", { value: String(n), selected: profile.goal === n }, `${n} answers a day`));
	goal.onchange = () => {
		profile.goal = Number(goal.value);
		refreshHeader();
	};
	const d = dialog(
		el("h2", {}, "Settings"),
		el("label", { class: "field" }, "Daily goal", goal),
		el("h3", {}, "Gemini key"),
		el(
			"p",
			{ class: "muted" },
			has
				? `Key ending in ${keyStore.hint()}, ${keyStore.remembered() ? "remembered on this device" : "kept until this tab closes"}.`
				: "No key saved yet.",
		),
		el(
			"p",
			{ class: "muted" },
			`About ${money(monthSpend(profile))} of Gemini usage this month from this browser. `,
			link(`${AI_STUDIO}/billing`, "Credits left"),
			" · ",
			link(`${AI_STUDIO}/spend`, "Spend cap"),
		),
		el(
			"div",
			{ class: "actions left" },
			el("button", { class: "chip", onclick: () => (d.close(), askForKey()) }, has ? "Change key" : "Add key"),
			has
				? el(
						"button",
						{
							class: "chip",
							onclick: () => {
								keyStore.clear();
								d.close();
								toast("Key removed from this browser.");
							},
						},
						"Remove key",
					)
				: null,
		),
		el("h3", {}, "Your progress"),
		el("p", { class: "muted" }, "Courses and streaks are saved under an anonymous ID in a cookie for this site."),
		el(
			"div",
			{ class: "actions left" },
			el(
				"button",
				{
					class: "chip danger-text",
					onclick: async () => {
						d.close();
						if (!(await confirmDialog("Delete every course, your streak and your XP?", "Delete all"))) return;
						await api.forget().catch(() => {});
						profile = freshProfile();
						courses = [];
						openCourse = null;
						nav("/")();
					},
				},
				"Delete all my progress",
			),
		),
		el("div", { class: "actions" }, el("button", { class: "go", onclick: () => d.close() }, "Done")),
	);
}

route();
