import { DurableObject } from "cloudflare:workers";

// A course is opaque JSON written by the page; the Worker only bounds its size.
export const MAX_COURSE_BYTES = 1_500_000;
export const MAX_COURSES = 200;
export const MAX_PROFILE_BYTES = 50_000;

export type CourseSummary = {
	id: string;
	topic: string;
	progress: number;
	updatedAt: number;
};

export class Learner extends DurableObject {
	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		ctx.blockConcurrencyWhile(async () => this.migrate());
	}

	private migrate(): void {
		this.ctx.storage.sql.exec(`
				CREATE TABLE IF NOT EXISTS courses (
					id TEXT PRIMARY KEY,
					topic TEXT NOT NULL,
					progress REAL NOT NULL DEFAULT 0,
					updated_at INTEGER NOT NULL,
					data TEXT NOT NULL
				);
				CREATE TABLE IF NOT EXISTS profile (
					id INTEGER PRIMARY KEY CHECK (id = 1),
					data TEXT NOT NULL
				);
				CREATE TABLE IF NOT EXISTS deleted (
					id TEXT PRIMARY KEY,
					at INTEGER NOT NULL
				);
				CREATE TABLE IF NOT EXISTS meta (
					k TEXT PRIMARY KEY,
					v INTEGER NOT NULL
				);
			`);
	}

	/** Bumped by "delete all", so other devices know to drop their local copies. */
	private epoch(): number {
		return this.ctx.storage.sql.exec<{ v: number }>("SELECT v FROM meta WHERE k = 'epoch'").toArray()[0]?.v ?? 0;
	}

	state(): { profile: unknown; courses: CourseSummary[]; deleted: string[]; epoch: number } {
		const row = this.ctx.storage.sql.exec<{ data: string }>("SELECT data FROM profile WHERE id = 1").toArray()[0];
		const courses = this.ctx.storage.sql
			.exec<{ id: string; topic: string; progress: number; updated_at: number }>(
				"SELECT id, topic, progress, updated_at FROM courses ORDER BY updated_at DESC",
			)
			.toArray()
			.map((c) => ({ id: c.id, topic: c.topic, progress: c.progress, updatedAt: c.updated_at }));
		const deleted = this.ctx.storage.sql
			.exec<{ id: string }>("SELECT id FROM deleted")
			.toArray()
			.map((d) => d.id);
		return { profile: row ? JSON.parse(row.data) : null, courses, deleted, epoch: this.epoch() };
	}

	course(id: string): string | null {
		const row = this.ctx.storage.sql.exec<{ data: string }>("SELECT data FROM courses WHERE id = ?", id).toArray()[0];
		return row?.data ?? null;
	}

	saveCourse(id: string, topic: string, progress: number, updatedAt: number, data: string): "ok" | "full" | "deleted" {
		// A delete on any device wins over a stale copy uploaded later.
		if (this.ctx.storage.sql.exec("SELECT 1 FROM deleted WHERE id = ?", id).toArray().length) return "deleted";
		const exists = this.ctx.storage.sql.exec("SELECT 1 FROM courses WHERE id = ?", id).toArray().length > 0;
		if (!exists) {
			const count = this.ctx.storage.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM courses").one().n;
			if (count >= MAX_COURSES) return "full";
		}
		this.ctx.storage.sql.exec(
			`INSERT INTO courses (id, topic, progress, updated_at, data) VALUES (?, ?, ?, ?, ?)
			 ON CONFLICT(id) DO UPDATE SET topic = excluded.topic, progress = excluded.progress,
			   updated_at = excluded.updated_at, data = excluded.data`,
			id,
			topic,
			progress,
			updatedAt,
			data,
		);
		return "ok";
	}

	deleteCourse(id: string): void {
		this.ctx.storage.sql.exec("DELETE FROM courses WHERE id = ?", id);
		this.ctx.storage.sql.exec(
			"INSERT INTO deleted (id, at) VALUES (?, ?) ON CONFLICT(id) DO NOTHING",
			id,
			Date.now(),
		);
	}

	saveProfile(data: string): void {
		this.ctx.storage.sql.exec(
			"INSERT INTO profile (id, data) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data",
			data,
		);
	}

	async forgetEverything(): Promise<number> {
		const next = this.epoch() + 1;
		await this.ctx.storage.deleteAll();
		this.migrate();
		this.ctx.storage.sql.exec("INSERT INTO meta (k, v) VALUES ('epoch', ?)", next);
		return next;
	}
}
