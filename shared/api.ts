/*
Contract between server/ and web/. Everything here is plain data: no runtime imports from either side.
All endpoints answer JSON; errors are `{ error: string }` with a 4xx/5xx status.
Timestamps are unix milliseconds. Picture/icon fields are absolute media URLs or null.
*/
import type { Chat, ChatContents, ScenarioCard } from "./aegir";

export const LIMITS = {
	snippet:   420,
	title:     200,
	bio:       4000,
	comment:   4000,
	tags:      32,
	/** tags from the vocabulary a card needs to be published */
	minKnownTags: 3,
	tagLength: 48,
	hiddenTags: 64,
	/** serialized card JSON without pictures */
	cardBytes: 4 * 1024 * 1024,
	/** single uploaded picture, before re-encoding */
	pictureBytes: 12 * 1024 * 1024,
	/** single sync payload, as received */
	syncBytes: 64 * 1024 * 1024,
	/** a user's cosmetics, serialized */
	cosmeticsBytes: 4 * 1024,
	/** an admin's note on a delisted card */
	delistNote: 1000,
	message:   4000,
	/** the text of a creator invite request, and the list of profiles elsewhere that goes with it */
	inviteRequest: 2000,
	inviteLinks: 1000,
	/** original authors credited on one card, and the length of each one's name and link */
	credits: 10,
	creditName: 100,
	creditUrl: 1000
} as const;
export const USERNAME_RE = /^[a-zA-Z0-9_-]{3,24}$/;
/** tags are stored lowercase, without '#', with single spaces; duplicates dropped */
export function normalizeTags(tags: string[]) {
	const clean = tags.map(t => t.replace(/#/g, "").replace(/\s+/g, " ").trim().toLowerCase());
	return Array.from(new Set(clean.filter(t => t)));
}
export const MENTION_RE = /(^|[^a-zA-Z0-9_-])@([a-zA-Z0-9_-]{3,24})/g;
export const STICKER_RE = /::([a-z]+)/g;
export const PER_PAGE = 24;

// ---- scenario format ----

export type KawaSnippet = { summary: string };
export type KawaAuthor = { name: string, url: string };
/**
 * Someone credited as an original author of a card: a Kawakaze user (`userId`, with `url` pointing at their page),
 * or anyone else by name, with an optional http(s) link.
 */
export type KawaCredit = { name: string, url: string | null, userId?: string };
export type KawaScenarioCard = ScenarioCard & {
	"kawa-snippet"?: KawaSnippet,
	/** server-managed: the users who published it and its forks, original publisher first */
	"kawa-authors"?: KawaAuthor[],
	/** original authors, set in the editor; the server resolves users by `userId` and refreshes their names */
	"kawa-credits"?: KawaCredit[],
	/** id of the card a local clone was made from; its first publish inherits that card's credit, then it's dropped */
	"kawa-source"?: string
};

/**
 * A card's original authors: its own list, or for a card from elsewhere (no Kawakaze authors yet) the author it names,
 * like a Datacat import's creator. Tolerates malformed cards: the server reads publish requests through it.
 */
export function cardCredits(card: KawaScenarioCard): unknown[] {
	const list = card["kawa-credits"];
	if (Array.isArray(list)) return list;
	const author = card.card?.author;
	if (!card["kawa-authors"] && author && typeof author === "object") return [author];
	return [];
}

// ---- common ----

export type Page<T> = {
	items: T[],
	page: number,
	perPage: number,
	totalItems: number,
	totalPages: number
};
export type UserRef = {
	id: string,
	username: string,
	icon: string | null,
	/** admin-set, see Cosmetics */
	cosmetics: Cosmetics | null
};
/**
 * Free-form decorations for how a username is shown (styles, badges), set by admins.
 * The server only checks that it's a JSON object within LIMITS.cosmeticsBytes; the web app decides what the keys mean.
 */
export type Cosmetics = { [key: string]: unknown };
export type Vote = -1 | 0 | 1;

/** Injected into index.html as <script id="kawa-boot" type="application/json"> */
export type BootPayload = {
	config: PublicConfig,
	/** frontend build the shell links to; the service worker reports its own on update, see web/sw.js */
	version: string,
	/** first page of the default homepage query, only on `/` */
	home?: Page<ScenarioListItem>,
	stats?: SiteStats
};
/** GET /api/scenarios/stats — public counters shown above the homepage search */
export type SiteStats = {
	/** listed scenarios */
	scenarios: number,
	creators: number,
	comments: number
};
export type PublicConfig = {
	publicUrl: string,
	/** empty when Turnstile is not configured: anonymous comments are then disabled */
	turnstileSiteKey: string,
	oauth: ("github" | "google")[],
	/** empty when the Datacat integration is not configured: the library's Datacat browser is then hidden */
	datacatClientId: string
};

// ---- scenarios ----

export type ScenarioSort = "updated" | "published" | "score";
export type SearchField = "title" | "description" | "tags" | "character" | "authors" | "definition" | "openings";
/** what a search without `fields` (or with none valid) looks in; the homepage leaves `fields` out when it matches */
export const DEFAULT_SEARCH_FIELDS: SearchField[] = ["title", "description", "tags", "character", "authors"];

/**
 * GET /api/scenarios?sort=&q=&fields=title,tags,...&page=0&tag=
 * Without `fields`, the query looks in DEFAULT_SEARCH_FIELDS.
 * No per-user data, so responses are cacheable.
 */
export type ScenarioListItem = {
	id: string,
	title: string,
	snippet: string,
	tags: string[],
	picture: string | null,
	characterName: string,
	tokenCount: number,
	/** the users who published it and its forks, original publisher first */
	authors: UserRef[],
	/** original authors, see KawaCredit; `user` is set for Kawakaze users, `url` for links elsewhere */
	credits: Credit[],
	score: number,
	commentCount: number,
	publishedAt: number,
	updatedAt: number
};

export type Credit = { name: string, url: string | null, user: UserRef | null };

/** GET /api/scenarios/:id/meta — the scenario page header */
export type ScenarioMeta = ScenarioListItem & {
	ownerId: string,
	parentId: string | null,
	delisted: boolean,
	/** why an admin delisted it; only delisted cards have one, and only their owner and admins see those */
	delistNote: string | null,
	myVote: Vote
};

/*
GET  /api/scenarios/:id           -> KawaScenarioCard (public, CORS *, 410 if delisted unless it's the owner or an admin asking).
                                  ?inline=1 embeds pictures as base64
POST /api/scenarios               multipart: card=<KawaScenarioCard JSON>, cardPicture?=<file>, chatPicture?=<file>
                                  A picture part replaces that ref; otherwise the ref must be null or a server media URL.
                                  Needs LIMITS.minKnownTags tags from the vocabulary. Lists a delisted card again.
                                  -> PublishResult
POST /api/scenarios/:id/delist    { note?: string | null } -> { ok: true } (owner or admin)
                                  An admin's note is shown to the owner in the editor; delisting again updates it.
POST /api/scenarios/:id/vote      { value: Vote } -> { score: number, myVote: Vote }
POST /api/scenarios/lookup        { ids: string[] } -> { items: ScenarioLookup[] } (unknown ids are omitted)
*/
export type PublishResult = {
	id: string,
	forked: boolean,
	card: KawaScenarioCard
};
export type ScenarioLookup = {
	id: string,
	updatedAt: number,
	ownerId: string,
	delisted: boolean,
	/** for the owner and admins only, null for everyone else */
	delistNote: string | null
};

// ---- comments ----

/*
GET    /api/scenarios/:id/comments?page=  -> Page<Comment>, newest first
POST   /api/scenarios/:id/comments        { body: string, turnstile?: string } -> Comment
DELETE /api/comments/:id                  -> { ok: true } (comment author, scenario owner, admin)
POST   /api/comments/:id/vote             { value: Vote } -> { score: number, myVote: Vote } (signed in)
*/
export type Comment = {
	id: number,
	scenarioId: string,
	/** null for anonymous */
	author: UserRef | null,
	body: string,
	createdAt: number,
	score: number,
	myVote: Vote,
	canDelete: boolean,
	/** the viewer blocked the author: shown collapsed */
	authorBlocked: boolean
};
export type CommentWithScenario = Comment & { scenarioTitle: string };

// ---- auth & me ----

/*
GET  /auth/:provider?next=/path   -> redirect to provider
GET  /auth/:provider/callback     -> sets cookie, redirects to `next` or /profile (or /profile?error=banned|failed)
POST /api/auth/signout            -> { ok: true }

GET    /api/me                    -> Me | null
PATCH  /api/me                    { username?, bio?, hiddenTags? } -> Me
PUT    /api/me/icon               multipart icon=<file> -> Me
DELETE /api/me/icon               -> Me
GET    /api/me/media              -> MediaLibrary (creators)
POST   /api/me/media              multipart picture=<file> -> MediaLibrary (creators), re-encoded like card pictures
DELETE /api/me/media/:hash        -> MediaLibrary; takes it off the user's uploads, deletes the file if nobody else has it
DELETE /api/me                    { confirm: <username> } -> { ok: true }
POST   /api/me/redeem             { token: string, acceptTerms: true } -> Me
GET    /api/me/comments?page=     -> Page<CommentWithScenario>
GET    /api/me/scenarios          -> ScenarioMeta[] (including delisted)
GET    /api/me/notifications?page= -> Page<Notification>; mentions and comments, messages have their own tab
POST   /api/me/notifications/read { ids?: number[] } (all when omitted) -> { ok: true }; messages stay unread
GET    /api/me/invite-request     -> InviteRequest | null, the latest one
POST   /api/me/invite-request     { message: string, links?: string } -> InviteRequest
                                  Also sent as a message to every admin; one pending request at a time, not for creators.
GET    /api/me/sessions           -> SessionInfo[]
DELETE /api/me/sessions/:id       -> { ok: true }
GET    /api/me/blocks             -> BlockedUser[], newest first
PUT    /api/me/blocks/:username   -> { ok: true }; not for admins. Neither side can write to the other (admins still can),
                                  the blocker gets no notifications from them and sees their comments collapsed.
DELETE /api/me/blocks/:username   -> { ok: true }
*/
export type Me = UserRef & {
	bio: string,
	hiddenTags: string[],
	isCreator: boolean,
	isAdmin: boolean,
	/** unread notifications: mentions and comments */
	unread: number,
	/** unread personal messages, read by opening the thread */
	unreadMessages: number,
	createdAt: number,
	termsAcceptedAt: number | null
};
/** the user's uploads (library, profile pictures, card pictures, pictures of cards they forked), newest first */
export type MediaLibrary = {
	items: MediaItem[],
	/** every upload counts in full, whoever else has the same picture */
	usedBytes: number,
	quotaBytes: number
};
export type MediaItem = {
	hash: string,
	url: string,
	width: number,
	height: number,
	bytes: number,
	addedAt: number,
	/** someone else has it among their uploads too: deleting only takes it off this library, the file stays */
	shared: boolean,
	/** where it's linked on Kawakaze; empty for unused uploads */
	uses: MediaUse[]
};
export type MediaUse =
	/** id and title are empty for someone else's delisted card */
	| { kind: "card", id: string | null, title: string, mine: boolean, delisted: boolean }
	| { kind: "bio" | "icon", username: string, mine: boolean };
export type Notification = {
	id: number,
	createdAt: number,
	read: boolean,
	actor: UserRef | null,
	kind: "mention" | "comment",
	scenario: { id: string, title: string },
	comment: { id: number, body: string }
};
export type InviteRequestStatus = "pending" | "approved" | "rejected";
export type InviteRequest = {
	id: number,
	status: InviteRequestStatus,
	message: string,
	links: string,
	createdAt: number,
	decidedAt: number | null,
	/** the issued invite, while it's unused */
	token: string | null,
	/** admins it went to, as messages: the answer comes in the same thread */
	sentTo: UserRef[]
};
export type SessionInfo = {
	id: string,
	current: boolean,
	createdAt: number,
	lastSeenAt: number,
	userAgent: string
};
export type BlockedUser = {
	user: UserRef,
	blockedAt: number
};

// ---- users ----

/** GET /api/users/:username */
export type PublicUser = {
	user: UserRef & { bio: string, createdAt: number, isAdmin: boolean, isCreator: boolean },
	scenarios: ScenarioListItem[],
	/** the viewer blocked this user; false for anonymous viewers */
	blocked: boolean
};

// ---- messages ----

/*
Personal messages between signed-in users, mailbox style. A thread is everything two users sent each other.
Each message also makes a "message" notification for its recipient.
GET    /api/messages?page=                 -> Page<Conversation>, most recent first
GET    /api/messages/with/:username?page=  -> Thread, newest first; marks the user's messages to you as read
POST   /api/messages/with/:username        { body: string } -> MailMessage; 403 when either of you blocked the other
DELETE /api/messages/:id                   -> { ok: true } (sender, admin); gone for both sides
*/
export type MailMessage = {
	id: number,
	author: UserRef,
	body: string,
	createdAt: number,
	mine: boolean,
	canDelete: boolean,
	/** the message is a creator invite request */
	request: { id: number, status: InviteRequestStatus } | null
};
export type Conversation = {
	with: UserRef,
	last: MailMessage,
	unread: number
};
export type Thread = {
	with: UserRef,
	messages: Page<MailMessage>,
	/** you blocked them */
	blocked: boolean,
	/** why you can't write to them (a block either way), or null */
	cantWrite: string | null
};

// ---- chat sync ----

/*
GET    /api/sync       -> SyncHandle[]
PUT    /api/sync/:id   SyncPayload -> SyncHandle (replaces the previous upload of that chat)
GET    /api/sync/:id   -> SyncPayload
DELETE /api/sync/:id   -> { ok: true }
*/
export type SyncPayload = {
	chat: Chat,
	contents: ChatContents,
	/** local media referenced by the chat, base64 like Ägir's chat export */
	media: { id: string, mime: string, media: string }[]
};
export type SyncHandle = {
	id: string,
	name: string,
	personaName: string,
	/** only when the chat picture is a server media URL */
	picture: string | null,
	messageCount: number,
	lastUpdate: number,
	uploadedAt: number,
	bytes: number
};

// ---- card sync ----

/*
Library cards moved between devices, the same way as chats; shares the sync quota with them.
GET    /api/card-sync       -> CardSyncHandle[]
PUT    /api/card-sync/:id   ScenarioCard as exported (.aegir.scenario.json: local pictures base64, server ones as URLs) -> CardSyncHandle
GET    /api/card-sync/:id   -> ScenarioCard as exported
DELETE /api/card-sync/:id   -> { ok: true }
*/
export type CardSyncHandle = {
	id: string,
	title: string,
	characterName: string,
	lastUpdate: number,
	uploadedAt: number,
	bytes: number
};

// ---- error reports ----

/*
POST   /api/errors                    { message: string, stack?: string, url?: string } -> { ok: true }
                                      anyone can report (kirov.ts does, for uncaught errors); rate limited, trimmed
*/

// ---- admin ----

/*
GET    /api/admin/disk                -> DiskReport
GET    /api/admin/invites             -> Invite[]
POST   /api/admin/invites             { count: number, note?: string } -> Invite[]
DELETE /api/admin/invites/:token      -> { ok: true }
GET    /api/admin/users?q=&page=      -> Page<AdminUser>, heaviest disk users first
POST   /api/admin/users/:id/ban       { banned: boolean } -> AdminUser
POST   /api/admin/users/:id/creator   { creator: boolean } -> AdminUser
POST   /api/admin/users/:id/purge     -> PurgeResult (deletes scenarios, comments, media; does not ban)
PUT    /api/admin/users/:id/cosmetics { cosmetics: Cosmetics | null } -> AdminUser; null clears them
GET    /api/admin/comments?page=      -> Page<AdminComment>
GET    /api/admin/invite-requests?page= -> Page<AdminInviteRequest>, pending first, then newest
POST   /api/admin/invite-requests/:id { approve: boolean, note?: string } -> AdminInviteRequest
                                      Approving issues an invite; either way the decision (and note) goes to the user
                                      as a message from the deciding admin.
GET    /api/admin/errors?page=        -> Page<AdminErrorReport>, most recently seen first
DELETE /api/admin/errors/:id          -> { ok: true }
DELETE /api/admin/errors              -> { ok: true }, deletes them all
GET    /api/admin/visits.csv          -> text/csv "day,visitors", unique visitors per UTC day (see server/src/visits.ts)
*/
export type DiskReport = {
	dbBytes: number,
	mediaBytes: number,
	mediaFiles: number,
	syncBytes: number,
	syncItems: number,
	freeBytes: number,
	totalBytes: number,
	users: number,
	creators: number,
	scenarios: number,
	comments: number,
	visitorsToday: number,
	visitorsYesterday: number
};
export type Invite = {
	token: string,
	note: string,
	createdAt: number,
	usedBy: UserRef | null,
	usedAt: number | null
};
export type AdminUser = UserRef & {
	createdAt: number,
	lastSeenAt: number | null,
	providers: string[],
	isCreator: boolean,
	isAdmin: boolean,
	banned: boolean,
	scenarioCount: number,
	commentCount: number,
	mediaBytes: number,
	syncBytes: number
};
export type PurgeResult = { scenarios: number, comments: number, mediaFiles: number };
export type AdminComment = CommentWithScenario & { ipHash: string | null };
export type AdminInviteRequest = {
	id: number,
	user: UserRef & { isCreator: boolean, createdAt: number },
	message: string,
	links: string,
	status: InviteRequestStatus,
	createdAt: number,
	decidedAt: number | null,
	decidedBy: UserRef | null,
	token: string | null
};
/** a client error, counted over repeats; page, user and browser are from the latest one */
export type AdminErrorReport = {
	id: number,
	message: string,
	stack: string,
	/** page path */
	url: string,
	userAgent: string,
	user: UserRef | null,
	ipHash: string | null,
	count: number,
	firstAt: number,
	lastAt: number
};
