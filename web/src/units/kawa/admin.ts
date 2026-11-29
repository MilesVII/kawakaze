import type { AdminComment, AdminErrorReport, AdminInviteRequest, AdminUser, Cosmetics, DiskReport, Invite, Page, PurgeResult } from "@shared/api";
import { LIMITS } from "@shared/api";
import { RampikePagination } from "@rampike/pagination";
import { account, api } from "@root/api";
import { getRoute, onRoute } from "@root/router";
import { formatBytes, placeholder } from "@root/utils";
import { mudcrack } from "rampike";
import { placeholderView } from "@views/common";
import { makeCommentView } from "@views/comment";
import { toast } from "@units/toasts";
import { relativeTime, userLink } from "./catalog";
import { invalidateHome } from "./home";
import { messagesLink } from "./messages";

/* /admin: disk report and visitors, invite requests, invites, users with ban/purge, client error reports, recent comments */

const pages = { users: 0, errors: 0, comments: 0, requests: 0 };

export function adminUnit() {
	const refresh     = document.querySelector<HTMLButtonElement>("#admin-refresh")!;
	const inviteBtn   = document.querySelector<HTMLButtonElement>("#admin-invite-create")!;
	const usersSearch = document.querySelector<HTMLButtonElement>("#admin-users-search")!;
	const usersQuery  = document.querySelector<HTMLInputElement>("#admin-users-q")!;
	const usersPager    = document.querySelector<RampikePagination>("#admin-users-pager")!;
	const commentsPager = document.querySelector<RampikePagination>("#admin-comments-pager")!;
	const errorsPager   = document.querySelector<RampikePagination>("#admin-errors-pager")!;
	const errorsClear   = document.querySelector<HTMLButtonElement>("#admin-errors-clear")!;
	const requestsPager = document.querySelector<RampikePagination>("#admin-requests-pager")!;

	refresh.addEventListener("click", loadAll);
	inviteBtn.addEventListener("click", createInvites);
	usersSearch.addEventListener("click", () => {
		pages.users = 0;
		loadUsers();
	});
	usersQuery.addEventListener("keydown", e => {
		if (e.key !== "Enter") return;
		pages.users = 0;
		loadUsers();
	});
	usersPager.addEventListener("pick", () => {
		pages.users = usersPager.page;
		loadUsers();
	});
	requestsPager.addEventListener("pick", () => {
		pages.requests = requestsPager.page;
		loadRequests();
	});
	commentsPager.addEventListener("pick", () => {
		pages.comments = commentsPager.page;
		loadComments();
	});
	errorsPager.addEventListener("pick", () => {
		pages.errors = errorsPager.page;
		loadErrors();
	});
	errorsClear.addEventListener("click", async () => {
		if (!confirm("Delete all error reports?")) return;
		const r = await api("DELETE", "/api/admin/errors");
		if (!r.success) return toast(r.error);
		pages.errors = 0;
		loadErrors();
	});

	const check = async () => {
		if (getRoute()[0] !== "admin") return;
		const me = await account.ready();
		document.querySelector<HTMLElement>("#admin-denied")!.hidden = !!me?.isAdmin;
		document.querySelector<HTMLElement>("#admin-content")!.hidden = !me?.isAdmin;
		if (me?.isAdmin) loadAll();
	};
	onRoute(check);
	account.listen(check);
	check();
}

function loadAll() {
	loadDisk();
	loadRequests();
	loadInvites();
	loadUsers();
	loadErrors();
	loadComments();
}

