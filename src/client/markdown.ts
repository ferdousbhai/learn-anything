// A small Markdown renderer that builds DOM nodes and never parses HTML,
// so model output cannot inject markup or script.

const INLINE = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(\*[^*\n]+\*|_[^_\n]+_)|(\[[^\]\n]+\]\(https?:\/\/[^)\s]+\))/;
const FENCE_RE = /^\s*(```|~~~)\s*([\w+-]*)\s*$/;
const HEADING_RE = /^(#{1,4})\s+(.*)$/;
const LIST_RE = /^\s*([-*+]|\d+[.)])\s+/;
const ORDERED_RE = /^\s*(\d+)[.)]\s+/;
const CONT_RE = /^\s{2,}\S/;
const QUOTE_RE = /^\s*>\s?/;
const HR_RE = /^\s*(---|\*\*\*)\s*$/;
const PARA_STOP_RE = /^\s*(```|~~~|#{1,4}\s|[-*+]\s|\d+[.)]\s|>)/;

function inline(text: string, into: HTMLElement): void {
	let rest = text;
	while (rest) {
		const m = INLINE.exec(rest);
		if (!m) {
			into.append(rest);
			return;
		}
		if (m.index > 0) into.append(rest.slice(0, m.index));
		const token = m[0];
		if (m[1]) {
			const code = document.createElement("code");
			code.textContent = token.slice(1, -1);
			into.append(code);
		} else if (m[2]) {
			const b = document.createElement("strong");
			inline(token.slice(2, -2), b);
			into.append(b);
		} else if (m[3]) {
			const i = document.createElement("em");
			inline(token.slice(1, -1), i);
			into.append(i);
		} else {
			const split = token.indexOf("](");
			const a = document.createElement("a");
			a.href = token.slice(split + 2, -1);
			a.target = "_blank";
			a.rel = "noopener noreferrer";
			a.textContent = token.slice(1, split);
			into.append(a);
		}
		rest = rest.slice(m.index + token.length);
	}
}

export function renderMarkdown(source: string): DocumentFragment {
	const out = document.createDocumentFragment();
	const lines = source.replace(/\r\n/g, "\n").split("\n");
	let i = 0;
	while (i < lines.length) {
		const line = lines[i];
		const fence = line.match(FENCE_RE);
		if (fence) {
			const body: string[] = [];
			i++;
			while (i < lines.length && !lines[i].trim().startsWith(fence[1])) body.push(lines[i++]);
			i++;
			const pre = document.createElement("pre");
			const code = document.createElement("code");
			code.textContent = body.join("\n");
			pre.append(code);
			out.append(pre);
			continue;
		}
		const heading = line.match(HEADING_RE);
		if (heading) {
			const h = document.createElement(`h${Math.min(heading[1].length + 2, 6)}`);
			inline(heading[2], h);
			out.append(h);
			i++;
			continue;
		}
		if (LIST_RE.test(line)) {
			const ordered = line.match(ORDERED_RE);
			const list = document.createElement(ordered ? "ol" : "ul");
			if (ordered && ordered[1] !== "1") (list as HTMLOListElement).start = Number(ordered[1]);
			while (i < lines.length && LIST_RE.test(lines[i])) {
				const li = document.createElement("li");
				let text = lines[i].replace(LIST_RE, "");
				i++;
				while (i < lines.length && CONT_RE.test(lines[i]) && !LIST_RE.test(lines[i])) text += " " + lines[i++].trim();
				inline(text, li);
				list.append(li);
			}
			out.append(list);
			continue;
		}
		if (QUOTE_RE.test(line)) {
			const q = document.createElement("blockquote");
			const body: string[] = [];
			while (i < lines.length && QUOTE_RE.test(lines[i])) body.push(lines[i++].replace(QUOTE_RE, ""));
			inline(body.join(" "), q);
			out.append(q);
			continue;
		}
		if (HR_RE.test(line)) {
			out.append(document.createElement("hr"));
			i++;
			continue;
		}
		if (!line.trim()) {
			i++;
			continue;
		}
		const para: string[] = [];
		while (i < lines.length && lines[i].trim() && !PARA_STOP_RE.test(lines[i])) para.push(lines[i++]);
		const p = document.createElement("p");
		para.forEach((text, n) => {
			if (n) p.append(document.createElement("br"));
			inline(text, p);
		});
		out.append(p);
	}
	return out;
}
