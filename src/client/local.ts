// The browser's own copy of everything (IndexedDB), so progress loads instantly,
// works offline, and outlives cleared cookies.
import type { Course, Profile } from "./store.ts";

export type Meta = {
	learner?: string;
	epoch?: number;
	profile?: Profile;
	profileDirty?: boolean;
	dirty?: string[];
	pendingDeletes?: string[];
};

let db: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
	db ??= new Promise((resolve, reject) => {
		const req = indexedDB.open("learn-anything", 1);
		req.onupgradeneeded = () => {
			req.result.createObjectStore("courses", { keyPath: "id" });
			req.result.createObjectStore("meta");
		};
		req.onsuccess = () => resolve(req.result);
		req.onerror = () => reject(req.error);
	});
	return db;
}

async function run<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
	const tx = (await open()).transaction(store, mode);
	const req = fn(tx.objectStore(store));
	return new Promise((resolve, reject) => {
		tx.oncomplete = () => resolve(req.result);
		tx.onerror = () => reject(tx.error);
		tx.onabort = () => reject(tx.error);
	});
}

export const local = {
	course: (id: string) => run<Course | undefined>("courses", "readonly", (s) => s.get(id)),
	courses: () => run<Course[]>("courses", "readonly", (s) => s.getAll()),
	putCourse: (c: Course) => run("courses", "readwrite", (s) => s.put(c)),
	deleteCourse: (id: string) => run("courses", "readwrite", (s) => s.delete(id)),
	clearCourses: () => run("courses", "readwrite", (s) => s.clear()),
	async meta(): Promise<Meta> {
		return (await run<Meta | undefined>("meta", "readonly", (s) => s.get("meta"))) ?? {};
	},
	/** Read-modify-write of the meta record. */
	async updateMeta(fn: (m: Meta) => void): Promise<Meta> {
		const m = await local.meta();
		fn(m);
		await run("meta", "readwrite", (s) => s.put(m, "meta"));
		return m;
	},
};