async function loadDisk() {
	const box = document.querySelector<HTMLElement>("#admin-disk")!;
	const r = await api<DiskReport>("GET", "/api/admin/disk");
	if (!r.success) return box.replaceChildren(placeholderView(r.error));
	const d = r.value;
	const used = d.totalBytes - d.freeBytes;
	const rows: [string, string][] = [
		["disk", `${formatBytes(used)} used of ${formatBytes(d.totalBytes)} (${formatBytes(d.freeBytes)} free)`],
		["database", formatBytes(d.dbBytes)],
		["media", `${formatBytes(d.mediaBytes)} in ${d.mediaFiles} files`],
		["chat sync", `${formatBytes(d.syncBytes)} in ${d.syncItems} chats`],
		["users", `${d.users} (${d.creators} creators)`],
		["scenarios", String(d.scenarios)],
		["comments", String(d.comments)]
	];
	box.replaceChildren(
		...rows.flatMap(([k, v]) => [
			mudcrack({ className: "hint", contents: k }),
			mudcrack({ contents: v })
		]),
		mudcrack({ className: "hint", contents: "visitors" }),
		mudcrack({
			contents: [
				`${d.visitorsToday} today, ${d.visitorsYesterday} yesterday (UTC) · `,
				mudcrack({ tagName: "a", attributes: { href: "/api/admin/visits.csv", download: "" }, contents: "every day as CSV" })
			]
		})
	);
}

async function loadInvites() {
	const list = document.querySelector<HTMLElement>("#admin-invites")!;
	const r = await api<Invite[]>("GET", "/api/admin/invites");
	if (!r.success) return list.replaceChildren(placeholderView(r.error));
	list.replaceChildren(...r.value.map(inviteView));
	if (r.value.length === 0) list.append(placeholderView("No invites issued"));
}

function inviteView(i: Invite) {
	const used = !!i.usedBy;
	return mudcrack({
		className: "lineout row align-center kawa-row",
		contents: [
			mudcrack({
				className: "list grow",
				contents: [
					mudcrack({ tagName: "code", className: used ? "hint" : "", contents: i.token }),
					mudcrack({
						className: "hint",
						contents: [
							i.note || "no note",
							`issued ${relativeTime(i.createdAt)}`,
							used ? `used by ${i.usedBy!.username} ${relativeTime(i.usedAt!)}` : "unused"
						].join(" · ")
					})
				]
			}),
			used ? null : mudcrack({
				tagName: "button",
				className: "lineout no-shrink",
				contents: "copy",
				events: {
					click: () => navigator.clipboard.writeText(i.token).then(() => toast("copied"))
				}
			}),
			used ? null : mudcrack({
				tagName: "button",
				className: "lineout no-shrink",
				contents: "revoke",
				events: {
					click: async () => {
						const d = await api("DELETE", `/api/admin/invites/${encodeURIComponent(i.token)}`);
						if (!d.success) return toast(d.error);
						loadInvites();
					}
				}
			})
		]
	});
}

async function createInvites() {
	const count = parseInt(document.querySelector<HTMLInputElement>("#admin-invite-count")!.value, 10) || 1;
	const noteInput = document.querySelector<HTMLInputElement>("#admin-invite-note")!;
	const r = await api<Invite[]>("POST", "/api/admin/invites", { count, note: noteInput.value.trim() });
	if (!r.success) return toast(r.error);
	noteInput.value = "";
	toast(`${r.value.length} invite(s) issued`);
	loadInvites();
}

async function loadUsers() {
	const list  = document.querySelector<HTMLElement>("#admin-users")!;
	const pager = document.querySelector<RampikePagination>("#admin-users-pager")!;
	const q = document.querySelector<HTMLInputElement>("#admin-users-q")!.value.trim();
	const r = await api<Page<AdminUser>>("GET", `/api/admin/users?page=${pages.users}&q=${encodeURIComponent(q)}`);
	if (!r.success) return list.replaceChildren(placeholderView(r.error));
	list.replaceChildren(...r.value.items.map(userView));
	if (r.value.items.length === 0) list.append(placeholderView("No users found"));
	pager.pageCount = r.value.totalPages;
	pager.page = r.value.page;
	pager.style.display = r.value.totalPages <= 1 ? "none" : "flex";
}

