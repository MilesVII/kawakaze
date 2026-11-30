import type { CommentWithScenario, InviteRequest, Me, Notification, Page, ScenarioMeta, SessionInfo } from "@shared/api";
import { LIMITS, USERNAME_RE } from "@shared/api";
import { RampikeImagePicker } from "@rampike/imagepicker";
import { RampikePagination } from "@rampike/pagination";
import { RampikeTabs } from "@rampike/tabs";
import { account, api, config } from "@root/api";
import { optimizeToWEBP } from "@root/optimizer";
import { idb } from "@root/persist";
import { getQuery, getRoute, navigate, onRoute } from "@root/router";
import type { Result } from "@root/types";
import { nothrowAsync, placeholder, renderMD, updateTitle } from "@root/utils";
import { mudcrack } from "rampike";
import { placeholderView } from "@views/common";
import { makeCommentView } from "@views/comment";
import { toast } from "@units/toasts";
import { relativeTime, saveToLibrary, scenarioLink, userLink } from "./catalog";
import { forgetUserPage } from "./user-page";
import { loadMessages, messagesLink } from "./messages";
import { RampikeKon } from "@rampike/kon";

/* /profile: sign-in for guests, six tabs for signed-in users; /profile/messages[/:username] opens the messages tab */

const PROVIDER_NAMES = { github: "GitHub", google: "Google" } as const;
const pages = { comments: 0, notifications: 0 };

export function profileUnit() {
	const tabs        = document.querySelector<RampikeTabs>("#profile-tabs")!;
	const signout     = document.querySelector<HTMLButtonElement>("#profile-signout")!;
	const save        = document.querySelector<HTMLButtonElement>("#profile-save")!;
	const bioPreview  = document.querySelector<HTMLButtonElement>("#profile-bio-preview")!;
	const redeem      = document.querySelector<HTMLButtonElement>("#profile-invite-submit")!;
	const request     = document.querySelector<HTMLButtonElement>("#profile-request-submit")!;
	const readAll     = document.querySelector<HTMLButtonElement>("#profile-notifications-read")!;
	const deleteAcc   = document.querySelector<RampikeKon>("#profile-delete-account")!;
	const commentsPager      = document.querySelector<RampikePagination>("#profile-comments-pager")!;
	const notificationsPager = document.querySelector<RampikePagination>("#profile-notifications-pager")!;

	renderProviders();

	signout.addEventListener("click", async () => {
		await api("POST", "/api/auth/signout");
		account.set(null);
		toast("signed out");
	});
	save.addEventListener("click", saveProfile);
	bioPreview.addEventListener("click", () => {
		const container = document.querySelector<HTMLElement>("#profile-bio-preview-container")!;
		const bio = document.querySelector<HTMLTextAreaElement>("#profile-bio")!;
		container.hidden = !container.hidden;
		container.innerHTML = renderMD(bio.value);
	});
	redeem.addEventListener("click", redeemInvite);
	request.addEventListener("click", sendInviteRequest);
	readAll.addEventListener("click", async () => {
		await api("POST", "/api/me/notifications/read", {});
		await account.refresh();
		loadNotifications();
	});
	deleteAcc.action = deleteAccount;
	commentsPager.addEventListener("pick", () => {
		pages.comments = commentsPager.page;
		loadComments();
	});
	notificationsPager.addEventListener("pick", () => {
		pages.notifications = notificationsPager.page;
		loadNotifications();
	});

	// load tab contents lazily, when they're picked
	new MutationObserver(() => {
		if (getRoute()[0] !== "profile") return;
		// only message threads have an address of their own: leaving the tab leaves it too
		if (tabs.tab !== "messages" && getRoute()[1] === "messages") {
			history.replaceState(null, "", "/profile");
			updateTitle("Profile");
		}
		loadTab(tabs.tab);
	}).observe(tabs, { attributes: true, attributeFilter: ["tab"] });

	account.listen(render);
	// the form is only (re)filled when someone else signs in or on save; refreshes keep what's typed and picked
	account.listenIdentity(me => {
		if (!me) return;
		fillForm(me);
		fillIcon(me);
		if (getRoute()[0] === "profile") loadTab(tabs.tab);
	});
	onRoute(() => {
		if (getRoute()[0] !== "profile") return;
		showError();
		// switching tabs loads the new one through the observer
		const switched = followRoute(tabs);
		if (account.get()) {
			account.refresh();
			if (!switched) loadTab(tabs.tab);
		}
	});
	if (getRoute()[0] === "profile") {
		showError();
		followRoute(tabs);
	}
}

