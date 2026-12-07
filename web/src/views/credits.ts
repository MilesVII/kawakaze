import type { Credit } from "@shared/api";
import { mudcrack } from "rampike";
import { userLink } from "@units/kawa/catalog";

/** links elsewhere open in a new tab and pass no ranking along: anyone can put any link on their card */
export const EXTERNAL_REL = "noopener noreferrer nofollow ugc";

/** An original author: a link to their page here, a link elsewhere, or just their name */
export function makeCreditView(credit: { name: string, url: string | null }, username?: string) {
	if (username) return mudcrack({ tagName: "a", attributes: { href: userLink(username) }, contents: username });
	if (credit.url) return mudcrack({
		tagName: "a",
		attributes: { href: credit.url, target: "_blank", rel: EXTERNAL_REL, title: credit.url },
		contents: `${credit.name} ↗`
	});
	return mudcrack({ tagName: "span", contents: credit.name });
}

/** "original by A, B, C" as one piece of text, so names with spaces don't run together */
export function makeCreditsView(credits: Credit[], className = "") {
	const contents: (HTMLElement | string)[] = [mudcrack({ tagName: "span", className: "hint", contents: "original by " })];
	credits.forEach((c, i) => {
		if (i > 0) contents.push(", ");
		contents.push(makeCreditView(c, c.user?.username));
	});
	return mudcrack({ tagName: "span", className, contents });
}