function userView(u: AdminUser) {
	const flags = [
		u.isAdmin ? "admin" : null,
		u.isCreator ? "creator" : null,
		u.banned ? "BANNED" : null,
		u.cosmetics ? "cosmetics" : null
	].filter(f => f).join(", ");
	const cosmetics = cosmeticsEditor(u);
	const action = (caption: string, run: () => Promise<unknown>) => mudcrack({
		tagName: "button",
		className: "lineout fit",
		contents: caption,
		events: { click: run }
	});

	return mudcrack({
		className: `lineout list kawa-admin-user${u.banned ? " kawa-banned" : ""}`,
		contents: [
			mudcrack({
				className: "row-compact align-center",
				contents: [
					mudcrack({ tagName: "img", className: "avatar", attributes: { src: placeholder(u.icon), alt: "" } }),
					mudcrack({ tagName: "a", attributes: { href: userLink(u.username) }, contents: u.username }),
					mudcrack({ className: "hint", contents: flags }),
					mudcrack({ className: "hint float-end", contents: u.providers.join(", ") })
				]
			}),
			mudcrack({
				className: "hint",
				contents: [
					`${u.scenarioCount} scenarios`,
					`${u.commentCount} comments`,
					`media ${formatBytes(u.mediaBytes)}`,
					`sync ${formatBytes(u.syncBytes)}`,
					`joined ${new Date(u.createdAt).toLocaleDateString()}`,
					u.lastSeenAt ? `seen ${relativeTime(u.lastSeenAt)}` : "never seen"
				].join(" · ")
			}),
			mudcrack({
				className: "row-wrap",
				contents: [
					action(u.banned ? "unban" : "ban", async () => {
						if (!u.banned && !confirm(`ban ${u.username}? their sessions are dropped`)) return;
						const r = await api<AdminUser>("POST", `/api/admin/users/${u.id}/ban`, { banned: !u.banned });
						if (!r.success) return toast(r.error);
						loadUsers();
					}),
					action(u.isCreator ? "revoke creator" : "make creator", async () => {
						const r = await api<AdminUser>("POST", `/api/admin/users/${u.id}/creator`, { creator: !u.isCreator });
						if (!r.success) return toast(r.error);
						loadUsers();
					}),
					action("cosmetics", async () => {
						cosmetics.hidden = !cosmetics.hidden;
					}),
					action("purge content", async () => {
						const typed = prompt(`Deletes all scenarios, comments and media of ${u.username}. Type the username to confirm`);
						if (typed?.trim() !== u.username) return;
						const r = await api<PurgeResult>("POST", `/api/admin/users/${u.id}/purge`);
						if (!r.success) return toast(r.error);
						toast(`purged: ${r.value.scenarios} scenarios, ${r.value.comments} comments, ${r.value.mediaFiles} media files`);
						invalidateHome();
						loadAll();
					})
				]
			}),
			cosmetics
		]
	});
}

function cosmeticsEditor(u: AdminUser) {
	const initial = u.cosmetics ? JSON.stringify(u.cosmetics, null, "	") : "";
	const text = mudcrack({
		tagName: "textarea",
		className: "lineout kawa-admin-cosmetics",
		attributes: { placeholder: `JSON object, up to ${LIMITS.cosmeticsBytes} bytes; empty to clear`, spellcheck: "false" }
	}) as HTMLTextAreaElement;
	text.value = initial;

	async function save() {
		const raw = text.value.trim();
		let cosmetics: Cosmetics | null = null;
		if (raw) {
			try {
				cosmetics = JSON.parse(raw);
			} catch (e) {
				return toast(`not valid JSON: ${(e as Error).message}`);
			}
			if (typeof cosmetics !== "object" || cosmetics === null || Array.isArray(cosmetics))
				return toast("cosmetics must be a JSON object");
		}
		const r = await api<AdminUser>("PUT", `/api/admin/users/${u.id}/cosmetics`, { cosmetics });
		if (!r.success) return toast(r.error);
		toast(r.value.cosmetics ? `cosmetics of ${u.username} saved` : `cosmetics of ${u.username} cleared`);
		invalidateHome();
		loadUsers();
	}

	const editor = mudcrack({
		className: "list",
		contents: [
			text,
			mudcrack({
				className: "row-compact",
				contents: [
					mudcrack({ tagName: "button", className: "lineout fit", contents: "save", events: { click: save } }),
					mudcrack({ tagName: "button", className: "lineout fit", contents: "reset", events: { click: () => { text.value = initial; } } })
				]
			})
		]
	});
	editor.hidden = true;
	return editor;
}