/** /profile/messages[/:username] picks the messages tab; true when that switched tabs */
function followRoute(tabs: RampikeTabs) {
	if (getRoute()[1] !== "messages" || tabs.tab === "messages") return false;
	tabs.tab = "messages";
	return true;
}

function renderProviders() {
	const list = document.querySelector<HTMLElement>("#profile-providers")!;
	const providers = config().oauth;
	if (providers.length === 0) {
		list.replaceChildren(placeholderView("Sign-in is not configured on this server"));
		return;
	}
	list.replaceChildren(...providers.map(p => mudcrack({
		tagName: "a",
		className: "lineout center-text pointer kawa-signin",
		attributes: { href: `/auth/${p}?next=${encodeURIComponent("/profile")}` },
		contents: `Sign in with ${PROVIDER_NAMES[p]}`
	})));
}

function showError() {
	const error = getQuery().get("error");
	const box = document.querySelector<HTMLElement>("#profile-error")!;
	box.hidden = !error;
	box.textContent = error === "banned"
		? "This account is banned"
		: "Sign-in failed, please try again";
	if (error) history.replaceState(null, "", "/profile");
}

function render(me: Me | null) {
	document.querySelector<HTMLElement>("#profile-signed-out")!.hidden = !!me || !account.loaded();
	document.querySelector<HTMLElement>("#profile-signed-in")!.hidden = !me;
	document.querySelector<HTMLElement>("#profile-signout")!.hidden = !me;
	const publicLink = document.querySelector<HTMLAnchorElement>("#profile-public-link")!;
	publicLink.hidden = !me;
	if (!me) return;

	publicLink.href = userLink(me.username);
	document.querySelector<HTMLElement>("#profile-unread")!.textContent = me.unread ? `(${me.unread})` : "";
	document.querySelector<HTMLElement>("#profile-unread-messages")!.textContent = me.unreadMessages ? `(${me.unreadMessages})` : "";
	document.querySelector<HTMLElement>("#profile-creator")!.hidden = !me.isCreator;
	document.querySelector<HTMLElement>("#profile-invite")!.hidden = me.isCreator;
}

function fillForm(me: Me) {
	document.querySelector<HTMLInputElement>("#profile-username")!.value = me.username;
	document.querySelector<HTMLTextAreaElement>("#profile-bio")!.value = me.bio;
}
function fillIcon(me: Me) {
	const icon = document.querySelector<RampikeImagePicker>("#profile-icon")!;
	if (me.icon) icon.value = me.icon;
	else icon.usePlaceholder();
}

function loadTab(tab: string) {
	if (!account.get()) return;
	if (tab === "comments") loadComments();
	if (tab === "characters") loadCharacters();
	if (tab === "notifications") loadNotifications();
	if (tab === "messages") loadMessages();
	if (tab === "sessions") loadSessions();
}

async function saveProfile() {
	const username = document.querySelector<HTMLInputElement>("#profile-username")!.value.trim();
	const bio = document.querySelector<HTMLTextAreaElement>("#profile-bio")!.value;
	if (!USERNAME_RE.test(username)) return toast("username: 3 to 24 latin letters, digits, _ or -");
	if (bio.length > LIMITS.bio) return toast(`bio is limited to ${LIMITS.bio} characters`);

	const r = await api<Me>("PATCH", "/api/me", { username, bio });
	if (!r.success) return toast(r.error);
	forgetUserPage();
	const icon = await saveIcon(r.value);
	const me = icon.success ? icon.value : r.value;
	account.set(me);
	fillForm(me);
	if (!icon.success) return toast(`profile saved, but the icon wasn't: ${icon.error}`);
	// a failed upload keeps the picked picture in the picker for another try
	fillIcon(me);
	toast("profile saved");
}

