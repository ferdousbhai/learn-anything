import "./style.css";
import { list as listCatalog, type Entry } from "./catalog.ts";
import { el, fillBar, finePointer, toast, type AppCtx } from "./dom.ts";
import { keyStore } from "./key.ts";
import { freshProfile, settle, type Course, type CourseSummary, type Profile } from "./store.ts";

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

function sampleSuggestions(count: number): string[] {
	const pool = [...SUGGESTIONS];
	for (let i = 0; i < count; i++) {
		const j = i + Math.floor(Math.random() * (pool.length - i));
		[pool[i], pool[j]] = [pool[j], pool[i]];
	}
	return pool.slice(0, count);
}

const app = document.getElementById("app")!;
let profile: Profile = freshProfile();
let courses: CourseSummary[] = [];
let openCourse: Course | null = null;
let abort: AbortController | null = null;
let homeCourses: HTMLElement | null = null;
let localDone = false;
let routeGen = 0;
let starting = false;

const loadDialogs = () => import("./dialogs.ts");
const loadCourseMod = () => import("./course.ts");
const loadSync = () => import("./sync.ts");

const ctx: AppCtx = {
	app,
	getProfile: () => profile,
	setProfile: (p) => (profile = p),
	getCourses: () => courses,
	setCourses: (c) => (courses = c),
	getOpenCourse: () => openCourse,
	setOpenCourse: (c) => (openCourse = c),
	setAbort: (a) => (abort = a),
	header,
	refreshHeader,
	save,
	nav,
	askForKey: () => loadDialogs().then((m) => m.askForKey()),
	confirmDialog: (text, action) => loadDialogs().then((m) => m.confirmDialog(text, action)),
};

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
			el("button", { class: "icon", title: "Settings", ariaLabel: "Settings", onclick: () => void loadDialogs().then((m) => m.openSettings(ctx)) }, "⚙"),
		),
	);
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

function refreshHeader(saveProfile = true): void {
	document.querySelector("header.bar")?.replaceWith(header());
	if (saveProfile) void loadSync().then((s) => s.saveProfile(profile));
}

function save(c: Course): void {
	const summary: CourseSummary = { id: c.id, topic: c.topic, progress: c.progress, updatedAt: c.updatedAt };
	courses = [summary, ...courses.filter((x) => x.id !== c.id)];
	loadSync()
		.then((s) => s.saveCourse(c))
		.catch(() => toast("Could not save on this device. Is storage full?"));
}

// ---------- Startup & routing ----------

const localReady = loadSync()
	.then((s) => s.loadLocal())
	.then((data) => {
		profile = data.profile;
		courses = data.courses;
	})
	.catch(() => {
		// No IndexedDB (private mode in some browsers): the server copy still works.
	})
	.finally(() => {
		localDone = true;
		refreshHeader(false);
		if (homeCourses && document.contains(homeCourses)) renderMyCourses(homeCourses);
	});

/** Merges the server copy in the background and updates visible header/courses in place if changed. */
async function pullFromServer(): Promise<void> {
	const s = await loadSync();
	const changed = await s.refresh();
	await localReady;
	if (!changed) return;
	({ profile, courses } = await s.loadLocal());
	refreshHeader(false);
	if (homeCourses && document.contains(homeCourses)) renderMyCourses(homeCourses);
}

function nav(path: string) {
	return (e?: Event) => {
		e?.preventDefault();
		if (location.pathname !== path) history.pushState(null, "", path);
		route();
	};
}

addEventListener("popstate", () => route());
addEventListener("online", () => {
	refreshHeader(false);
	void pullFromServer();
});
addEventListener("offline", () => refreshHeader(false));

function route(): void {
	const gen = ++routeGen;
	abort?.abort();
	abort = null;
	homeCourses = null;
	const m = location.pathname.match(/^\/c\/([A-Za-z0-9_-]{8,64})$/);
	if (m) {
		const id = m[1];
		void loadCourseMod().then((mod) => {
			if (gen === routeGen) void mod.showCourse(ctx, id);
		});
	} else if (location.pathname === "/admin") {
		void import("./admin.ts").then((mod) => {
			if (gen === routeGen) void mod.showAdmin(ctx);
		});
	} else {
		showHome();
	}
}

// ---------- Home ----------

