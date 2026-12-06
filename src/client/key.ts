// The Gemini key lives only in this browser: localStorage when remembered,
// sessionStorage (gone when the tab closes) otherwise.
const KEY = "learn-anything.gemini-key";
export const keyStore = {
	get: () => localStorage.getItem(KEY) ?? sessionStorage.getItem(KEY),
	set(key: string, remember: boolean) {
		this.clear();
		(remember ? localStorage : sessionStorage).setItem(KEY, key);
	},
	clear() {
		localStorage.removeItem(KEY);
		sessionStorage.removeItem(KEY);
	},
};
