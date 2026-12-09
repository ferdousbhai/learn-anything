// Local-first sync. Every change lands in the browser's own database first, then goes
// to the learner's Durable Object when there is a connection. The browser also keeps
// its learner id, so it can reattach to its progress after cookies are cleared.
import { local } from "./local.ts";
import { freshProfile, settle, type Course, type CourseSummary, type Profile } from "./store.ts";

type ServerState = {
	learner: string;
	profile: Profile | null;
	courses: CourseSummary[];
	deleted: string[];
	epoch: number;
};

export class SyncError extends Error {
	constructor(
		message: string,
		readonly status: number,
	) {
		super(message);
	}
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
	const res = await fetch(path, {
		...init,
		credentials: "same-origin",
		headers: init?.body ? { "content-type": "application/json" } : undefined,
	});
	if (!res.ok) throw new SyncError((await res.json().catch(() => null))?.error ?? `HTTP ${res.status}`, res.status);
	return res.json() as Promise<T>;
}

export const summaryOf = (c: Course): CourseSummary => ({
	id: c.id,
	topic: c.topic,
	progress: c.progress,
	updatedAt: c.updatedAt,
});

const byRecent = (a: CourseSummary, b: CourseSummary) => b.updatedAt - a.updatedAt;

/** What is on this device right now, without touching the network. */
export async function loadLocal(): Promise<{ profile: Profile; courses: CourseSummary[] }> {
	const [meta, all] = await Promise.all([local.meta(), local.courses()]);
	return { profile: settle(meta.profile ?? freshProfile()), courses: all.map(summaryOf).sort(byRecent) };
}

export async function loadCourse(id: string): Promise<Course | null> {
	const mine = await local.course(id);
	if (mine) return mine;
	try {
		const theirs = await call<Course>(`/api/courses/${id}`);
		await local.putCourse(theirs);
		return theirs;
	} catch {
		return null;
	}
}

export async function saveCourse(c: Course): Promise<void> {
	await local.putCourse(c);
	await local.updateMeta((m) => {
		m.dirty = [...new Set([...(m.dirty ?? []), c.id])];
	});
	void flush();
}

export async function saveProfile(p: Profile): Promise<void> {
	p.updatedAt = Date.now();
	await local.updateMeta((m) => {
		m.profile = p;
		m.profileDirty = true;
	});
	void flush();
}

export async function deleteCourse(id: string): Promise<void> {
	await local.deleteCourse(id);
	await local.updateMeta((m) => {
		m.dirty = (m.dirty ?? []).filter((x) => x !== id);
		m.pendingDeletes = [...new Set([...(m.pendingDeletes ?? []), id])];
	});
	void flush();
}

export async function progressCode(): Promise<string | undefined> {
	return (await local.meta()).learner;
}

let flushing: Promise<void> | null = null;

/** Sends queued changes to the server. Safe to call often. */
export function flush(): Promise<void> {
	if (!navigator.onLine) return Promise.resolve();
	flushing ??= (async () => {
		try {
			const meta = await local.meta();
			if (!meta.learner) return; // not attached yet; refresh() attaches first
			for (const id of meta.pendingDeletes ?? []) {
				await call(`/api/courses/${id}`, { method: "DELETE" });
				await local.updateMeta((m) => {
					m.pendingDeletes = (m.pendingDeletes ?? []).filter((x) => x !== id);
				});
			}
			for (const id of meta.dirty ?? []) {
				const c = await local.course(id);
				try {
					if (c) await call(`/api/courses/${id}`, { method: "PUT", body: JSON.stringify(c) });
				} catch (e) {
					if (!(e instanceof SyncError && e.status === 410)) throw e;
					await local.deleteCourse(id); // deleted on another device
				}
				await local.updateMeta((m) => {
					// Only clear the flag if nothing newer was saved meanwhile.
					if (c && m.dirty?.includes(id)) m.dirty = m.dirty.filter((x) => x !== id);
				});
			}
			if (meta.profileDirty && meta.profile) {
				await call("/api/profile", { method: "PUT", body: JSON.stringify(meta.profile) });
				await local.updateMeta((m) => {
					if (m.profile?.updatedAt === meta.profile?.updatedAt) m.profileDirty = false;
				});
			}
		} catch {
			// Offline or the server refused; the queue stays and is retried later.
		} finally {
			flushing = null;
		}
	})();
	return flushing;
}