function renderMyCourses(section: HTMLElement): void {
	if (!courses.length) {
		section.replaceChildren();
		return;
	}
	const now = Date.now();
	section.replaceChildren(
		el("h2", {}, "Keep going"),
		...courses.map((c) => {
			const stale = c.progress < 1 && now - c.updatedAt > 20 * 3600_000;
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
	);
}

function showHome(): void {
	document.title = "Learn Anything";
	const picks = sampleSuggestions(6);
	const input = el("input", {
		class: "topic",
		placeholder: "Anything: calculus, chess openings, how bridges stand up…",
		ariaLabel: "What do you want to learn?",
		maxLength: 200,
		autocomplete: "off",
	});
	const mastery = el("input", { type: "checkbox", id: "mastery" });
	const keepPrivate = el("input", { type: "checkbox", id: "private" });
	const start = (topic: string, from?: Entry) => {
		topic = topic.trim();
		if (topic) void beginCourse(topic, mastery.checked, keepPrivate.checked, from);
	};
	input.addEventListener("keydown", (e) => {
		if (e.key === "Enter") start(input.value);
	});

	const mine = el("section", { class: "courses" });
	homeCourses = mine;
	if (localDone) renderMyCourses(mine);

	const shared = el("section", { class: "courses shared" });
	app.replaceChildren(
		header(),
		el(
			"main",
			{ class: "home" },
			el("h1", {}, "What do you want to get good at?"),
			el("div", { class: "ask" }, input, el("button", { class: "go", onclick: () => start(input.value) }, "Start")),
			el("label", { class: "mastery", htmlFor: "mastery" }, mastery, "Aim for full mastery (5/5)"),
			el(
				"label",
				{ class: "mastery", htmlFor: "private", title: "Others can take a shared course: its topic, skills and sources, never what you write." },
				keepPrivate,
				"Keep private",
			),
			el("div", { class: "chips" }, ...picks.map((t) => el("button", { class: "chip", onclick: () => start(t) }, t))),
			mine,
			shared,
		),
	);
	if (finePointer()) input.focus();
	void mountShared(shared, (entry) => start(entry.topic, entry));
}

async function beginCourse(topic: string, mastery: boolean, keepPrivate: boolean, from?: Entry): Promise<void> {
	if (starting) return;
	starting = true;
	try {
		// Warm up the course chunk while checking/asking for the Gemini key.
		const modPromise = loadCourseMod();
		if (!keyStore.get() && !(await ctx.askForKey())) return;
		const mod = await modPromise;
		await mod.startCourse(ctx, topic, mastery, keepPrivate, from);
	} finally {
		starting = false;
	}
}

/** The shared catalog on the home page: what others are learning, searchable; a pick starts that course. */
async function mountShared(section: HTMLElement, pick: (entry: Entry) => void): Promise<void> {
	let seq = 0;
	const listBox = el("div");
	let search: HTMLInputElement | null = null;

	const render = (entries: Entry[], q: string) => {
		if (!document.contains(section)) return;
		if (!entries.length && !q) {
			section.replaceChildren();
			search = null;
			return;
		}
		if (!search) {
			search = el("input", { class: "search", type: "search", placeholder: "Search", ariaLabel: "Search what others are learning" });
			let timer = 0;
			const field = search;
			field.addEventListener("input", () => {
				clearTimeout(timer);
				timer = setTimeout(() => void query(field.value), 250);
			});
			section.replaceChildren(el("div", { class: "shared-head" }, el("h2", {}, "What others are learning"), search), listBox);
		}
		listBox.replaceChildren(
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
	};

	const query = async (q: string) => {
		const mySeq = ++seq;
		try {
			const entries = await listCatalog(q);
			if (mySeq !== seq) return;
			render(entries, q);
		} catch {
			if (mySeq === seq && !q) section.replaceChildren();
		}
	};

	// Start the catalog request immediately in parallel with IndexedDB, then wait for
	// local courses before painting shared entries so "Keep going" never shifts them down.
	const initial = listCatalog("").catch(() => null);
	const [entries] = await Promise.all([initial, localReady]);
	if (entries && seq === 0) render(entries, "");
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

// The service worker keeps the page usable offline. Its URL passes through the one
// Trusted Types policy the CSP allows, which accepts nothing but /sw.js.
type ScriptURLPolicy = { createScriptURL(url: string): string };
const tt = (globalThis as { trustedTypes?: { createPolicy(name: string, rules: { createScriptURL(u: string): string }): ScriptURLPolicy } }).trustedTypes;
if ("serviceWorker" in navigator && isSecureContext && !import.meta.env.DEV) {
	const register = () => {
		const policy = tt?.createPolicy("sw-url", {
			createScriptURL: (u) => {
				if (u !== "/sw.js") throw new TypeError("Only /sw.js may run as a service worker");
				return u;
			},
		});
		navigator.serviceWorker.register(policy ? policy.createScriptURL("/sw.js") : "/sw.js").catch(() => {});
	};
	if (document.readyState === "complete") register();
	else addEventListener("load", register, { once: true });
}

route();
void pullFromServer();
