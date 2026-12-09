import "./style.css";
import TUTOR_PROMPT from "./tutor-prompt.md?raw";
import * as catalog from "./catalog.ts";
import { checkKey, checkTopic, costOf, GeminiError, streamReply, textOf, type Content } from "./gemini.ts";
import { keyStore } from "./key.ts";
import * as sync from "./sync.ts";
import { renderMarkdown } from "./markdown.ts";
import { levelUps, parseSkillMap, progressOf, visibleText, type SkillMap } from "./skillmap.ts";
import { addSources, applyRetrieval, cleanUrl, MAX_SOURCES, parseSources, shortName, sourcesSection } from "./sources.ts";
import {
	addSpend,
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
		el("a", { class: "brand", href: "/", onclick: nav("/") }, "Learn Anything"),
		el(
			"div",
			{ class: "stats" },
			navigator.onLine ? null : el("span", { class: "stat offline", title: "Progress is saved on this device and syncs when you reconnect" }, "Offline"),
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
			({ profile, courses } = await sync.loadLocal());
		} catch {
			// No IndexedDB (private mode in some browsers): the server copy still works.
		}
		loaded = true;
		void pullFromServer();
	}
	const m = location.pathname.match(/^\/c\/([A-Za-z0-9_-]{8,64})$/);
	if (m) await showCourse(m[1]);
	else if (location.pathname === "/admin") showAdmin();
	else showHome();
}

/** Merges the server copy in the background and redraws the home page if it changed. */
async function pullFromServer(): Promise<void> {
	if (!(await sync.refresh())) return;
	({ profile, courses } = await sync.loadLocal());
	if (!location.pathname.startsWith("/c/")) showHome();
	else refreshHeader(false);
}