/** the picker holds a fresh blob to upload, the stored icon as is, or nothing when cleared */
async function saveIcon(me: Me): Promise<Result<Me, string>> {
	const picked = document.querySelector<RampikeImagePicker>("#profile-icon")!.value;
	if (typeof picked === "string") {
		if (picked || !me.icon) return { success: true, value: me };
		return await api<Me>("DELETE", "/api/me/icon");
	}
	const optimized = await nothrowAsync(optimizeToWEBP(picked));
	if (!optimized.success) return { success: false, error: "can't process the picture" };
	const form = new FormData();
	form.append("icon", optimized.value[0], "icon.webp");
	return await api<Me>("PUT", "/api/me/icon", form);
}

async function redeemInvite() {
	const token = document.querySelector<HTMLInputElement>("#profile-invite-token")!.value.trim();
	const accepted = document.querySelector<HTMLInputElement>("#profile-invite-terms")!.checked;
	if (!accepted) return toast("please accept the terms first");
	if (!token) return toast("enter your invite token");
	const r = await api<Me>("POST", "/api/me/redeem", { token, acceptTerms: true });
	if (!r.success) return toast(r.error);
	account.set(r.value);
	toast("you're a creator now! publish characters from the editor in your library");
	loadCharacters();
}

/** the latest invite request, under the token input; the form shows when there's none pending */
async function loadInviteRequest() {
	const status = document.querySelector<HTMLElement>("#profile-request-status")!;
	const form   = document.querySelector<HTMLElement>("#profile-request-form")!;
	const r = await api<InviteRequest | null>("GET", "/api/me/invite-request");
	if (!r.success) {
		status.hidden = true;
		form.hidden = false;
		return;
	}
	const req = r.value;
	form.hidden = req?.status === "pending" || (req?.status === "approved" && !!req.token);
	status.hidden = !req || (req.status === "approved" && !req.token);
	if (!req) return;

	const threads = req.sentTo.flatMap((admin, ix) => [
		ix === 0 ? "" : ix === req.sentTo.length - 1 ? " or " : ", ",
		mudcrack({ tagName: "a", attributes: { href: messagesLink(admin.username) }, contents: admin.username })
	]);
	if (req.status === "pending") {
		status.replaceChildren(
			mudcrack({ contents: `Your request was sent ${relativeTime(req.createdAt)} and is waiting for an answer.` }),
			mudcrack({ className: "hint", contents: ["The answer comes as a message; you can also add something in the thread with ", ...threads, "."] })
		);
	} else if (req.status === "approved") {
		const token = document.querySelector<HTMLInputElement>("#profile-invite-token")!;
		if (!token.value) token.value = req.token!;
		status.replaceChildren(
			mudcrack({ contents: "Your request is approved! The invite token is filled in above: accept the terms and redeem it." })
		);
	} else {
		status.replaceChildren(
			mudcrack({ contents: `Your last request was declined ${relativeTime(req.decidedAt ?? req.createdAt)}.` }),
			mudcrack({ className: "hint", contents: ["The answer is in your messages, from ", ...threads, ". You can send another request below."] })
		);
	}
}

