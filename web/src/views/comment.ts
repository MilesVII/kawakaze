import type { Comment, Vote } from "@shared/api";
import { scenarioLink } from "@units/kawa/catalog";
import { mudcrack } from "rampike";
import { makePostView } from "./post";
import { makeVoteView, VoteResult } from "./vote";

export type CommentHandlers = {
	vote?: (value: Vote) => Promise<VoteResult | null>,
	reply?: () => void,
	delete?: () => void
};
export type CommentOptions = {
	/** shows a link to the scenario instead of the reply button, for lists outside the scenario page */
	context?: { title: string },
	canVote: boolean
};

export function makeCommentView(comment: Comment, options: CommentOptions, handlers: CommentHandlers) {
	const link = `${scenarioLink(comment.scenarioId)}#comment-${comment.id}`;
	const { root, refs: r } = makePostView({
		domId: `comment-${comment.id}`,
		author: comment.author,
		body: comment.body,
		createdAt: comment.createdAt,
		link,
		context: options.context
			? ["on ", mudcrack({ tagName: "a", attributes: { href: link }, contents: options.context.title })]
			: undefined
	});

	if (comment.authorBlocked) {
		r.body.hidden = true;
		const show: HTMLElement = mudcrack({
			tagName: "button",
			className: "strip ghost pointer hint fit",
			contents: "you blocked this user · show the comment",
			events: {
				click: () => {
					r.body.hidden = false;
					show.remove();
				}
			}
		});
		r.body.before(show);
	}

	if (handlers.vote)
		r.votes.replaceChildren(makeVoteView({ score: comment.score, myVote: comment.myVote }, options.canVote, handlers.vote));
	else
		r.votes.textContent = `▲ ${comment.score}`;

	if (handlers.reply && comment.author) {
		r.reply.hidden = false;
		r.reply.addEventListener("click", handlers.reply);
	}
	if (handlers.delete && comment.canDelete) {
		r.delete.hidden = false;
		r.delete.addEventListener("click", handlers.delete);
	}

	return root;
}
