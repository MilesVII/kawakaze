import type { Generated, Selectable } from "kysely";

export type Database = {
	users:          UsersTable,
	identities:     IdentitiesTable,
	sessions:       SessionsTable,
	invites:        InvitesTable,
	scenarios:      ScenariosTable,
	scenario_votes: VotesTable & { scenario_id: string },
	comments:       CommentsTable,
	comment_votes:  VotesTable & { comment_id: number },
	notifications:  NotificationsTable,
	media:          MediaTable,
	media_uploads:  MediaUploadsTable,
	media_refs:     MediaRefsTable,
	error_reports:  ErrorReportsTable,
	sync:           SyncTable,
	card_sync:      CardSyncTable,
	visitors:       VisitorsTable,
	visit_days:     VisitDaysTable,
	messages:       MessagesTable,
	invite_requests: InviteRequestsTable,
	blocks:          BlocksTable
};

export type UsersTable = {
	id: string,
	username: string,
	bio: Generated<string>,
	/** media hash */
	icon: string | null,
	/** JSON string[] */
	hidden_tags: Generated<string>,
	is_creator: Generated<number>,
	is_admin: Generated<number>,
	banned_at: number | null,
	terms_accepted_at: number | null,
	/** JSON Cosmetics object, see shared/api.ts */
	cosmetics: string | null,
	created_at: number,
	last_seen_at: number | null
};
export type User = Selectable<UsersTable>;

export type IdentitiesTable = {
	provider: string,
	subject: string,
	user_id: string,
	login: string,
	created_at: number
};

export type SessionsTable = {
	/** sha256 of the cookie token */
	id: string,
	user_id: string,
	created_at: number,
	last_seen_at: number,
	user_agent: string
};

export type InvitesTable = {
	token: string,
	note: Generated<string>,
	created_at: number,
	created_by: string | null,
	used_by: string | null,
	used_at: number | null
};

export type ScenariosTable = {
	id: string,
	owner_id: string,
	parent_id: string | null,
	/** JSON user id[], original author first */
	authors: string,
	/** JSON StoredCredit[] (see catalog.ts): original authors, Kawakaze users by id or anyone else by name and link */
	credits: Generated<string>,
	title: string,
	snippet: string,
	/** JSON string[] */
	tags: string,
	character_name: string,
	token_count: number,
	/** media hashes */
	card_picture: string | null,
	chat_picture: string | null,
	/** card JSON; pictures are media hashes, author fields stripped */
	data: string,
	score: Generated<number>,
	comment_count: Generated<number>,
	published_at: number,
	updated_at: number,
	delisted_at: number | null,
	/** an admin's note to the owner on why it was delisted; cleared when it's listed again */
	delist_note: string | null
};
export type ScenarioRow = Selectable<ScenariosTable>;

type VotesTable = {
	user_id: string,
	value: number
};

export type CommentsTable = {
	id: Generated<number>,
	scenario_id: string,
	user_id: string | null,
	body: string,
	ip_hash: string | null,
	score: Generated<number>,
	created_at: number
};

/**
a comment notification has scenario_id and comment_id; a message one has message_id. Message notifications only
track which messages are unread (see messages.ts): they aren't listed with the others and don't count in Me.unread.
*/
export type NotificationsTable = {
	id: Generated<number>,
	user_id: string,
	kind: "mention" | "comment" | "message",
	actor_id: string | null,
	scenario_id: string | null,
	comment_id: number | null,
	message_id: number | null,
	created_at: number,
	read_at: number | null
};

/** a personal message; a thread is every message between two users, both ways */
export type MessagesTable = {
	id: Generated<number>,
	sender_id: string,
	recipient_id: string,
	body: string,
	/** set on the copies of an invite request sent to admins */
	request_id: number | null,
	created_at: number
};

export type InviteRequestsTable = {
	id: Generated<number>,
	user_id: string,
	body: string,
	/** profiles on other platforms, free text */
	links: Generated<string>,
	status: Generated<"pending" | "approved" | "rejected">,
	created_at: number,
	decided_at: number | null,
	decided_by: string | null,
	/** the invite issued on approval */
	invite_token: string | null
};

/** blocker_id doesn't want to hear from blocked_id */
export type BlocksTable = {
	blocker_id: string,
	blocked_id: string,
	created_at: number
};

export type MediaTable = {
	hash: string,
	/** the first uploader, kept for the record; media_uploads has everyone's */
	owner_id: string | null,
	bytes: number,
	width: number,
	height: number,
	created_at: number
};

/** who uploaded a picture (or got it with a fork); a picture without uploads is deleted */
export type MediaUploadsTable = {
	user_id: string,
	hash: string,
	added_at: number
};
/** a card or a bio mentioning a picture, see media-refs.ts; exactly one of the two is set */
export type MediaRefsTable = {
	hash: string,
	scenario_id: string | null,
	bio_user_id: string | null
};

/** a client error from kirov.ts; repeats of the same message and stack bump the counter */
export type ErrorReportsTable = {
	id: Generated<number>,
	/** sha256 of message and stack */
	fingerprint: string,
	message: string,
	stack: string,
	/** the page path it last happened on */
	url: string,
	user_agent: string,
	user_id: string | null,
	ip_hash: string | null,
	count: number,
	first_at: number,
	last_at: number
};

export type SyncTable = {
	user_id: string,
	chat_id: string,
	/** gzipped SyncPayload JSON */
	payload: Uint8Array,
	bytes: number,
	name: string,
	persona_name: string,
	picture: string | null,
	message_count: number,
	last_update: number,
	uploaded_at: number
};

export type CardSyncTable = {
	user_id: string,
	card_id: string,
	/** gzipped .aegir.scenario.json export */
	payload: Uint8Array,
	bytes: number,
	title: string,
	character_name: string,
	last_update: number,
	uploaded_at: number
};

/** today's visitors, to count each once; older days are pruned, see visits.ts */
export type VisitorsTable = {
	/** UTC, YYYY-MM-DD */
	day: string,
	/** hash of the day and IP */
	visitor: string
};
export type VisitDaysTable = {
	day: string,
	visitors: number
};
