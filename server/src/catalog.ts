import { sql, type Kysely } from "kysely";
import type {
	Credit,
	KawaScenarioCard,
	Page,
	ScenarioListItem,
	ScenarioMeta,
	ScenarioSort,
	SearchField,
	SiteStats,
	UserRef,
	Vote
} from "@shared/api";
import { DEFAULT_SEARCH_FIELDS, LIMITS, PER_PAGE } from "@shared/api";
import { config } from "./config";
import { db, foreignDataVersion } from "./db";
import type { Database, ScenarioRow } from "./db/schema";
import { mediaUrl, readPictureBase64 } from "./media";
import { tagIndex } from "./tags";
import { profileUrl, usersById } from "./users";
import { fail, makePage, parseJSON } from "./util";

/*
Scenario catalog: listing, search, serialization and the search index.
Stored card JSON keeps pictures as media hashes and has no author fields; both are resolved when served,
so username changes and host changes propagate without rewriting rows.
*/

const SORT_COLUMN = {
	updated:   "updated_at",
	published: "published_at",
	score:     "score"
} as const;
const FTS_COLUMN: Record<SearchField, string> = {
	title:       "title",
	description: "description",
	tags:        "tags",
	character:   "character",
	authors:     "authors",
	definition:  "definition",
	openings:    "openings"
};
export const SEARCH_FIELDS = Object.keys(FTS_COLUMN) as SearchField[];

// ---- homepage cache ----

let homeCache: Page<ScenarioListItem> | null = null;
let statsCache: SiteStats | null = null;
/** every mutation that can change the listing or the counters goes through here */
export function invalidateHome() {
	homeCache = null;
	statsCache = null;
}
// writes from other processes (cli retag) skip invalidateHome; sqlite's data version tells about them
let cachedVersion = foreignDataVersion();
function dropIfChangedElsewhere() {
	const version = foreignDataVersion();
	if (version === cachedVersion) return;
	cachedVersion = version;
	invalidateHome();
}
export async function homePage() {
	dropIfChangedElsewhere();
	if (!homeCache) homeCache = await listScenarios({ sort: "updated", page: 0, query: "", fields: DEFAULT_SEARCH_FIELDS, tag: null });
	return homeCache;
}
export async function siteStats(): Promise<SiteStats> {
	dropIfChangedElsewhere();
	if (statsCache) return statsCache;
	const count = (q: { executeTakeFirstOrThrow: () => Promise<{ n: number }> }) => q.executeTakeFirstOrThrow().then(r => r.n);
	const n = sql<number>`count(*)`.as("n");
	const [scenarios, creators, comments] = await Promise.all([
		count(db.selectFrom("scenarios").select(n).where("delisted_at", "is", null)),
		count(db.selectFrom("users").select(n).where("is_creator", "=", 1)),
		count(db.selectFrom("comments").select(n))
	]);
	statsCache = { scenarios, creators, comments };
	return statsCache;
}

// ---- serialization ----

export function rowAuthors(row: Pick<ScenarioRow, "authors">) {
	return parseJSON<string[]>(row.authors, []);
}

/** how scenarios.credits keeps an original author: a Kawakaze user by id, so renames show, or a name and a link */
export type StoredCredit = { user: string } | { name: string, url: string | null };

export function rowCredits(row: Pick<ScenarioRow, "credits">) {
	return parseJSON<StoredCredit[]>(row.credits, []);
}

/** the users a row names, as authors or as credited original authors */
function rowUserIds(row: Pick<ScenarioRow, "authors" | "credits">) {
	return [...rowAuthors(row), ...rowCredits(row).flatMap(c => "user" in c ? [c.user] : [])];
}

export async function authorsFor(rows: Pick<ScenarioRow, "authors" | "credits">[], extra: string[] = []) {
	return await usersById([...rows.flatMap(rowUserIds), ...extra]);
}

/** credited users who are gone (deleted, or not found for any other reason) drop out */
function toCredits(row: Pick<ScenarioRow, "credits">, users: Map<string, UserRef>): Credit[] {
	return rowCredits(row).flatMap((c): Credit[] => {
		if (!("user" in c)) return [{ name: c.name, url: c.url, user: null }];
		const user = users.get(c.user);
		return user ? [{ name: user.username, url: null, user }] : [];
	});
}

function safeUrl(raw: unknown) {
	if (typeof raw !== "string" || raw.length > LIMITS.creditUrl) return null;
	try {
		const url = new URL(raw.trim());
		return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
	} catch {
		return null;
	}
}

/**
 * Original authors from a publish request (see cardCredits). Users are taken by `userId` while their account is
 * active; otherwise an entry is kept as a plain name. Links that aren't http(s) are dropped, keeping the name.
 */
