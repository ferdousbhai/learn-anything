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

class SyncError extends Error {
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

const summaryOf = (c: Course): CourseSummary => ({
	id: c.id,
	topic: c.topic,
	progress: c.progress,
	updatedAt: c.updatedAt,
});

const byRecent = (a: CourseSummary, b: CourseSummary) => b.updatedAt - a.updatedAt;

const upsertSummary = (list: CourseSummary[] | undefined, item: CourseSummary): CourseSummary[] =>
	[item, ...(list ?? []).filter((x) => x.id !== item.id)].sort(byRecent);

/** What is on this device right now, without touching the network. */
export async function loadLocal(): Promise<{ profile: Profile; courses: CourseSummary[] }> {
	const meta = await local.meta();
	let courses: CourseSummary[];
	if (meta.summaries) {
		courses = [...meta.summaries].sort(byRecent);
	} else {
		courses = (await local.courses()).map(summaryOf).sort(byRecent);
		if (courses.length) void local.updateMeta((m) => (m.summaries ??= courses));
	}
	return { profile: settle(meta.profile ?? freshProfile()), courses };
}

export async function loadCourse(id: string): Promise<Course | null> {
	const mine = await local.course(id);
	if (mine) return mine;
	try {
		const theirs = await call<Course>(`/api/courses/${id}`);
		await local.putCourse(theirs);
		void local.updateMeta((m) => {
			if (m.summaries) m.summaries = upsertSummary(m.summaries, summaryOf(theirs));
		});
		return theirs;
	} catch {
		return null;
	}
}

export async function saveCourse(c: Course): Promise<void> {
	await local.putCourse(c);
	const summary = summaryOf(c);
	await local.updateMeta((m) => {
		m.dirty = [...new Set([...(m.dirty ?? []), c.id])];
		m.summaries = upsertSummary(m.summaries, summary);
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
		if (m.summaries) m.summaries = m.summaries.filter((x) => x.id !== id);
	});
	void flush();
}

export async function progressCode(): Promise<string | undefined> {
	return (await local.meta()).learner;
}

let flushing: Promise<void> | null = null;
let flushAgain = false;

/** Sends queued changes to the server. Safe to call often. */
export function flush(): Promise<void> {
	if (!navigator.onLine) return Promise.resolve();
	if (flushing) {
		flushAgain = true;
		return flushing;
	}
	flushing = (async () => {
		try {
			do {
				flushAgain = false;
				const meta = await local.meta();
				if (!meta.learner) continue; // not attached yet; refresh() attaches first
				for (const id of meta.pendingDeletes ?? []) {
					await call(`/api/courses/${id}`, { method: "DELETE" });
					await local.updateMeta((m) => {
						m.pendingDeletes = (m.pendingDeletes ?? []).filter((x) => x !== id);
					});
				}
				for (const id of meta.dirty ?? []) {
					const c = await local.course(id);
					let deletedRemotely = false;
					try {
						if (c) await call(`/api/courses/${id}`, { method: "PUT", body: JSON.stringify(c) });
					} catch (e) {
						if (!(e instanceof SyncError && e.status === 410)) throw e;
						deletedRemotely = true;
						await local.deleteCourse(id); // deleted on another device
					}
					await local.updateMeta((m) => {
						// Only clear the flag if nothing newer was saved meanwhile.
						const latest = m.summaries?.find((x) => x.id === id)?.updatedAt;
						if (!c || deletedRemotely || latest === undefined || latest === c.updatedAt) {
							m.dirty = (m.dirty ?? []).filter((x) => x !== id);
						}
						if (deletedRemotely && m.summaries) m.summaries = m.summaries.filter((x) => x.id !== id);
					});
				}
				if (meta.profileDirty && meta.profile) {
					await call("/api/profile", { method: "PUT", body: JSON.stringify(meta.profile) });
					await local.updateMeta((m) => {
						if (m.profile?.updatedAt === meta.profile?.updatedAt) m.profileDirty = false;
					});
				}
			} while (flushAgain);
		} catch {
			// Offline or the server refused; the queue stays and is retried later.
		} finally {
			flushAgain = false;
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
	const wiped = meta.learner === state.learner && (meta.epoch ?? 0) < state.epoch;
	if (wiped) {
		await local.clearCourses();
		changed = true;
	}
	await local.updateMeta((m) => {
		if (wiped) {
			m.profile = undefined;
			m.profileDirty = false;
			m.dirty = [];
			m.pendingDeletes = [];
			m.summaries = [];
		}
		m.learner = state.learner;
		m.epoch = state.epoch;
	});

	const localKeys = new Set(await local.courseKeys());
	const toDelete = state.deleted.filter((id) => localKeys.has(id));
	if (toDelete.length) {
		await Promise.all(toDelete.map((id) => local.deleteCourse(id)));
		for (const id of toDelete) localKeys.delete(id);
		changed = true;
	}

	const gone = new Set(state.deleted);
	const after = await local.meta();
	const dirty = new Set(after.dirty ?? []);
	const server = new Map(state.courses.map((c) => [c.id, c]));

	// Check local timestamps using cached summaries when available to avoid reading full courses.
	const localTimes = after.summaries ? new Map(after.summaries.map((c) => [c.id, c.updatedAt])) : null;
	const needFetch: string[] = [];
	for (const summary of state.courses) {
		if (dirty.has(summary.id)) continue;
		const localUpdated = localTimes ? localTimes.get(summary.id) : (await local.course(summary.id))?.updatedAt;
		if (localUpdated !== undefined && localUpdated >= summary.updatedAt) continue;
		needFetch.push(summary.id);
	}

	const downloaded: CourseSummary[] = [];
	if (needFetch.length) {
		await Promise.all(
			needFetch.map(async (id) => {
				try {
					const course = await call<Course>(`/api/courses/${id}`);
					await local.putCourse(course);
					localKeys.add(course.id);
					downloaded.push(summaryOf(course));
					changed = true;
				} catch {
					// Fetched next time.
				}
			}),
		);
	}

	const unsent = [...localKeys].filter((id) => !server.has(id) && !gone.has(id));
	const baseSummaries = after.summaries ?? (await local.courses()).map(summaryOf);

	await local.updateMeta((m) => {
		m.dirty = [...new Set([...(m.dirty ?? []).filter((id) => !gone.has(id)), ...unsent])];
		let nextSummaries = (m.summaries ?? baseSummaries).filter((c) => !gone.has(c.id));
		for (const item of downloaded) nextSummaries = upsertSummary(nextSummaries, item);
		m.summaries = nextSummaries.sort(byRecent);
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
		m.summaries = [];
		m.epoch = epoch;
	});
}
