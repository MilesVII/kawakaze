import { MENTION_RE, STICKER_RE } from "@shared/api";
import { mudcrack } from "rampike";
import { userLink } from "@units/kawa/catalog";

const STICKERS_MAP: Record<string, string> = {
	thinkfast: "fb.png",
	fa: "f0.gif",
	fb: "f1.gif",
	fc: "f2.gif"
};
const STICKER_LIMIT = 3;

type Content = string | Node;
type StageState = {
	stickerLimit: number
}
type Stage = (content: string, state: StageState) => Content[];

/**
 * The text of a comment or a personal message, as shown: plain text with @mentions turned into profile links.
 * Both go through here, so anything new in post bodies (stickers, ...) belongs here too.
 */
export function renderPostBody(text: string): Content[] {
	const state: StageState = {
		stickerLimit: STICKER_LIMIT
	};
	return runStages(text, state, [mentions, stickers]);
}

function runStages(src: string, state: StageState, stages: Stage[]) {
	let out: Content[] = [src];
	for (const s of stages) {
		const t: Content[] = [];
		for (const item of out) {
			if (typeof item !== "string") {
				t.push(item);
				continue;
			}
			t.push(...s(item, state));
		}
		out = t;
	}
	return out;
}

function mentions(text: string) {
	const out: Content[] = [];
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

function stickers(text: string, state: StageState) {
	const out: Content[] = [];
	let last = 0;
	for (const match of text.matchAll(new RegExp(STICKER_RE.source, "g"))) {
		const name = match[1];
		// unknown names stay as typed, so `std::vector` and the like don't turn into pictures
		if (!Object.hasOwn(STICKERS_MAP, name)) continue;

		out.push(text.slice(last, match.index));
		if (state.stickerLimit-- > 0) {
			out.push(mudcrack({
				tagName: "img",
				attributes: {
					src: `/assets/stickers/${STICKERS_MAP[name]}`,
					loading: "lazy",
					alt: `sticker: ${name}`,
					title: `sticker: ${name}`
				},
				className: "kawa-sticker"
			}));
		} else {
			out.push("[X]");
		}
		last = match.index + match[0].length;
	}
	out.push(text.slice(last));
	return out;
}
