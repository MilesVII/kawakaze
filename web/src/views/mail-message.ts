import type { InviteRequestStatus, MailMessage } from "@shared/api";
import { mudcrack } from "rampike";
import { makePostView } from "./post";

const REQUEST_STATUS: Record<InviteRequestStatus, string> = {
	pending:  "creator request, waiting for an answer",
	approved: "creator request, approved",
	rejected: "creator request, declined"
};

/** A personal message in a thread: the same frame as comments */
export function makeMailMessageView(message: MailMessage, link: string, handlers: { delete?: () => void }) {
	const { root, refs: r } = makePostView({
		domId: `message-${message.id}`,
		author: message.author,
		body: message.body,
		createdAt: message.createdAt,
		link: `${link}#message-${message.id}`,
		context: message.request
			? [mudcrack({ tagName: "span", className: "kawa-accent", contents: REQUEST_STATUS[message.request.status] })]
			: undefined
	});
	root.classList.toggle("kawa-message-mine", message.mine);

	if (handlers.delete && message.canDelete) {
		r.delete.hidden = false;
		r.delete.classList.add("float-end");
		r.delete.addEventListener("click", handlers.delete);
	}
	return root;
}
