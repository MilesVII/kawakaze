import { Hono } from "hono";
import { sql } from "kysely";
import type { Conversation, InviteRequestStatus, MailMessage, Thread } from "@shared/api";
import { LIMITS, PER_PAGE } from "@shared/api";
import { requireUser, type AppEnv } from "../auth";
import { blockState, cantWrite } from "../blocks";
import { db } from "../db";
import type { User } from "../db/schema";
import { sendMessage, unreadMessages } from "../messages";
import { rateLimiter } from "../ratelimit";
import { findUserByName, userRef, usersById } from "../users";
import { ensure, fail, isString, makePage, pageParam, readJSON } from "../util";

/* Personal messages, see shared/api.ts. Unread state lives in the recipient's "message" notifications. */

export const messageRoutes = new Hono<AppEnv>();

const sendLimit = rateLimiter(30, 10 * 60 * 1000);

function messagesQuery() {
	return db
		.selectFrom("messages")
		.leftJoin("invite_requests", "invite_requests.id", "messages.request_id")
		.select([
			"messages.id",
			"messages.sender_id",
			"messages.recipient_id",
			"messages.body",
			"messages.request_id",
			"messages.created_at",
			"invite_requests.status as request_status"
		]);
}
type MessageRow = Awaited<ReturnType<ReturnType<typeof messagesQuery>["executeTakeFirstOrThrow"]>>;

async function toMailMessages(rows: MessageRow[], viewer: User): Promise<MailMessage[]> {
	const users = await usersById(rows.map(r => r.sender_id));
	return rows.map(r => ({
		id: r.id,
		author: users.get(r.sender_id) ?? { id: r.sender_id, username: "deleted", icon: null, cosmetics: null },
		body: r.body,
		createdAt: r.created_at,
		mine: r.sender_id === viewer.id,
		canDelete: r.sender_id === viewer.id || Boolean(viewer.is_admin),
		request: r.request_id !== null && r.request_status
			? { id: r.request_id, status: r.request_status as InviteRequestStatus }
			: null
	}));
}

async function counterpart(username: string, me: User) {
	const other = ensure(await findUserByName(username), 404, "user not found");
	if (other.banned_at) fail(404, "user not found");
	if (other.id === me.id) fail(400, "that's you");
	return other;
}

messageRoutes.get("/", async c => {
	const me = requireUser(c);
	const page = pageParam(c);
	const other = sql<string>`case when sender_id = ${me.id} then recipient_id else sender_id end`;
	const mine = sql<boolean>`(sender_id = ${me.id} or recipient_id = ${me.id})`;

	const [{ total }, latest] = await Promise.all([
		db.selectFrom("messages").select(sql<number>`count(distinct ${other})`.as("total")).where(mine).executeTakeFirstOrThrow(),
		db
			.selectFrom("messages")
			.select([other.as("other"), sql<number>`max(id)`.as("last_id")])
			.where(mine)
			.groupBy(sql`other`)
			.orderBy(sql`last_id`, "desc")
			.limit(PER_PAGE)
			.offset(page * PER_PAGE)
			.execute()
	]);
	const ids = latest.map(l => l.last_id);
	const rows = ids.length ? await messagesQuery().where("messages.id", "in", ids).execute() : [];
	const messages = new Map((await toMailMessages(rows, me)).map(m => [m.id, m]));
	const others = latest.map(l => l.other);
	const [users, unread] = await Promise.all([usersById(others), unreadMessages(me.id, others)]);

	const items: Conversation[] = latest
		.filter(l => users.has(l.other) && messages.has(l.last_id))
		.map(l => ({
			with: users.get(l.other)!,
			last: messages.get(l.last_id)!,
			unread: unread.get(l.other) ?? 0
		}));
	return c.json(makePage(items, page, total));
});

messageRoutes.get("/with/:username", async c => {
	const me = requireUser(c);
	const other = await counterpart(c.req.param("username"), me);
	const page = pageParam(c);
	const between = sql<boolean>`((messages.sender_id = ${me.id} and messages.recipient_id = ${other.id})
		or (messages.sender_id = ${other.id} and messages.recipient_id = ${me.id}))`;

	const [{ total }, rows] = await Promise.all([
		db.selectFrom("messages").select(sql<number>`count(*)`.as("total")).where(between).executeTakeFirstOrThrow(),
		messagesQuery()
			.where(between)
			.orderBy("messages.created_at", "desc")
			.orderBy("messages.id", "desc")
			.limit(PER_PAGE)
			.offset(page * PER_PAGE)
			.execute()
	]);
	await db
		.updateTable("notifications")
		.set({ read_at: Date.now() })
		.where("user_id", "=", me.id)
		.where("kind", "=", "message")
		.where("actor_id", "=", other.id)
		.where("read_at", "is", null)
		.execute();

	const thread: Thread = {
		with: userRef(other),
		messages: makePage(await toMailMessages(rows, me), page, total),
		blocked: (await blockState(me.id, other.id)).blocking,
		cantWrite: await cantWrite(me, other)
	};
	return c.json(thread);
});

messageRoutes.post("/with/:username", async c => {
	const me = requireUser(c);
	const other = await counterpart(c.req.param("username"), me);
	const payload = await readJSON(c);
	const body: string = isString(payload?.body) ? payload.body.trim() : "";
	if (!body) fail(400, "message is empty");
	if (body.length > LIMITS.message) fail(400, `messages are limited to ${LIMITS.message} characters`);
	const refused = await cantWrite(me, other);
	if (refused) fail(403, refused);
	if (!sendLimit(me.id)) fail(429, "slow down");

	const id = await sendMessage(db, me.id, other.id, body);
	const row = await messagesQuery().where("messages.id", "=", id).executeTakeFirstOrThrow();
	const [message] = await toMailMessages([row], me);
	return c.json(message);
});

messageRoutes.delete("/:id", async c => {
	const me = requireUser(c);
	const id = parseInt(c.req.param("id"), 10);
	const row = ensure(
		await db.selectFrom("messages").select(["id", "sender_id"]).where("id", "=", id).executeTakeFirst(),
		404, "message not found"
	);
	if (row.sender_id !== me.id && !me.is_admin) fail(403, "can't delete this message");
	await db.deleteFrom("messages").where("id", "=", id).execute();
	return c.json({ ok: true });
});