async function loadErrors() {
	const list  = document.querySelector<HTMLElement>("#admin-errors")!;
	const total = document.querySelector<HTMLElement>("#admin-errors-total")!;
	const clear = document.querySelector<HTMLButtonElement>("#admin-errors-clear")!;
	const pager = document.querySelector<RampikePagination>("#admin-errors-pager")!;
	const r = await api<Page<AdminErrorReport>>("GET", `/api/admin/errors?page=${pages.errors}`);
	if (!r.success) return list.replaceChildren(placeholderView(r.error));
	const n = r.value.totalItems;
	total.textContent = n === 1 ? "1 distinct error, most recently seen first" : `${n} distinct errors, most recently seen first`;
	total.hidden = clear.hidden = n === 0;
	list.replaceChildren(...r.value.items.map(errorReportView));
	if (n === 0) list.append(placeholderView("No errors reported"));
	pager.pageCount = r.value.totalPages;
	pager.page = r.value.page;
	pager.style.display = r.value.totalPages <= 1 ? "none" : "flex";
}

function errorReportView(e: AdminErrorReport) {
	const seen = e.count > 1
		? `${e.count} times, last ${relativeTime(e.lastAt)}, first ${relativeTime(e.firstAt)}`
		: relativeTime(e.lastAt);
	const who = e.user
		? mudcrack({ tagName: "a", attributes: { href: userLink(e.user.username) }, contents: e.user.username })
		: e.ipHash ? `anonymous, ip hash ${e.ipHash.slice(0, 12)}` : "anonymous";

	return mudcrack({
		className: "lineout list",
		contents: [
			mudcrack({ tagName: "code", className: "admin-error-text", contents: e.message }),
			mudcrack({
				className: "hint",
				attributes: { title: `last ${new Date(e.lastAt).toLocaleString()}\nfirst ${new Date(e.firstAt).toLocaleString()}` },
				contents: [seen, " · ", e.url || "unknown page", " · ", who]
			}),
			e.userAgent ? mudcrack({ className: "hint", contents: e.userAgent }) : null,
			e.stack ? mudcrack({
				tagName: "details",
				contents: [
					mudcrack({ tagName: "summary", className: "hint pointer", contents: "stack" }),
					mudcrack({ tagName: "pre", className: "admin-error-text hint", contents: e.stack })
				]
			}) : null,
			mudcrack({
				tagName: "button",
				className: "lineout fit",
				contents: "delete",
				events: {
					click: async () => {
						const d = await api("DELETE", `/api/admin/errors/${e.id}`);
						if (!d.success) return toast(d.error);
						loadErrors();
					}
				}
			})
		]
	});
}

async function loadRequests() {
	const list    = document.querySelector<HTMLElement>("#admin-requests")!;
	const pager   = document.querySelector<RampikePagination>("#admin-requests-pager")!;
	const pending = document.querySelector<HTMLElement>("#admin-requests-pending")!;
	const r = await api<Page<AdminInviteRequest>>("GET", `/api/admin/invite-requests?page=${pages.requests}`);
	if (!r.success) return list.replaceChildren(placeholderView(r.error));

	// pending ones come first, so the first page has them all unless there are lots
	const waiting = r.value.items.filter(q => q.status === "pending").length;
	pending.textContent = waiting ? `(${waiting}${waiting === r.value.items.length && r.value.totalPages > 1 ? "+" : ""} pending)` : "";
	list.replaceChildren(...r.value.items.map(requestView));
	if (r.value.items.length === 0) list.append(placeholderView("No requests yet"));
	pager.pageCount = r.value.totalPages;
	pager.page = r.value.page;
	pager.style.display = r.value.totalPages <= 1 ? "none" : "flex";
}

