import { sql } from "kysely";
import type { AdminInviteRequest, InviteRequest, InviteRequestStatus } from "@shared/api";
import { LIMITS, PER_PAGE } from "@shared/api";
import { db } from "./db";
import type { InviteRequestsTable, User } from "./db/schema";
import type { Selectable } from "kysely";
import { issueInvites } from "./invites";
import { rateLimiter } from "./ratelimit";
import { sendMessage } from "./messages";
import { userRef, usersById } from "./users";
import { ensure, fail, makePage } from "./util";

/*
Creator invite requests. A request goes out as a message from the user to every admin, so admins see it in their
mailbox and can talk it over in that thread; the decision is made in the admin dashboard and sent back to the user
as a message from the deciding admin, with the invite token on approval.
*/

type RequestRow = Selectable<InviteRequestsTable>;

const requestLimit = rateLimiter(3, 24 * 60 * 60 * 1000);

function requestBody(message: string, links: string) {
	return [
		"Creator invite request:",
		"",
		message,
		...(links ? ["", "Profiles on other platforms:", links] : [])
	].join("\n");
}

/** the issued token while nobody has redeemed it */
async function unusedToken(row: RequestRow) {
	if (row.status !== "approved" || !row.invite_token) return null;
	const invite = await db.selectFrom("invites").select("used_by").where("token", "=", row.invite_token).executeTakeFirst();
	return invite && !invite.used_by ? row.invite_token : null;
}

async function toInviteRequest(row: RequestRow): Promise<InviteRequest> {
	const recipients = await db
		.selectFrom("messages")
		.select("recipient_id")
		.distinct()
		.where("request_id", "=", row.id)
		.execute();
	const admins = await usersById(recipients.map(r => r.recipient_id));
	return {
		id: row.id,
		status: row.status,
		message: row.body,
		links: row.links,
		createdAt: row.created_at,
		decidedAt: row.decided_at,
		token: await unusedToken(row),
		sentTo: Array.from(admins.values())
	};
}

export async function latestRequest(user: User) {
	const row = await db
		.selectFrom("invite_requests")
		.selectAll()
		.where("user_id", "=", user.id)
		.orderBy("created_at", "desc")
		.orderBy("id", "desc")
		.executeTakeFirst();
	return row ? await toInviteRequest(row) : null;
}

export async function createRequest(user: User, message: string, links: string) {
	if (user.is_creator) fail(409, "you are a creator already");
	if (!message) fail(400, "tell the admins a bit about yourself first");
	if (message.length > LIMITS.inviteRequest) fail(400, `the request is limited to ${LIMITS.inviteRequest} characters`);
	if (links.length > LIMITS.inviteLinks) fail(400, `the list of profiles is limited to ${LIMITS.inviteLinks} characters`);
	const pending = await db
		.selectFrom("invite_requests")
		.select("id")
		.where("user_id", "=", user.id)
		.where("status", "=", "pending")
		.executeTakeFirst();
	if (pending) fail(409, "your previous request is still waiting for an answer");

	const admins = await db
		.selectFrom("users")
		.select("id")
		.where("is_admin", "=", 1)
		.where("banned_at", "is", null)
		.where("id", "!=", user.id)
		.execute();
	if (admins.length === 0) fail(503, "there's nobody to send the request to yet");
	if (!requestLimit(user.id)) fail(429, "too many requests today");

	const id = await db.transaction().execute(async trx => {
		const { id } = await trx
			.insertInto("invite_requests")
			.values({ user_id: user.id, body: message, links, created_at: Date.now(), decided_at: null, decided_by: null, invite_token: null })
			.returning("id")
			.executeTakeFirstOrThrow();
		const body = requestBody(message, links);
		for (const admin of admins) await sendMessage(trx, user.id, admin.id, body, id);
		return id;
	});
	return await toInviteRequest(await db.selectFrom("invite_requests").selectAll().where("id", "=", id).executeTakeFirstOrThrow());
}

// ---- admin side ----

function adminQuery() {
	return db
		.selectFrom("invite_requests")
		.innerJoin("users", "users.id", "invite_requests.user_id")
		.selectAll("invite_requests")
		.select([
			"users.username", "users.icon", "users.cosmetics",
			"users.is_creator", "users.created_at as user_created_at"
		]);
}
type AdminRow = Awaited<ReturnType<ReturnType<typeof adminQuery>["executeTakeFirstOrThrow"]>>;

async function toAdminRequests(rows: AdminRow[]): Promise<AdminInviteRequest[]> {
	const deciders = await usersById(rows.map(r => r.decided_by).filter(id => id) as string[]);
	return await Promise.all(rows.map(async r => ({
		id: r.id,
		user: {
			...userRef({ id: r.user_id, username: r.username, icon: r.icon, cosmetics: r.cosmetics }),
			isCreator: Boolean(r.is_creator),
			createdAt: r.user_created_at
		},
		message: r.body,
		links: r.links,
		status: r.status,
		createdAt: r.created_at,
		decidedAt: r.decided_at,
		decidedBy: r.decided_by ? deciders.get(r.decided_by) ?? null : null,
		token: await unusedToken(r)
	})));
}

export async function listRequests(page: number) {
	const [{ total }, rows] = await Promise.all([
		db.selectFrom("invite_requests").select(sql<number>`count(*)`.as("total")).executeTakeFirstOrThrow(),
		adminQuery()
			.orderBy(sql`invite_requests.status = 'pending'`, "desc")
			.orderBy("invite_requests.created_at", "desc")
			.limit(PER_PAGE)
			.offset(page * PER_PAGE)
			.execute()
	]);
	return makePage(await toAdminRequests(rows), page, total);
}

export async function decideRequest(admin: User, id: number, approve: boolean, note: string) {
	if (note.length > LIMITS.message - 300) fail(400, `the note is limited to ${LIMITS.message - 300} characters`);
	const row = ensure(await adminQuery().where("invite_requests.id", "=", id).executeTakeFirst(), 404, "request not found");
	if (row.status !== "pending") fail(409, "this request has been answered already");

	const status: InviteRequestStatus = approve ? "approved" : "rejected";
	await db.transaction().execute(async trx => {
		// someone who became a creator meanwhile (another invite) needs no token
		const token = approve && !row.is_creator
			? (await issueInvites(1, `request #${id} from ${row.username}`, admin.id, trx))[0]
			: null;
		const updated = await trx
			.updateTable("invite_requests")
			.set({ status, decided_at: Date.now(), decided_by: admin.id, invite_token: token })
			.where("id", "=", id)
			.where("status", "=", "pending")
			.executeTakeFirst();
		// another admin answered in the meantime: the transaction rolls back, token included
		if (Number(updated.numUpdatedRows) !== 1) fail(409, "this request has been answered already");

		const reply = [
			!approve ? "Your creator request was declined." :
			token ? `Your creator request is approved! Your invite token: ${token}\nIt's filled in on your profile, in the characters tab: accept the terms there and redeem it.` :
			"Your creator request is approved, and you are a creator already.",
			...(note ? ["", note] : [])
		].join("\n");
		await sendMessage(trx, admin.id, row.user_id, reply);
	});
	const [result] = await toAdminRequests([await adminQuery().where("invite_requests.id", "=", id).executeTakeFirstOrThrow()]);
	return result;
}
