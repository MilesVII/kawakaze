import { sql } from "kysely";
import type { Cosmetics, Me, UserRef } from "@shared/api";
import { USERNAME_RE } from "@shared/api";
import { db } from "./db";
import type { User } from "./db/schema";
import { mediaUrl } from "./media";
import { parseJSON } from "./util";
import { unreadMessages } from "./messages";

export function userRef(u: Pick<User, "id" | "username" | "icon" | "cosmetics">): UserRef {
	return { id: u.id, username: u.username, icon: mediaUrl(u.icon), cosmetics: parseCosmetics(u.cosmetics) };
}

function parseCosmetics(raw: string | null): Cosmetics | null {
	if (!raw) return null;
	const parsed = parseJSON<unknown>(raw, null);
	return isCosmetics(parsed) ? parsed : null;
}

export function isCosmetics(v: unknown): v is Cosmetics {
	return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function profileUrl(username: string) {
	return `/u/${encodeURIComponent(username)}`;
}

export async function toMe(u: User): Promise<Me> {
	const unread = await db
		.selectFrom("notifications")
		.select(sql<number>`count(*)`.as("n"))
		.where("user_id", "=", u.id)
		.where("kind", "!=", "message")
		.where("read_at", "is", null)
		.executeTakeFirstOrThrow();
	const messages = await unreadMessages(u.id);
	return {
		...userRef(u),
		bio: u.bio,
		hiddenTags: parseJSON<string[]>(u.hidden_tags, []),
		isCreator: Boolean(u.is_creator),
		isAdmin: Boolean(u.is_admin),
		unread: unread.n,
		unreadMessages: messages,
		createdAt: u.created_at,
		termsAcceptedAt: u.terms_accepted_at
	};
}

/** Users by id, for resolving author lists and comment authors in one query */
export async function usersById(ids: Iterable<string>) {
	const unique = Array.from(new Set(ids));
	const map = new Map<string, UserRef>();
	if (unique.length === 0) return map;
	const rows = await db
		.selectFrom("users")
		.select(["id", "username", "icon", "cosmetics"])
		.where("id", "in", unique)
		.execute();
	for (const r of rows) map.set(r.id, userRef(r));
	return map;
}

export async function findUserByName(username: string) {
	return await db
		.selectFrom("users")
		.selectAll()
		.where("username", "=", username) // column is collate nocase
		.executeTakeFirst();
}

/** Provider login -> a free username matching USERNAME_RE */
export async function freeUsername(seed: string) {
	let base = seed.normalize("NFKD").replace(/[^a-zA-Z0-9_-]+/g, "").slice(0, 18);
	if (base.length < 3) base = `user${base}`;
	if (USERNAME_RE.test(base) && !(await findUserByName(base))) return base;
	for (let i = 0; i < 50; ++i) {
		const candidate = `${base}${Math.floor(Math.random() * 10_000)}`;
		if (!(await findUserByName(candidate))) return candidate;
	}
	return `user${crypto.randomUUID().slice(0, 8)}`;
}
