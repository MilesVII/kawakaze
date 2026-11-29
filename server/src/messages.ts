import { sql, type Kysely, type Transaction } from "kysely";
import { db } from "./db";
import type { Database } from "./db/schema";

/* Storing personal messages and counting unread ones; the API is in routes/messages.ts */

/** Stores a message and notifies its recipient; used by the invite requests too */
export async function sendMessage(
	trx: Kysely<Database> | Transaction<Database>,
	from: string,
	to: string,
	body: string,
	requestId: number | null = null
) {
	const now = Date.now();
	const { id } = await trx
		.insertInto("messages")
		.values({ sender_id: from, recipient_id: to, body, request_id: requestId, created_at: now })
		.returning("id")
		.executeTakeFirstOrThrow();
	await trx
		.insertInto("notifications")
		.values({ user_id: to, kind: "message", actor_id: from, scenario_id: null, comment_id: null, message_id: id, created_at: now, read_at: null })
		.execute();
	return id;
}

/** unread "message" notifications, overall or from each of `from` */
export async function unreadMessages(userId: string): Promise<number>;
export async function unreadMessages(userId: string, from: string[]): Promise<Map<string, number>>;
export async function unreadMessages(userId: string, from?: string[]) {
	let q = db
		.selectFrom("notifications")
		.where("user_id", "=", userId)
		.where("kind", "=", "message")
		.where("read_at", "is", null);
	if (!from) return (await q.select(sql<number>`count(*)`.as("n")).executeTakeFirstOrThrow()).n;
	if (from.length === 0) return new Map<string, number>();
	const rows = await q
		.where("actor_id", "in", from)
		.select(["actor_id", sql<number>`count(*)`.as("n")])
		.groupBy("actor_id")
		.execute();
	return new Map(rows.map(r => [r.actor_id!, r.n]));
}
