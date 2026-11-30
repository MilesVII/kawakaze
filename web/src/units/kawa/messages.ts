import type { BlockedUser, Conversation, MailMessage, Page, Thread } from "@shared/api";
import { LIMITS } from "@shared/api";
import { RampikePagination } from "@rampike/pagination";
import { account, api } from "@root/api";
import { getRoute, navigate } from "@root/router";
import { placeholder, updateTitle } from "@root/utils";
import { mudcrack } from "rampike";
import { placeholderView } from "@views/common";
import { makeMailMessageView } from "@views/mail-message";
import { toast } from "@units/toasts";
import { relativeTime, userLink } from "./catalog";

/*
The messages tab of the profile: the inbox, or the thread with one user at /profile/messages/:username.
The profile unit loads it like its other tabs; threads have their own address so they can be linked to.
*/

const pages = { inbox: 0, thread: 0 };
/** whose thread the thread page shows, so paging and sending stay on it */
let threadWith: string | null = null;

export function messagesLink(username: string) {
	return `/profile/messages/${encodeURIComponent(username)}`;
}

/** the user whose thread the address points at, null for the inbox */
function routeThread() {
	const route = getRoute();
	return route[0] === "profile" && route[1] === "messages" ? route[2] ?? null : null;
}

/** blocks or unblocks a user, asking first before a block; resolves to whether they're blocked now, null if nothing changed */
export async function toggleBlock(username: string, blocked: boolean): Promise<boolean | null> {
	if (!blocked && !confirm(
		`Block ${username}? Neither of you will be able to write to the other, ` +
		"you won't get notifications from them, and their comments will show up collapsed."
	)) return null;
	const r = await api(blocked ? "DELETE" : "PUT", `/api/me/blocks/${encodeURIComponent(username)}`);
	if (!r.success) {
		toast(r.error);
		return null;
	}
	toast(blocked ? `${username} is unblocked` : `${username} is blocked`);
	return !blocked;
}

export function messagesUnit() {
	const back        = document.querySelector<HTMLButtonElement>("#msg-back")!;
	const body        = document.querySelector<HTMLTextAreaElement>("#msg-body")!;
	const counter     = document.querySelector<HTMLElement>("#msg-counter")!;
	const send        = document.querySelector<HTMLButtonElement>("#msg-send")!;
	const inboxPager  = document.querySelector<RampikePagination>("#msg-inbox-pager")!;
	const threadPager = document.querySelector<RampikePagination>("#msg-thread-pager")!;

	back.addEventListener("click", () => navigate("/profile/messages"));
	document.querySelector<HTMLButtonElement>("#msg-unblock")!.addEventListener("click", async () => {
		if (threadWith && await toggleBlock(threadWith, true) !== null) loadThread();
	});
	body.addEventListener("input", () => {
		const n = body.value.trim().length;
		counter.textContent = n > LIMITS.message * .8 ? `${n}/${LIMITS.message}` : "";
		counter.classList.toggle("kawa-accent", n > LIMITS.message);
	});
	body.addEventListener("keydown", e => {
		if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) sendMessage();
	});
	send.addEventListener("click", sendMessage);
	inboxPager.addEventListener("pick", () => {
		pages.inbox = inboxPager.page;
		loadInbox();
	});
	threadPager.addEventListener("pick", () => {
		pages.thread = threadPager.page;
		loadThread();
	});
}

/** shows the inbox or the thread the address points at; called by the profile unit when the tab is shown */
export function loadMessages() {
	if (!account.get()) return;
	const name = routeThread();
	document.querySelector<HTMLElement>("#msg-inbox")!.hidden = !!name;
	document.querySelector<HTMLElement>("#msg-thread")!.hidden = !name;

	if (name) {
		if (name.toLowerCase() !== threadWith?.toLowerCase()) {
			pages.thread = 0;
			document.querySelector<HTMLTextAreaElement>("#msg-body")!.value = "";
			document.querySelector<HTMLElement>("#msg-list")!.replaceChildren();
		}
		threadWith = name;
		loadThread();
	} else {
		threadWith = null;
		loadInbox();
	}
}

function setTitle(text: string, user?: string) {
	const title = document.querySelector<HTMLElement>("#msg-title")!;
	if (user) title.replaceChildren(text, mudcrack({ tagName: "a", attributes: { href: userLink(user) }, contents: user }));
	else title.textContent = text;
	updateTitle(user ? `${text}${user}` : text);
}

async function loadInbox() {
	const list  = document.querySelector<HTMLElement>("#msg-conversations")!;
	const pager = document.querySelector<RampikePagination>("#msg-inbox-pager")!;
	const r = await api<Page<Conversation>>("GET", `/api/messages?page=${pages.inbox}`);
	if (routeThread()) return;
	if (!r.success) return list.replaceChildren(placeholderView(r.error));

	list.replaceChildren(...r.value.items.map(conversationView));
	if (r.value.items.length === 0) list.append(placeholderView("No messages yet"));
	setPager(pager, r.value);
	loadBlocks();
}

