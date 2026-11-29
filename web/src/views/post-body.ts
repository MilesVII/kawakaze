import { MENTION_RE } from "@shared/api";
import { mudcrack } from "rampike";
import { userLink } from "@units/kawa/catalog";

/**
 * The text of a comment or a personal message, as shown: plain text with @mentions turned into profile links.
 * Both go through here, so anything new in post bodies (stickers, ...) belongs here too.
 */
export function renderPostBody(text: string): (string | Node)[] {
	const out: (string | Node)[] = [];
	let last = 0;
	for (const match of text.matchAll(new RegExp(MENTION_RE.source, "g"))) {
		const start = match.index! + match[1].length;
		out.push(text.slice(last, start));
		out.push(mudcrack({
			tagName: "a",
			attributes: { href: userLink(match[2]) },
			contents: `@${match[2]}`
		}));
		last = start + match[2].length + 1;
	}
	out.push(text.slice(last));
	return out;
}