export async function parseCredits(list: unknown[]): Promise<StoredCredit[]> {
	if (list.length > LIMITS.credits) fail(400, `at most ${LIMITS.credits} original authors`);
	const entries = list.filter((c): c is Record<string, unknown> => !!c && typeof c === "object");
	const ids = entries.map(c => c.userId).filter((id): id is string => typeof id === "string");
	const active = new Set(ids.length === 0 ? [] : (await db
		.selectFrom("users")
		.select("id")
		.where("id", "in", ids)
		.where("banned_at", "is", null)
		.execute()).map(u => u.id));

	const credits: StoredCredit[] = [];
	const seen = new Set<string>();
	for (const c of entries) {
		const id = typeof c.userId === "string" && active.has(c.userId) ? c.userId : null;
		const name = typeof c.name === "string" ? c.name.replace(/\s+/g, " ").trim() : "";
		if (!id && !name) continue;
		if (name.length > LIMITS.creditName) fail(400, "an original author's name is too long");
		const credit: StoredCredit = id ? { user: id } : { name, url: safeUrl(c.url) };
		const key = JSON.stringify(credit);
		if (seen.has(key)) continue;
		seen.add(key);
		credits.push(credit);
	}
	return credits;
}

export function toListItem(row: ScenarioRow, users: Map<string, UserRef>): ScenarioListItem {
	return {
		id: row.id,
		title: row.title,
		snippet: row.snippet,
		tags: parseJSON<string[]>(row.tags, []),
		picture: mediaUrl(row.card_picture),
		characterName: row.character_name,
		tokenCount: row.token_count,
		authors: rowAuthors(row).map(id => users.get(id)).filter(u => u) as UserRef[],
		credits: toCredits(row, users),
		score: row.score,
		commentCount: row.comment_count,
		publishedAt: row.published_at,
		updatedAt: row.updated_at
	};
}

export function toMeta(row: ScenarioRow, users: Map<string, UserRef>, myVote: Vote): ScenarioMeta {
	return {
		...toListItem(row, users),
		ownerId: row.owner_id,
		parentId: row.parent_id,
		delisted: row.delisted_at !== null,
		delistNote: row.delisted_at ? row.delist_note : null,
		myVote
	};
}

/** Full Ägir-compatible card as served to clients */
export async function toCard(row: ScenarioRow, users: Map<string, UserRef>, inline = false): Promise<KawaScenarioCard> {
	const card = parseJSON<KawaScenarioCard>(row.data, null as any);
	const authors = rowAuthors(row).map(id => users.get(id)).filter(u => u) as UserRef[];
	const owner = users.get(row.owner_id);
	const absolute = (path: string) => `${config.publicUrl}${path}`;

	card.id = row.id;
	card.lastUpdate = row.updated_at;
	card.card.picture = inline ? await readPictureBase64(row.card_picture) : mediaUrl(row.card_picture);
	card.chat.picture = inline ? await readPictureBase64(row.chat_picture) : mediaUrl(row.chat_picture);
	card.card.author = owner
		? { name: owner.username, url: absolute(profileUrl(owner.username)) }
		: null;
	card["kawa-authors"] = authors.map(a => ({ name: a.username, url: absolute(profileUrl(a.username)) }));
	card["kawa-credits"] = toCredits(row, users).map(c => c.user
		? { name: c.user.username, url: absolute(profileUrl(c.user.username)), userId: c.user.id }
		: { name: c.name, url: c.url });
	return card;
}

// ---- listing & search ----

export type ListOptions = {
	sort: ScenarioSort,
	page: number,
	query: string,
	fields: SearchField[],
	tag: string | null
};