async function sendInviteRequest() {
	const message = document.querySelector<HTMLTextAreaElement>("#profile-request-message")!;
	const links   = document.querySelector<HTMLTextAreaElement>("#profile-request-links")!;
	const text = message.value.trim();
	if (!text) return toast("tell the admins a bit about yourself first");
	if (text.length > LIMITS.inviteRequest) return toast(`the request is limited to ${LIMITS.inviteRequest} characters`);
	if (links.value.trim().length > LIMITS.inviteLinks) return toast(`the list of profiles is limited to ${LIMITS.inviteLinks} characters`);

	const r = await api<InviteRequest>("POST", "/api/me/invite-request", { message: text, links: links.value.trim() });
	if (!r.success) return toast(r.error);
	message.value = "";
	links.value = "";
	toast("request sent");
	loadInviteRequest();
}

async function loadComments() {
	const list  = document.querySelector<HTMLElement>("#profile-comments")!;
	const pager = document.querySelector<RampikePagination>("#profile-comments-pager")!;
	const r = await api<Page<CommentWithScenario>>("GET", `/api/me/comments?page=${pages.comments}`);
	if (!r.success) return list.replaceChildren(placeholderView(r.error));

	list.replaceChildren(...r.value.items.map(c => makeCommentView(c, { canVote: false, context: { title: c.scenarioTitle } }, {
		delete: async () => {
			if (!confirm("delete this comment?")) return;
			const d = await api("DELETE", `/api/comments/${c.id}`);
			if (!d.success) toast(d.error);
			else loadComments();
		}
	})));
	if (r.value.items.length === 0) list.append(placeholderView("You haven't commented yet"));
	setPager(pager, r.value);
}

async function loadCharacters() {
	const me = account.get();
	if (me && !me.isCreator) loadInviteRequest();
	if (!me?.isCreator) return;
	const list = document.querySelector<HTMLElement>("#profile-characters")!;
	const r = await api<ScenarioMeta[]>("GET", "/api/me/scenarios");
	if (!r.success) return list.replaceChildren(placeholderView(r.error));

	list.replaceChildren(...r.value.map(s => mudcrack({
		className: "lineout row align-center kawa-row",
		contents: [
			mudcrack({ tagName: "img", className: "avatar-big", attributes: { src: placeholder(s.picture), alt: "" } }),
			mudcrack({
				className: "list grow",
				contents: [
					mudcrack({ tagName: "a", attributes: { href: scenarioLink(s.id) }, contents: s.title }),
					mudcrack({
						className: "hint",
						contents: [
							s.delisted ? "delisted" : `▲ ${s.score}`,
							`${s.commentCount} comments`,
							`edited ${relativeTime(s.updatedAt)}`
						].join(" · ")
					})
				]
			}),
			mudcrack({
				tagName: "button",
				className: "lineout no-shrink",
				contents: "open in editor",
				events: { click: () => openInEditor(s) }
			})
		]
	})));
	if (r.value.length === 0) list.append(placeholderView("Nothing published yet. Create a scenario in your library and hit publish in the editor"));
}

async function openInEditor(s: ScenarioMeta) {
	const local = await idb.get("scenarios", s.id);
	if (!local.success || !local.value) {
		const r = await saveToLibrary(s.id);
		if (!r.success) return toast(r.error);
	} else if (local.value.lastUpdate < s.updatedAt) {
		if (confirm("The published version is newer than your local copy. Load it into the library first?")) {
			const r = await saveToLibrary(s.id);
			if (!r.success) return toast(r.error);
		}
	}
	navigate(`/editor/${encodeURIComponent(s.id)}`);
}

