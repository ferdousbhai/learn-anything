// A small Markdown renderer that builds DOM nodes and never parses HTML,
// so model output cannot inject markup or script.

const INLINE = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(\*[^*\n]+\*|_[^_\n]+_)|(\[[^\]\n]+\]\(https?:\/\/[^)\s]+\))/;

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
			const label = token.slice(1, token.indexOf("]("));
			const href = token.slice(token.indexOf("](") + 2, -1);
			const a = document.createElement("a");
			a.href = href;
			a.target = "_blank";
			a.rel = "noopener noreferrer";
			a.textContent = label;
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
		const fence = line.match(/^\s*(```|~~~)\s*([\w+-]*)\s*$/);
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
		const heading = line.match(/^(#{1,4})\s+(.*)$/);
		if (heading) {
			const h = document.createElement(`h${Math.min(heading[1].length + 2, 6)}`);
			inline(heading[2], h);
			out.append(h);
			i++;
			continue;
		}
		if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
			const ordered = /^\s*\d+[.)]\s+/.test(line);
			const list = document.createElement(ordered ? "ol" : "ul");
			const start = line.match(/^\s*(\d+)[.)]/);
			if (ordered && start && start[1] !== "1") (list as HTMLOListElement).start = Number(start[1]);
			while (i < lines.length && /^\s*([-*+]|\d+[.)])\s+/.test(lines[i])) {
				const li = document.createElement("li");
				let text = lines[i].replace(/^\s*([-*+]|\d+[.)])\s+/, "");
				i++;
				while (i < lines.length && /^\s{2,}\S/.test(lines[i]) && !/^\s*([-*+]|\d+[.)])\s+/.test(lines[i]))
					text += " " + lines[i++].trim();
				inline(text, li);
				list.append(li);
			}
			out.append(list);
			continue;
		}
		if (/^\s*>\s?/.test(line)) {
			const q = document.createElement("blockquote");
			const body: string[] = [];
			while (i < lines.length && /^\s*>\s?/.test(lines[i])) body.push(lines[i++].replace(/^\s*>\s?/, ""));
			inline(body.join(" "), q);
			out.append(q);
			continue;
		}
		if (/^\s*(---|\*\*\*)\s*$/.test(line)) {
			out.append(document.createElement("hr"));
			i++;
			continue;
		}
		if (!line.trim()) {
			i++;
			continue;
		}
		const para: string[] = [];
		while (
			i < lines.length &&
			lines[i].trim() &&
			!/^\s*(```|~~~|#{1,4}\s|[-*+]\s|\d+[.)]\s|>)/.test(lines[i])
		)
			para.push(lines[i++]);
		const p = document.createElement("p");
		para.forEach((text, n) => {
			if (n) p.append(document.createElement("br"));
			inline(text, p);
		});
		out.append(p);
	}
	return out;
}
