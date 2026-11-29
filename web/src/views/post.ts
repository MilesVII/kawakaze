import html from "./post.html";
import type { UserRef } from "@shared/api";
import { placeholder } from "@root/utils";
import { htmlTemplate, mudcrack, sprout } from "rampike";
import { relativeTime, userLink } from "@units/kawa/catalog";
import { renderPostBody } from "./post-body";

/* The frame shared by comments and personal messages: author, time, body and a row of actions */

export type PostContent = {
	/** element id, for links to the post */
	domId: string,
	/** null for anonymous comments */
	author: UserRef | null,
	body: string,
	createdAt: number,
	/** where the timestamp links to */
	link: string | null,
	/** shown next to the timestamp */
	context?: (string | Node)[]
};

const template = htmlTemplate(html);
const REFS = {
	avatar:  HTMLImageElement,
	name:    HTMLElement,
	time:    HTMLAnchorElement,
	context: HTMLElement,
	body:    HTMLElement,
	votes:   HTMLElement,
	reply:   HTMLButtonElement,
	delete:  HTMLButtonElement
};

/** votes start empty, reply and delete hidden; the comment and message views fill in what they use */
export function makePostView(post: PostContent) {
	const { root, refs: r } = sprout(template, REFS);
	root.id = post.domId;

	r.avatar.src = placeholder(post.author?.icon ?? null);
	if (post.author) {
		r.name.replaceChildren(mudcrack({
			tagName: "a",
			attributes: { href: userLink(post.author.username) },
			contents: post.author.username
		}));
		// const cosmetics = usernameCosmetics(post.author);
		// if (cosmetics)
		// 	r.name.append(cosmetics.badge);
	} else {
		r.name.textContent = "anonymous";
		r.name.classList.add("hint");
	}
	r.time.textContent = relativeTime(post.createdAt);
	r.time.title = new Date(post.createdAt).toLocaleString();
	if (post.link) r.time.href = post.link;

	if (post.context) {
		r.context.hidden = false;
		r.context.replaceChildren(...post.context);
	}

	r.body.append(...renderPostBody(post.body));
	r.reply.hidden = true;
	r.delete.hidden = true;

	return { root, refs: r };
}