async function attach(state: ServerState): Promise<ServerState> {
	const meta = await local.meta();
	if (meta.learner && state.learner !== meta.learner) {
		// The cookie is gone (or new), but this browser remembers whose progress it holds.
		return call<ServerState>("/api/restore", { method: "POST", body: JSON.stringify({ code: meta.learner }) });
	}
	return state;
}

/**
 * Merges the server's copy with this device's. Returns true when anything visible changed.
 * Newest edit wins per course and for the profile; a delete anywhere wins over an edit.
 */
export async function refresh(): Promise<boolean> {
	if (!navigator.onLine) return false;
	let state: ServerState;
	try {
		state = await attach(await call<ServerState>("/api/state"));
	} catch {
		return false;
	}
	return merge(state);
}

async function merge(state: ServerState): Promise<boolean> {
	let changed = false;
	const meta = await local.meta();

	// "Delete all my progress" on another device.
	if (meta.learner === state.learner && (meta.epoch ?? 0) < state.epoch) {
		await local.clearCourses();
		await local.updateMeta((m) => {
			m.profile = undefined;
			m.profileDirty = false;
			m.dirty = [];
			m.pendingDeletes = [];
		});
		changed = true;
	}
	await local.updateMeta((m) => {
		m.learner = state.learner;
		m.epoch = state.epoch;
	});

	for (const id of state.deleted) {
		if (await local.course(id)) {
			await local.deleteCourse(id);
			changed = true;
		}
	}
	const gone = new Set(state.deleted);
	const after = await local.meta();
	const dirty = new Set(after.dirty ?? []);
	const server = new Map(state.courses.map((c) => [c.id, c]));

	for (const summary of state.courses) {
		const mine = await local.course(summary.id);
		if (mine && (dirty.has(summary.id) || mine.updatedAt >= summary.updatedAt)) continue;
		try {
			await local.putCourse(await call<Course>(`/api/courses/${summary.id}`));
			changed = true;
		} catch {
			// Fetched next time.
		}
	}
	const unsent = (await local.courses()).filter((c) => !server.has(c.id) && !gone.has(c.id)).map((c) => c.id);

	await local.updateMeta((m) => {
		m.dirty = [...new Set([...(m.dirty ?? []).filter((id) => !gone.has(id)), ...unsent])];
		const theirs = state.profile;
		const mine = m.profile;
		if (theirs && (!mine || (theirs.updatedAt ?? 0) > (mine.updatedAt ?? 0)) && !m.profileDirty) {
			m.profile = theirs;
			changed = true;
		} else if (mine && (!theirs || (mine.updatedAt ?? 0) > (theirs.updatedAt ?? 0))) {
			m.profileDirty = true;
		}
	});
	await flush();
	return changed;
}

/** Attaches this browser to the progress behind a code, and merges what is here into it. */
export async function restore(code: string): Promise<void> {
	const state = await call<ServerState>("/api/restore", { method: "POST", body: JSON.stringify({ code }) });
	await local.updateMeta((m) => {
		if (m.learner !== state.learner) {
			// New owner for this device's copy: keep it, and let merge upload it.
			m.epoch = state.epoch;
			m.profileDirty = true;
		}
		m.learner = state.learner;
	});
	await merge(state);
}

/** Deletes everything, here and on the server. Needs a connection. */
export async function forgetAll(): Promise<void> {
	const { epoch } = await call<{ epoch: number }>("/api/forget", { method: "POST", body: "{}" });
	await local.clearCourses();
	await local.updateMeta((m) => {
		m.profile = undefined;
		m.profileDirty = false;
		m.dirty = [];
		m.pendingDeletes = [];
		m.epoch = epoch;
	});
}

addEventListener("online", () => void refresh());
