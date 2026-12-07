import type { KawaCredit, KawaScenarioCard, PublicUser } from "@shared/api";
import { LIMITS, USERNAME_RE, cardCredits } from "@shared/api";
import { api, publicLink } from "@root/api";
import { mudcrack } from "rampike";
import { placeholderView } from "@views/common";
import { makeCreditView } from "@views/credits";
import { userLink } from "@units/kawa/catalog";
import { toast } from "@units/toasts";

/*
The editor's original authors: whoever made the character, credited next to the publisher once it's published.
Kawakaze users are added as @username and kept by id, so the server can follow their renames.
*/

export function initCredits() {
	const list = document.querySelector<HTMLElement>("#scenario-credits")!;
	const name = document.querySelector<HTMLInputElement>("#scenario-credit-name")!;
	const url  = document.querySelector<HTMLInputElement>("#scenario-credit-url")!;
	const add  = document.querySelector<HTMLButtonElement>("#scenario-credit-add")!;
	let credits: KawaCredit[] = [];

	function render() {
		list.replaceChildren(...credits.map(credit => mudcrack({
			className: "row-compact align-center",
			contents: [
				mudcrack({
					className: "lineout fit",
					contents: [
						makeCreditView(credit, credit.userId ? credit.name : undefined),
					]
				}),
				mudcrack({
					tagName: "button",
					className: "lineout",
					attributes: { title: `remove ${credit.name}` },
					contents: "✕",
					events: {
						click: () => {
							credits = credits.filter(c => c !== credit);
							render();
						}
					}
				})
			]
		})));
		if (credits.length === 0) list.append(placeholderView("Nobody credited"));
	}

	async function addCredit() {
		const typed = name.value.replace(/\s+/g, " ").trim();
		if (!typed) return toast("type a @username or a name first");
		if (credits.length >= LIMITS.credits) return toast(`at most ${LIMITS.credits} original authors`);

		let credit: KawaCredit;
		if (typed.startsWith("@")) {
			const username = typed.slice(1);
			if (!USERNAME_RE.test(username)) return toast(`${typed} isn't a valid username`);
			add.disabled = true;
			const r = await api<PublicUser>("GET", `/api/users/${encodeURIComponent(username)}`);
			add.disabled = false;
			if (!r.success) return toast(`no user named ${username} here`);
			const user = r.value.user;
			if (credits.some(c => c.userId === user.id)) return toast(`${user.username} is credited already`);
			credit = { name: user.username, url: publicLink(userLink(user.username)), userId: user.id };
		} else {
			if (typed.length > LIMITS.creditName) return toast(`names are limited to ${LIMITS.creditName} characters`);
			const link = linkFrom(url.value);
			if (link === undefined) return toast("the link doesn't look like a web address");
			credit = { name: typed, url: link };
		}
		credits.push(credit);
		name.value = "";
		url.value = "";
		render();
	}

	add.addEventListener("click", addCredit);
	for (const input of [name, url]) input.addEventListener("keydown", e => {
		if (e.key === "Enter") addCredit();
	});
	// a Kawakaze user's link is their page
	name.addEventListener("input", () => {
		url.toggleAttribute("disabled", name.value.trim().startsWith("@"));
	});

	return {
		/** shows the credits of a card being opened, null for a new one */
		set(card: KawaScenarioCard | null) {
			credits = card ? sanitize(cardCredits(card)) : [];
			name.value = "";
			url.value = "";
			url.removeAttribute("disabled");
			render();
		},
		get(): KawaCredit[] {
			return credits.map(c => ({ ...c }));
		}
	};
}

/** null for no link, undefined for one that isn't http(s); a typed bare domain gets https:// */
function linkFrom(raw: string, typed = true): string | null | undefined {
	const text = raw.trim();
	if (!text) return null;
	try {
		const parsed = new URL(!typed || /^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`);
		if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return undefined;
		return parsed.href.length <= LIMITS.creditUrl ? parsed.href : undefined;
	} catch {
		return undefined;
	}
}

/** whatever a card file carries, as the editor shows it; the server checks it again on publish */
function sanitize(list: unknown[]): KawaCredit[] {
	return list.flatMap(raw => {
		if (!raw || typeof raw !== "object") return [];
		const c = raw as Record<string, unknown>;
		const name = typeof c.name === "string" ? c.name.trim() : "";
		if (!name) return [];
		// some sites put a name where the link goes: that's no link
		const credit: KawaCredit = { name, url: typeof c.url === "string" ? linkFrom(c.url, false) ?? null : null };
		if (typeof c.userId === "string") credit.userId = c.userId;
		return [credit];
	});
}
