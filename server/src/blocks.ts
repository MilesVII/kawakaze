import { db } from "./db";
import type { User } from "./db/schema";
import { fail } from "./util";

/*
Blocking another user: neither of the two can write to the other, the blocker gets no notifications from the
blocked user, and the blocked user's comments show up collapsed for the blocker. The API is in routes/me.ts.
Admins can't be blocked and can write to anyone, so moderation can always reach a user (an admin can still block
someone). Invite requests and their answers go through regardless.
*/

export const BLOCK_LIMIT = 1000;

/** ids among `ids` that `viewer` blocked */
export async function blockedAmong(viewer: string, ids: Iterable<string>) {
	const unique = Array.from(new Set(ids));
	if (unique.length === 0) return new Set<string>();
	const rows = await db
		.selectFrom("blocks")
		.select("blocked_id")
		.where("blocker_id", "=", viewer)
		.where("blocked_id", "in", unique)
		.execute();
	return new Set(rows.map(r => r.blocked_id));
}

/** ids among `ids` that blocked `actor`, the ones who don't want notifications from them */
export async function blockersAmong(actor: string, ids: Iterable<string>) {
	const unique = Array.from(new Set(ids));
	if (unique.length === 0) return new Set<string>();
	const rows = await db
		.selectFrom("blocks")
		.select("blocker_id")
		.where("blocked_id", "=", actor)
		.where("blocker_id", "in", unique)
		.execute();
	return new Set(rows.map(r => r.blocker_id));
}

/** whether `me` blocked `other` and whether `other` blocked `me` */
export async function blockState(me: string, other: string) {
	const rows = await db
		.selectFrom("blocks")
		.select("blocker_id")
		.where(eb => eb.or([
			eb.and([eb("blocker_id", "=", me), eb("blocked_id", "=", other)]),
			eb.and([eb("blocker_id", "=", other), eb("blocked_id", "=", me)])
		]))
		.execute();
	return {
		blocking: rows.some(r => r.blocker_id === me),
		blockedBy: rows.some(r => r.blocker_id === other)
	};
}

/** why `me` can't write to `other`, or null when they can */
export async function cantWrite(me: User, other: User) {
	// admins reach everyone
	if (me.is_admin) return null;
	const { blocking, blockedBy } = await blockState(me.id, other.id);
	if (blocking) return "you blocked this user; unblock them to write";
	if (blockedBy) return "this user doesn't accept your messages";
	return null;
}

export async function block(me: User, other: User) {
	if (other.id === me.id) fail(400, "that's you");
	if (other.is_admin) fail(400, "admins can't be blocked");
	const count = await db
		.selectFrom("blocks")
		.select(eb => eb.fn.countAll<number>().as("n"))
		.where("blocker_id", "=", me.id)
		.executeTakeFirstOrThrow();
	if (count.n >= BLOCK_LIMIT) fail(400, `you can block up to ${BLOCK_LIMIT} users`);

	await db.transaction().execute(async trx => {
		await trx
			.insertInto("blocks")
			.values({ blocker_id: me.id, blocked_id: other.id, created_at: Date.now() })
			.onConflict(oc => oc.doNothing())
			.execute();
		// what they already sent stops counting as unread
		await trx
			.updateTable("notifications")
			.set({ read_at: Date.now() })
			.where("user_id", "=", me.id)
			.where("actor_id", "=", other.id)
			.where("read_at", "is", null)
			.execute();
	});
}

export async function unblock(me: User, other: User) {
	await db.deleteFrom("blocks").where("blocker_id", "=", me.id).where("blocked_id", "=", other.id).execute();
}
