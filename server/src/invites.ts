import type { Kysely, Transaction } from "kysely";
import { db } from "./db";
import type { Database } from "./db/schema";
import { randomToken } from "./util";

/** new invite tokens; used by the admin dashboard, the CLI and approved invite requests */
export async function issueInvites(
	count: number,
	note: string,
	createdBy: string | null,
	executor: Kysely<Database> | Transaction<Database> = db
) {
	const now = Date.now();
	const tokens = Array.from({ length: count }, () => `kawa-${randomToken(12)}`);
	await executor
		.insertInto("invites")
		.values(tokens.map(token => ({ token, note, created_at: now, created_by: createdBy, used_by: null, used_at: null })))
		.execute();
	return tokens;
}
