import { DurableObject } from "cloudflare:workers";

// The shared catalog: one SQLite-backed Durable Object holding the outline of every course a learner let be shared:
// its topic, the names of its skills, and the sources the tutor could read. Never a learner's answers or the tutor's
// replies. The same topic is one entry, with a count of the learners who took it. The owner removes an entry for
// good; removed topics are not listed again.

// The page's own bounds: a skill map holds at most 20 skills of 60 characters (skillmap.ts), a topic 200 characters,
// and URL context reads at most 20 sources (sources.ts).
const MAX_SKILLS = 20;
const MAX_SOURCES = 20;

type Outline = { topic: string; skills: string[]; sources: string[] };
type Entry = Outline & { key: string; learners: number; updatedAt: number };

/** The topic as entries are matched: case, spacing and trailing punctuation do not make a second entry. */
function normalTopic(topic: string): string {
	return topic.toLowerCase().replace(/\s+/g, " ").trim().replace(/[.!?]+$/, "");
}

const encoder = new TextEncoder();

/** An entry's key: a short hash of its normal topic, safe in a URL. */
export async function keyOf(topic: string): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", encoder.encode(normalTopic(topic)));
	return [...new Uint8Array(digest).slice(0, 8)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** A page's outline as it may be stored, or null: bounded, with http(s) sources only. */
export function cleanOutline(raw: unknown): Outline | null {
	const o = raw as Partial<Record<keyof Outline, unknown>> | null;
	if (!o || typeof o.topic !== "string") return null;
	const topic = o.topic.replace(/\s+/g, " ").trim().slice(0, 200);
	if (!topic) return null;
	const skills = (Array.isArray(o.skills) ? o.skills : [])
		.filter((s): s is string => typeof s === "string" && s.trim() !== "")
		.map((s) => s.trim().slice(0, 60))
		.slice(0, MAX_SKILLS);
	const sources = (Array.isArray(o.sources) ? o.sources : [])
		.filter((s): s is string => typeof s === "string" && /^https?:\/\//.test(s))
		.slice(0, MAX_SOURCES);
	return skills.length ? { topic, skills, sources } : null;
}

type EntryRow = { key: string; topic: string; skills: string; sources: string; learners: number; updated_at: number };

const toEntry = (r: EntryRow): Entry => ({
	key: r.key,
	topic: r.topic,
	skills: JSON.parse(r.skills),
	sources: JSON.parse(r.sources),
	learners: r.learners,
	updatedAt: r.updated_at,
});

export class Catalog extends DurableObject<Env> {
	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		ctx.blockConcurrencyWhile(async () => {
			this.ctx.storage.sql.exec(`
				CREATE TABLE IF NOT EXISTS entries (
					key TEXT PRIMARY KEY,
					topic TEXT NOT NULL,
					skills TEXT NOT NULL,
					sources TEXT NOT NULL,
					learners INTEGER NOT NULL DEFAULT 0,
					updated_at INTEGER NOT NULL
				);
				CREATE INDEX IF NOT EXISTS entries_rank ON entries(learners DESC, updated_at DESC);
				CREATE TABLE IF NOT EXISTS takers (
					key TEXT NOT NULL,
					learner TEXT NOT NULL,
					PRIMARY KEY (key, learner)
				);
				CREATE TABLE IF NOT EXISTS removed (
					key TEXT PRIMARY KEY,
					at INTEGER NOT NULL
				);
			`);
		});
	}

	/** Add a learner's outline: a new topic becomes an entry; a known one takes the latest skills, gains the new
	 * sources, and counts the learner once. A removed topic stays removed. */
	publish(key: string, learner: string, outline: Outline): "ok" | "removed" {
		const sql = this.ctx.storage.sql;
		if (sql.exec("SELECT 1 FROM removed WHERE key = ?", key).toArray().length) return "removed";
		const row = sql.exec<{ sources: string }>("SELECT sources FROM entries WHERE key = ?", key).toArray()[0];
		const had: string[] = row ? JSON.parse(row.sources) : [];
		const seen = new Set(had);
		const sources = [...had, ...outline.sources.filter((s) => !seen.has(s))].slice(0, MAX_SOURCES);
		if (row) {
			sql.exec(
				"UPDATE entries SET skills = ?, sources = ?, updated_at = ? WHERE key = ?",
				JSON.stringify(outline.skills),
				JSON.stringify(sources),
				Date.now(),
				key,
			);
		} else {
			sql.exec(
				"INSERT INTO entries (key, topic, skills, sources, learners, updated_at) VALUES (?, ?, ?, ?, 0, ?)",
				key,
				outline.topic,
				JSON.stringify(outline.skills),
				JSON.stringify(sources),
				Date.now(),
			);
		}
		const fresh = sql.exec("INSERT OR IGNORE INTO takers (key, learner) VALUES (?, ?)", key, learner).rowsWritten;
		if (fresh) sql.exec("UPDATE entries SET learners = learners + 1 WHERE key = ?", key);
		return "ok";
	}

	/** The entries whose topic holds every word of `q`, most taken first. */
	list(q: string): Entry[] {
		const words = normalTopic(q).split(" ").filter(Boolean);
		const where = words.length ? `WHERE ${words.map(() => "lower(topic) LIKE ? ESCAPE '\\'").join(" AND ")}` : "";
		const args = words.map((w) => `%${w.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
		return this.ctx.storage.sql
			.exec<EntryRow>(
				`SELECT key, topic, skills, sources, learners, updated_at FROM entries ${where} ORDER BY learners DESC, updated_at DESC`,
				...args,
			)
			.toArray()
			.map(toEntry);
	}

	get(key: string): Entry | null {
		const r = this.ctx.storage.sql
			.exec<EntryRow>("SELECT key, topic, skills, sources, learners, updated_at FROM entries WHERE key = ?", key)
			.toArray()[0];
		return r ? toEntry(r) : null;
	}

	/** The owner's removal: the entry goes, and its topic is not listed again. */
	remove(key: string): void {
		const sql = this.ctx.storage.sql;
		sql.exec("DELETE FROM entries WHERE key = ?", key);
		sql.exec("DELETE FROM takers WHERE key = ?", key);
		sql.exec("INSERT OR REPLACE INTO removed (key, at) VALUES (?, ?)", key, Date.now());
	}
}