async function loadBlocks() {
	const list = document.querySelector<HTMLElement>("#msg-blocks")!;
	const r = await api<BlockedUser[]>("GET", "/api/me/blocks");
	if (!r.success) return list.replaceChildren(placeholderView(r.error));
	list.replaceChildren(...r.value.map(b => mudcrack({
		className: "lineout row align-center kawa-row",
		contents: [
			mudcrack({ tagName: "img", className: "avatar", attributes: { src: placeholder(b.user.icon), alt: "" } }),
			mudcrack({
				className: "list grow",
				contents: [
					mudcrack({ tagName: "a", attributes: { href: userLink(b.user.username) }, contents: b.user.username }),
					mudcrack({ className: "hint", contents: `blocked ${relativeTime(b.blockedAt)}` })
				]
			}),
			mudcrack({
				tagName: "button",
				className: "lineout no-shrink",
				contents: "unblock",
				events: {
					click: async () => {
						if (await toggleBlock(b.user.username, true) !== null) loadBlocks();
					}
				}
			})
		]
	})));
	if (r.value.length === 0) list.append(placeholderView("Nobody is blocked"));
}

function conversationView(c: Conversation) {
	const snippet = (c.last.mine ? "you: " : "") + c.last.body.replace(/\s+/g, " ");
	return mudcrack({
		tagName: "a",
		className: `lineout row align-center kawa-row kawa-conversation${c.unread ? " kawa-unread" : ""}`,
		attributes: { href: messagesLink(c.with.username) },
		contents: [
			mudcrack({ tagName: "img", className: "avatar-big", attributes: { src: placeholder(c.with.icon), alt: "" } }),
			mudcrack({
				className: "list grow",
				contents: [
					mudcrack({
						className: "row-compact align-center",
						contents: [
							mudcrack({ contents: c.with.username }),
							c.unread ? mudcrack({ className: "kawa-accent", contents: `${c.unread} new` }) : "",
							mudcrack({ className: "hint float-end no-shrink", contents: relativeTime(c.last.createdAt) })
						]
					}),
					mudcrack({ className: "hint kawa-conversation-snippet", contents: snippet })
				]
			})
		]
	});
}

async function loadThread() {
	const name = threadWith;
	if (!name) return;
	const list   = document.querySelector<HTMLElement>("#msg-list")!;
	const pager  = document.querySelector<RampikePagination>("#msg-thread-pager")!;
	const status  = document.querySelector<HTMLElement>("#msg-status")!;
	const text    = document.querySelector<HTMLElement>("#msg-status-text")!;
	const unblock = document.querySelector<HTMLButtonElement>("#msg-unblock")!;
	const form    = document.querySelector<HTMLElement>("#msg-form")!;
	const r = await api<Thread>("GET", `/api/messages/with/${encodeURIComponent(name)}?page=${pages.thread}`);
	if (threadWith !== name) return;
	const cantWrite = r.success ? r.value.cantWrite : r.error;
	status.hidden = !cantWrite;
	text.textContent = cantWrite;
	unblock.hidden = !r.success || !r.value.blocked;
	form.hidden = !!cantWrite;
	if (!r.success) {
		setTitle("Messages");
		list.replaceChildren();
		pager.style.display = "none";
		return;
	}

	const { with: other, messages } = r.value;
	setTitle("Messages with ", other.username);
	list.replaceChildren(...messages.items.map(m => messageView(m)));
	if (messages.items.length === 0) list.append(placeholderView(`Nothing here yet. Say hi to ${other.username}!`));
	setPager(pager, messages);
	// the thread marked the user's messages as read
	account.refresh();
}

function messageView(m: MailMessage) {
	return makeMailMessageView(m, messagesLink(threadWith ?? ""), {
		delete: async () => {
			if (!confirm("Delete this message? It's gone for both of you.")) return;
			const r = await api("DELETE", `/api/messages/${m.id}`);
			if (!r.success) return toast(r.error);
			loadThread();
		}
	});
}

async function sendMessage() {
	const name = threadWith;
	const body = document.querySelector<HTMLTextAreaElement>("#msg-body")!;
	const send = document.querySelector<HTMLButtonElement>("#msg-send")!;
	const text = body.value.trim();
	if (!name || !text) return;
	if (text.length > LIMITS.message) return toast(`messages are limited to ${LIMITS.message} characters`);

	send.disabled = true;
	const r = await api<MailMessage>("POST", `/api/messages/with/${encodeURIComponent(name)}`, { body: text });
	send.disabled = false;
	if (!r.success) return toast(r.error);
	body.value = "";
	body.dispatchEvent(new Event("input"));
	pages.thread = 0;
	loadThread();
}

function setPager(pager: RampikePagination, page: Page<unknown>) {
	pager.pageCount = page.totalPages;
	pager.page = page.page;
	pager.style.display = page.totalPages <= 1 ? "none" : "flex";
}