/** User input -> FTS5 match expression: every word must match as a prefix within the picked columns */
function ftsExpression(query: string, fields: SearchField[]) {
	const terms = query
		.split(/\s+/)
		.map(t => t.replace(/["*^:(){}]/g, "").trim())
		.filter(t => t)
		.slice(0, 16)
		.map(t => `"${t}"*`);
	if (terms.length === 0) return null;
	const columns = (fields.length ? fields : DEFAULT_SEARCH_FIELDS).map(f => FTS_COLUMN[f]).join(" ");
	return `{${columns}} : (${terms.join(" ")})`;
}

export async function listScenarios(o: ListOptions): Promise<Page<ScenarioListItem>> {
	const match = o.query ? ftsExpression(o.query, o.fields) : null;
	let base = db.selectFrom("scenarios").where("delisted_at", "is", null);
	if (match)
		base = base.where(sql<boolean>`scenarios.id in (select id from scenarios_fts where scenarios_fts match ${match})`);
	if (o.tag) {
		// the tag, its aliases and everything under it: filtering by "violence" finds cards tagged "gore"
		const names = [...tagIndex.spellings(o.tag)];
		if (names.length)
			base = base.where(sql<boolean>`exists (select 1 from json_each(scenarios.tags) where lower(json_each.value) in (${sql.join(names)}))`);
	}

	const [{ total }, rows] = await Promise.all([
		base.select(sql<number>`count(*)`.as("total")).executeTakeFirstOrThrow(),
		base
			.selectAll()
			.orderBy(SORT_COLUMN[o.sort], "desc")
			.orderBy("updated_at", "desc")
			.limit(PER_PAGE)
			.offset(o.page * PER_PAGE)
			.execute()
	]);
	const users = await authorsFor(rows);
	return makePage(rows.map(r => toListItem(r, users)), o.page, total);
}

// ---- search index ----

type Trx = Kysely<Database>;

export async function indexScenario(trx: Trx, row: Pick<ScenarioRow, "id" | "data" | "authors" | "credits" | "delisted_at">) {
	await unindexScenario(trx, row.id);
	if (row.delisted_at) return;

	const card = parseJSON<KawaScenarioCard | null>(row.data, null);
	if (!card) return;
	const ids = rowUserIds(row);
	const users = new Map((await trx
		.selectFrom("users")
		.select(["id", "username"])
		.where("id", "in", ids.length ? ids : [""])
		.execute()).map(u => [u.id, u.username]));
	// the authors field finds original authors too, by their name here or elsewhere
	const names = [
		...rowAuthors(row).map(id => users.get(id)),
		...rowCredits(row).map(c => "user" in c ? users.get(c.user) : c.name)
	].filter(n => n);
	await sql`insert into scenarios_fts (id, title, description, tags, character, authors, definition, openings)
		values (
			${row.id},
			${card.card.title},
			${card.card.description},
			${tagIndex.searchText(card.card.tags)},
			${card.chat.name},
			${Array.from(new Set(names)).join(" ")},
			${card.chat.definition},
			${card.chat.initials.join("\n")}
		)`.execute(trx);
}

export async function unindexScenario(trx: Trx, id: string) {
	await sql`delete from scenarios_fts where id = ${id}`.execute(trx);
}

export type RetagChange = { id: string, title: string, from: string[], to: string[] };
/**
 * Runs every stored card's tags (delisted ones too) through the current vocabulary, as publishing does:
 * aliases become main names, duplicates go. Updates the tags column and the card data, leaving `updated_at`
 * and the card's `lastUpdate` alone, and refreshes every card's search index entry, which carries labels and aliases.
 * With `dryRun` it only reports. A running server notices through foreignDataVersion.
 */
export async function retagScenarios(dryRun: boolean) {
	const rows = await db.selectFrom("scenarios").select(["id", "title", "tags", "data", "authors", "credits", "delisted_at"]).execute();
	const changes: (RetagChange & { row: typeof rows[number], card: KawaScenarioCard })[] = [];
	for (const row of rows) {
		const card = parseJSON<KawaScenarioCard | null>(row.data, null);
		const from = card?.card?.tags ?? parseJSON<string[]>(row.tags, []);
		const to = tagIndex.canonicalize(from);
		const column = parseJSON<string[]>(row.tags, []);
		if (!card || (sameTags(from, to) && sameTags(column, to))) continue;
		changes.push({ id: row.id, title: row.title, from, to, row, card });
	}
	if (!dryRun) {
		await db.transaction().execute(async trx => {
			const changed = new Map(changes.map(c => [c.id, c]));
			for (const row of rows) {
				const change = changed.get(row.id);
				if (!change) {
					// label and alias edits change what a card is found by, even when its tags stay
					await indexScenario(trx, row);
					continue;
				}
				change.card.card.tags = change.to;
				const data = JSON.stringify(change.card);
				await trx.updateTable("scenarios").set({ tags: JSON.stringify(change.to), data }).where("id", "=", row.id).execute();
				await indexScenario(trx, { ...row, data });
			}
		});
	}
	return { checked: rows.length, changes: changes.map(({ id, title, from, to }) => ({ id, title, from, to })) };
}
function sameTags(a: string[], b: string[]) {
	return a.length === b.length && a.every((t, i) => t === b[i]);
}

/** After a rename: refresh the index rows that mention the user as an author or an original author */
export async function reindexAuthor(userId: string) {
	const rows = await db
		.selectFrom("scenarios")
		.select(["id", "data", "authors", "credits", "delisted_at"])
		.where(eb => eb.or([
			sql<boolean>`exists (select 1 from json_each(scenarios.authors) where json_each.value = ${userId})`,
			sql<boolean>`exists (select 1 from json_each(scenarios.credits) where json_each.value ->> 'user' = ${userId})`
		]))
		.execute();
	await db.transaction().execute(async trx => {
		for (const row of rows) await indexScenario(trx, row);
	});
	invalidateHome();
}