async function loadNotifications() {
	const list  = document.querySelector<HTMLElement>("#profile-notifications")!;
	const pager = document.querySelector<RampikePagination>("#profile-notifications-pager")!;
	const r = await api<Page<Notification>>("GET", `/api/me/notifications?page=${pages.notifications}`);
	if (!r.success) return list.replaceChildren(placeholderView(r.error));

	list.replaceChildren(...r.value.items.map(n => {
		const who = n.actor?.username ?? "someone anonymous";
		const [link, what, where, body] = n.kind === "message"
			? [messagesLink(who), "sent you a message", null, n.message.body]
			: [
				`${scenarioLink(n.scenario.id)}#comment-${n.comment.id}`,
				n.kind === "mention" ? "mentioned you on" : "commented on",
				n.scenario.title,
				n.comment.body
			];
		return mudcrack({
			className: `lineout list kawa-notification${n.read ? "" : " kawa-unread"}`,
			contents: [
				mudcrack({
					className: "row-compact align-center",
					contents: [
						mudcrack({ tagName: "img", className: "avatar", attributes: { src: placeholder(n.actor?.icon ?? null), alt: "" } }),
						mudcrack({
							contents: [
								n.actor ? mudcrack({ tagName: "a", attributes: { href: userLink(n.actor.username) }, contents: who }) : who,
								` ${what} `,
								where ? mudcrack({ tagName: "a", attributes: { href: link }, contents: where }) : ""
							]
						}),
						mudcrack({ className: "hint float-end no-shrink", contents: relativeTime(n.createdAt) })
					]
				}),
				mudcrack({
					tagName: "a",
					className: "kawa-notification-body",
					attributes: { href: link },
					contents: body.length > 280 ? `${body.slice(0, 280)}…` : body
				})
			]
		});
	}));
	if (r.value.items.length === 0) list.append(placeholderView("No notifications"));
	setPager(pager, r.value);

	const unread = r.value.items.filter(n => !n.read).map(n => n.id);
	if (unread.length > 0) {
		await api("POST", "/api/me/notifications/read", { ids: unread });
		account.refresh();
	}
}

async function loadSessions() {
	const list = document.querySelector<HTMLElement>("#profile-sessions")!;
	const r = await api<SessionInfo[]>("GET", "/api/me/sessions");
	if (!r.success) return list.replaceChildren(placeholderView(r.error));

	list.replaceChildren(...r.value.map(s => mudcrack({
		className: "lineout row align-center kawa-row",
		contents: [
			mudcrack({
				className: "list grow",
				contents: [
					mudcrack({ contents: describeAgent(s.userAgent) + (s.current ? " (this device)" : "") }),
					mudcrack({
						className: "hint",
						contents: `signed in ${new Date(s.createdAt).toLocaleString()}, last seen ${relativeTime(s.lastSeenAt)}`
					})
				]
			}),
			mudcrack({
				tagName: "button",
				className: "lineout no-shrink",
				contents: s.current ? "sign out" : "revoke",
				events: {
					click: async () => {
						const d = await api("DELETE", `/api/me/sessions/${encodeURIComponent(s.id)}`);
						if (!d.success) return toast(d.error);
						if (s.current) account.set(null);
						else loadSessions();
					}
				}
			})
		]
	})));
}

function describeAgent(ua: string) {
	if (!ua) return "unknown device";
	const browser = /Firefox\//.test(ua) ? "Firefox"
		: /Edg\//.test(ua) ? "Edge"
		: /Chrome\//.test(ua) ? "Chrome"
		: /Safari\//.test(ua) ? "Safari"
		: "browser";
	const os = /Android/.test(ua) ? "Android"
		: /iPhone|iPad/.test(ua) ? "iOS"
		: /Windows/.test(ua) ? "Windows"
		: /Mac OS/.test(ua) ? "macOS"
		: /Linux/.test(ua) ? "Linux"
		: "";
	return [browser, os].filter(t => t).join(" on ");
}

async function deleteAccount() {
	const me = account.get();
	if (!me) return;
	const typed = prompt(`This deletes your account, published characters, comments and synced chats.\nType your username (${me.username}) to confirm`);
	if (typed === null) return;
	if (typed.trim() !== me.username) return toast("username doesn't match");
	const r = await api("DELETE", "/api/me", { confirm: me.username });
	if (!r.success) return toast(r.error);
	account.set(null);
	toast("account deleted");
	navigate("/");
}

function setPager(pager: RampikePagination, page: Page<unknown>) {
	pager.pageCount = page.totalPages;
	pager.page = page.page;
	pager.style.display = page.totalPages <= 1 ? "none" : "flex";
}