function requestView(q: AdminInviteRequest) {
	const decide = async (approve: boolean) => {
		const note = prompt(approve
			? `Approve ${q.user.username}'s request? An invite token goes to them in a message.\nNote to add to it (optional):`
			: `Decline ${q.user.username}'s request? They'll get a message saying so.\nNote to add to it, like why (optional):`);
		if (note === null) return;
		const d = await api<AdminInviteRequest>("POST", `/api/admin/invite-requests/${q.id}`, { approve, note: note.trim() });
		if (!d.success) return toast(d.error);
		toast(approve ? "approved, the token is on its way" : "declined");
		loadRequests();
		loadInvites();
	};
	const state = q.status === "pending"
		? `waiting since ${relativeTime(q.createdAt)}`
		: `${q.status === "approved" ? "approved" : "declined"} ${relativeTime(q.decidedAt ?? q.createdAt)}${q.decidedBy ? ` by ${q.decidedBy.username}` : ""}`;
	return mudcrack({
		className: `lineout list${q.status === "pending" ? " kawa-unread" : ""}`,
		contents: [
			mudcrack({
				className: "row-wrap align-center",
				contents: [
					mudcrack({ tagName: "img", className: "avatar", attributes: { src: placeholder(q.user.icon), alt: "" } }),
					mudcrack({ tagName: "a", attributes: { href: userLink(q.user.username) }, contents: q.user.username }),
					mudcrack({
						className: "hint",
						contents: [`joined ${relativeTime(q.user.createdAt)}`, q.user.isCreator ? "creator already" : null].filter(t => t).join(" · ")
					}),
					mudcrack({ className: "hint float-end no-shrink", contents: state })
				]
			}),
			mudcrack({ className: "kawa-request-text", contents: q.message }),
			q.links ? mudcrack({
				className: "list",
				contents: [
					mudcrack({ className: "hint", contents: "Profiles on other platforms:" }),
					mudcrack({ className: "kawa-request-text", contents: q.links })
				]
			}) : "",
			q.token ? mudcrack({ className: "hint", contents: `token ${q.token}, not redeemed yet` }) : "",
			mudcrack({
				className: "row-compact align-center",
				contents: [
					mudcrack({ tagName: "a", className: "lineout fit no-shrink", attributes: { href: messagesLink(q.user.username) }, contents: "open the thread" }),
					...(q.status === "pending" ? [
						mudcrack({ tagName: "button", className: "lineout fit no-shrink float-end", contents: "approve", events: { click: () => decide(true) } }),
						mudcrack({ tagName: "button", className: "lineout fit no-shrink", contents: "decline", events: { click: () => decide(false) } })
					] : [])
				]
			})
		]
	});
}

async function loadComments() {
	const list  = document.querySelector<HTMLElement>("#admin-comments")!;
	const pager = document.querySelector<RampikePagination>("#admin-comments-pager")!;
	const r = await api<Page<AdminComment>>("GET", `/api/admin/comments?page=${pages.comments}`);
	if (!r.success) return list.replaceChildren(placeholderView(r.error));
	list.replaceChildren(...r.value.items.map(c => {
		const view = makeCommentView(c, { canVote: false, context: { title: c.scenarioTitle } }, {
			delete: async () => {
				const d = await api("DELETE", `/api/comments/${c.id}`);
				if (!d.success) return toast(d.error);
				loadComments();
			}
		});
		if (c.ipHash) view.append(mudcrack({ className: "hint", contents: `ip hash ${c.ipHash.slice(0, 12)}` }));
		return view;
	}));
	if (r.value.items.length === 0) list.append(placeholderView("No comments"));
	pager.pageCount = r.value.totalPages;
	pager.page = r.value.page;
	pager.style.display = r.value.totalPages <= 1 ? "none" : "flex";
}