addEventListener("online", () => {
	refreshHeader(false);
	void pullFromServer();
});
addEventListener("offline", () => refreshHeader(false));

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
	const keepPrivate = el("input", { type: "checkbox", id: "private" });
	const start = (topic: string) => {
		topic = topic.trim();
		if (topic) startCourse(topic, mastery.checked, keepPrivate.checked);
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

	const shared = el("section", { class: "courses shared" });
	app.replaceChildren(
		header(),
		el(
			"main",
			{ class: "home" },
			el("h1", {}, "What do you want to get good at?"),
			el(
				"div",
				{ class: "ask" },
				input,
				el("button", { class: "go", onclick: () => start(input.value) }, "Start"),
			),
			el("label", { class: "mastery", htmlFor: "mastery" }, mastery, "Aim for full mastery (5/5)"),
			el(
				"label",
				{ class: "mastery", htmlFor: "private", title: "Others can take a shared course: its topic, skills and sources, never what you write." },
				keepPrivate,
				"Keep private",
			),
			el(
				"div",
				{ class: "chips" },
				...picks.map((t) => el("button", { class: "chip", onclick: () => start(t) }, t)),
			),
			list,
			shared,
		),
	);
	if (matchMedia("(pointer: fine)").matches) input.focus();
	void drawShared(shared, "", (entry) => startCourse(entry.topic, mastery.checked, keepPrivate.checked, entry));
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

async function startCourse(topic: string, mastery: boolean, keepPrivate: boolean, from?: catalog.Entry): Promise<void> {
	if (!keyStore.get() && !(await askForKey())) return;
	const course: Course = {
		id: newId(),
		topic,
		mastery,
		createdAt: Date.now(),
		updatedAt: Date.now(),
		progress: 0,
		map: null,
		sources: from ? addSources([], from.sources, "tutor") : [],
		share: keepPrivate ? "private" : "pending",
		contents: [
			{
				role: "user",
				parts: [
					{
						text:
							`Teach me: ${topic}${mastery ? "\n\nI want full mastery (5/5)." : ""}` +
							(from ? `\n\nOther learners' course on this covered these skills: ${from.skills.join("; ")}. Start from them.` : ""),
					},
				],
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
			course = await sync.loadCourse(id);
			if (!course) throw new Error("missing");
		} catch {
			app.replaceChildren(
				header(),
				el(
					"main",
					{ class: "home" },
					el("h1", {}, "Course not found"),
					el(
						"p",
						{ class: "lede" },
						navigator.onLine
							? "It may have been deleted. To bring progress over from another browser, use its progress code in Settings."
							: "You're offline, and this course isn't saved on this device yet.",
					),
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
	const sourcesPanel = el("div", { class: "sources" });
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
	const drawSources = () =>
		renderSources(sourcesPanel, c, () => {
			c.updatedAt = Date.now();
			save(c);
			drawSources();
		});
	const drawMap = () => {
		renderMap(mapPanel, c);
		mapPanel.append(sourcesPanel);
		drawSources();
	};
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
		const last = c.contents.at(-1);
		if (last?.role === "user" && c.contents.length > 1) {
			// Still unanswered (offline or an error): add to it, so turns keep alternating.
			last.parts = [{ text: `${last.parts.map((p) => p.text ?? "").join("")}\n\n${text}` }];
			thread.querySelector(".msg.error")?.remove();
			[...thread.querySelectorAll(".msg.me")].at(-1)?.remove();
			thread.append(bubble(last));
		} else {
			c.contents.push({ role: "user", parts: [{ text }] });
			thread.append(bubble(c.contents.at(-1)!));
			profile = recordAnswer(profile);
		}
		c.updatedAt = Date.now();
		save(c);
		refreshHeader();
		await turn();
	}

	let waiting: HTMLElement | null = null;
	function waitForConnection(): void {
		if (waiting) return;
		waiting = el(
			"div",
			{ class: "msg offline" },
			"You're offline. Your answer is saved and goes to the tutor when you reconnect.",
		);
		thread.append(waiting);
		scrollDown(thread);
		addEventListener(
			"online",
			() => {
				waiting?.remove();
				waiting = null;
				if (document.contains(thread)) void turn();
			},
			{ once: true },
		);
	}

	async function turn(): Promise<void> {
		const key = keyStore.get();
		if (!key) {
			if (!(await askForKey())) return;
			return turn();
		}
		if (!navigator.onLine) return waitForConnection();
		thread.querySelector(".msg.error")?.remove();
		busy = true;
		send.disabled = true;
		const live = el("div", { class: "msg tutor thinking" }, el("span", { class: "dots" }, "Thinking"));
		thread.append(live);
		scrollDown(thread);
		abort = new AbortController();
		try {
			const { reply, usage, read } = await streamReply(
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
			const said = textOf(reply);
			c.sources = addSources(applyRetrieval(c.sources ?? [], read), parseSources(said), "tutor");
			drawSources();
			const map = parseSkillMap(said);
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
			live.replaceChildren(renderMarkdown(visibleText(said)));
			c.updatedAt = Date.now();
			save(c);
			void share(c, key);
		} catch (err) {
			live.remove();
			if ((err as Error).name === "AbortError") return;
			if (!navigator.onLine) return waitForConnection();
			// The answer stays saved; "Try again" asks the tutor about it once more.
			const retry = el("button", { class: "chip small", onclick: () => turn() }, "Try again");
			const note = el("div", { class: "msg error" }, explain(err), " ", retry);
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
	const prompt = `${TUTOR_PROMPT}\n\n${sourcesSection(c.sources ?? [])}`;
	if (c.contents.length <= HISTORY_LIMIT || !c.map) return prompt;
	return `${prompt}\n\n## Where this course stands\n\nThe earlier part of this course is not shown. The course is about: ${c.topic}. The latest skill map was:\n\n\`\`\`skillmap\n${JSON.stringify(c.map)}\n\`\`\``;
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

/** Send a course's outline to the shared catalog, once Gemini has said its topic can be listed: on the first turn
 * with a skill map, and again when the skills or the read sources change. A private course, and one made before the
 * catalog, is never sent. */
const sharing = new Set<string>();

async function share(c: Course, key: string): Promise<void> {
	const outline = catalog.outlineOf(c);
	if (!outline || !navigator.onLine || sharing.has(c.id) || (c.share !== "pending" && c.share !== "shared")) return;
	const as = JSON.stringify(outline);
	if (c.share === "shared" && c.sharedAs === as) return;
	// One at a time per course: a turn that ends while the topic is being checked leaves it to this one.
	sharing.add(c.id);
	try {
		if (c.share === "pending") {
			const { ok, usage } = await checkTopic(key, outline.topic, outline.skills);
			c.spent = (c.spent ?? 0) + costOf(usage);
			if (!ok) {
				c.share = "declined";
				save(c);
				return;
			}
		}
		const result = await catalog.publish(outline);
		c.share = result === "ok" ? "shared" : "declined";
		c.sharedAs = as;
		save(c);
	} catch {
		// Not shared this time; the next turn tries again.
	} finally {
		sharing.delete(c.id);
	}
}

/** The shared catalog on the home page: what others are learning, searchable; a pick starts that course. */
async function drawShared(section: HTMLElement, q: string, pick: (entry: catalog.Entry) => void): Promise<void> {
	let entries: catalog.Entry[];
	try {
		entries = await catalog.list(q);
	} catch {
		section.replaceChildren();
		return;
	}
	if (!entries.length && !q) {
		section.replaceChildren();
		return;
	}
	let search = section.querySelector<HTMLInputElement>("input.search");
	if (!search) {
		search = el("input", { class: "search", type: "search", placeholder: "Search", ariaLabel: "Search what others are learning" });
		let timer = 0;
		const field = search;
		field.addEventListener("input", () => {
			clearTimeout(timer);
			timer = setTimeout(() => void drawShared(section, field.value, pick), 250);
		});
	}
	section.replaceChildren(
		el("div", { class: "shared-head" }, el("h2", {}, "What others are learning"), search),
		...(entries.length
			? entries.map((e) =>
					el(
						"button",
						{ class: "course-card shared-card", onclick: () => pick(e) },
						el("span", { class: "course-name" }, e.topic),
						el(
							"span",
							{ class: "course-sub" },
							`${e.skills.length} skills · ${e.sources.length} sources · ${e.learners} ${e.learners === 1 ? "learner" : "learners"}`,
						),
					),
				)
			: [el("p", { class: "muted" }, "Nothing matches.")]),
	);
}

const ADMIN_KEY = "learn-anything.admin";

/** The owner's view of the catalog, at /admin: with the admin token, each entry can be removed for good. */
async function showAdmin(): Promise<void> {
	document.title = "Catalog · Learn Anything";
	const token = localStorage.getItem(ADMIN_KEY);
	const main = el("main", { class: "home" }, el("h1", {}, "Catalog"));
	app.replaceChildren(header(), main);
	if (!token || !(await catalog.isOwner(token).catch(() => false))) {
		const field = el("input", { class: "topic", type: "password", ariaLabel: "Admin token", placeholder: "Admin token", autocomplete: "off" });
		const enter = async () => {
			if (await catalog.isOwner(field.value.trim()).catch(() => false)) {
				localStorage.setItem(ADMIN_KEY, field.value.trim());
				void showAdmin();
			} else {
				field.setCustomValidity("That admin token is not right.");
				field.reportValidity();
			}
		};
		field.addEventListener("input", () => field.setCustomValidity(""));
		field.addEventListener("keydown", (e) => e.key === "Enter" && void enter());
		main.append(el("div", { class: "ask" }, field, el("button", { class: "go", onclick: () => void enter() }, "Open")));
		return;
	}
	const entries = await catalog.list().catch(() => []);
	main.append(
		el("p", { class: "muted" }, `${entries.length} listed. A removed topic is not listed again.`),
		...entries.map((e) =>
			el(
				"div",
				{ class: "course-card admin-row" },
				el("span", { class: "course-name" }, e.topic),
				el("span", { class: "course-sub" }, `${e.learners} · ${e.skills.join(", ")}`),
				el(
					"button",
					{
						class: "chip small",
						onclick: async () => {
							await catalog.remove(e.key, token);
							void showAdmin();
						},
					},
					"Remove",
				),
			),
		),
		el(
			"button",
			{
				class: "chip small",
				onclick: () => {
					localStorage.removeItem(ADMIN_KEY);
					void showAdmin();
				},
			},
			"Forget the token on this device",
		),
	);
}

/** The course's sources under its skill map: each with whether the tutor could read it, a way to remove it, and a
 * field to add one. `changed` saves the course and draws the list again. */
function renderSources(panel: HTMLElement, c: Course, changed: () => void): void {
	const list = c.sources ?? [];
	const field = el("input", { class: "source-url", type: "url", placeholder: "Add a link", ariaLabel: "Add a source link" });
	const add = () => {
		const url = cleanUrl(field.value);
		if (!url) {
			field.setCustomValidity("Paste a link that starts with https://");
			field.reportValidity();
			return;
		}
		c.sources = addSources(list, [url], "learner");
		changed();
	};
	field.addEventListener("input", () => field.setCustomValidity(""));
	field.addEventListener("keydown", (e) => {
		if (e.key === "Enter") {
			e.preventDefault();
			add();
		}
	});
	const state = { unread: "Not read yet", read: "Read", failed: "Could not be read" };
	panel.replaceChildren(
		el("h2", {}, "Sources"),
		list.length
			? el(
					"ul",
					{ class: "source-list" },
					...list.map((s) =>
						el(
							"li",
							{ class: s.status },
							el("a", { href: s.url, target: "_blank", rel: "noopener", title: state[s.status] }, shortName(s.url)),
							el(
								"button",
								{
									class: "icon small",
									title: "Remove",
									ariaLabel: `Remove ${shortName(s.url)}`,
									onclick: () => {
										c.sources = list.filter((x) => x.url !== s.url);
										changed();
									},
								},
								"×",
							),
						),
					),
				)
			: el("p", { class: "muted" }, "The tutor suggests some in its first reply."),
		list.length < MAX_SOURCES
			? el("div", { class: "source-add" }, field, el("button", { class: "chip small", onclick: add }, "Add"))
			: el("p", { class: "muted" }, `${MAX_SOURCES} is the most it can read.`),
	);
}

function refreshHeader(saveProfile = true): void {
	const old = document.querySelector("header.bar");
	old?.replaceWith(header());
	if (saveProfile) void sync.saveProfile(profile);
}

function save(c: Course): void {
	courses = [sync.summaryOf(c), ...courses.filter((x) => x.id !== c.id)];
	sync.saveCourse(c).catch(() => toast("Could not save on this device. Is storage full?"));
}

async function removeCourse(c: Course): Promise<void> {
	if (!(await confirmDialog(`Delete “${c.topic}” and its progress?`, "Delete"))) return;
	await sync.deleteCourse(c.id).catch(() => {});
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

function progressCodeBlock(d: () => HTMLDialogElement): HTMLElement {
	const shown = el("code", { class: "code" }, "••••••••-••••-••••-••••-••••••••••••");
	const reveal = el("button", { class: "chip small" }, "Show");
	const copy = el("button", { class: "chip small" }, "Copy");
	void sync.progressCode().then((code) => {
		if (!code) {
			shown.textContent = navigator.onLine ? "Not assigned yet" : "Assigned when you're online";
			reveal.disabled = copy.disabled = true;
			return;
		}
		reveal.onclick = () => {
			shown.textContent = code;
			reveal.remove();
		};
		copy.onclick = async () => {
			await navigator.clipboard.writeText(code);
			copy.textContent = "Copied";
		};
	});
	const input = el("input", { class: "topic small", placeholder: "Paste a progress code", autocomplete: "off", spellcheck: false });
	const use = el("button", { class: "chip small" }, "Restore");
	use.onclick = async () => {
		const code = input.value.trim();
		if (!code) return;
		use.disabled = true;
		try {
			await sync.restore(code);
			({ profile, courses } = await sync.loadLocal());
			openCourse = null;
			d().close();
			toast("Progress restored.");
			nav("/")();
		} catch (e) {
			toast(navigator.onLine ? (e as Error).message : "Restoring needs a connection.");
			use.disabled = false;
		}
	};
	return el(
		"div",
		{ class: "codebox" },
		el("div", { class: "row-inline" }, shown, reveal, copy),
		el("div", { class: "row-inline" }, input, use),
	);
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
		el(
			"p",
			{ class: "muted" },
			"Saved on this device and synced to this site under an anonymous ID. Keep your progress code somewhere safe: it brings everything back after clearing browser data, or onto another device.",
		),
		progressCodeBlock(() => d),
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
						try {
							await sync.forgetAll();
						} catch {
							toast("Deleting needs a connection. Try again when you're online.");
							return;
						}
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

// The service worker keeps the page usable offline. Its URL passes through the one
// Trusted Types policy the CSP allows, which accepts nothing but /sw.js.
type ScriptURLPolicy = { createScriptURL(url: string): string };
const tt = (globalThis as { trustedTypes?: { createPolicy(name: string, rules: { createScriptURL(u: string): string }): ScriptURLPolicy } }).trustedTypes;
if ("serviceWorker" in navigator && isSecureContext && !import.meta.env.DEV) {
	const policy = tt?.createPolicy("sw-url", {
		createScriptURL: (u) => {
			if (u !== "/sw.js") throw new TypeError("Only /sw.js may run as a service worker");
			return u;
		},
	});
	navigator.serviceWorker.register(policy ? policy.createScriptURL("/sw.js") : "/sw.js").catch(() => {});
}

route();
