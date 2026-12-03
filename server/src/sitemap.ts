import { sql } from "kysely";
import { config } from "./config";
import { db } from "./db";
import { profileUrl } from "./users";

/*
Sitemap for search engines: the home page, the terms, every listed card and the page of everyone who authored one.
Crawlers fetch it rarely, so the list is built at most once an hour and kept in memory; a card published in between
shows up with the next rebuild. Past FILE_LIMIT links, /sitemap.xml becomes an index of /sitemap-1.xml,
/sitemap-2.xml, ... Cards are ordered by publication, so each one stays in the same file as more are added.
*/

/** the sitemap protocol allows 50,000 links per file */
const FILE_LIMIT = 50_000;
const TTL = 60 * 60 * 1000;

type Entry = { path: string, lastmod: number | null };

let cache: { entries: Entry[], builtAt: number } | null = null;

async function entries() {
	if (cache && Date.now() - cache.builtAt < TTL) return cache.entries;
	const cards = await db
		.selectFrom("scenarios")
		.select(["id", "updated_at"])
		.where("delisted_at", "is", null)
		.orderBy("published_at")
		.orderBy("id")
		.execute();
	// everyone named on a listed card, owners and fork authors alike, with their latest card's edit time;
	// one pass over the cards rather than a lookup per user
	const authors = await sql<{ username: string, updated_at: number }>`
		select users.username, max(a.updated_at) as updated_at
		from (
			select owner_id as id, updated_at from scenarios where delisted_at is null
			union all
			select json_each.value, scenarios.updated_at from scenarios, json_each(scenarios.authors)
			where scenarios.delisted_at is null
		) a
		join users on users.id = a.id
		where users.banned_at is null
		group by users.id
		order by users.created_at, users.id
	`.execute(db);
	const list: Entry[] = [
		{ path: "/", lastmod: null },
		{ path: "/terms", lastmod: null },
		...cards.map(c => ({ path: `/c/${c.id}`, lastmod: c.updated_at })),
		...authors.rows.map(u => ({ path: profileUrl(u.username), lastmod: u.updated_at }))
	];
	cache = { entries: list, builtAt: Date.now() };
	return list;
}

function xml(value: string) {
	return value
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&apos;");
}

function date(ms: number) {
	return new Date(ms).toISOString();
}

const HEAD = `<?xml version="1.0" encoding="UTF-8"?>\n`;
const NS = `xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"`;

function urlset(list: Entry[]) {
	const urls = list.map(e =>
		`<url><loc>${xml(config.publicUrl + e.path)}</loc>${e.lastmod ? `<lastmod>${date(e.lastmod)}</lastmod>` : ""}</url>`
	);
	return `${HEAD}<urlset ${NS}>\n${urls.join("\n")}\n</urlset>\n`;
}

/** /sitemap.xml: every link, or an index of the numbered files once they don't fit in one */
export async function sitemap() {
	const list = await entries();
	if (list.length <= FILE_LIMIT) return urlset(list);
	const files: string[] = [];
	for (let start = 0, n = 1; start < list.length; start += FILE_LIMIT, n++) {
		const part = list.slice(start, start + FILE_LIMIT);
		const lastmod = part.reduce((max, e) => Math.max(max, e.lastmod ?? 0), 0);
		files.push(`<sitemap><loc>${xml(`${config.publicUrl}/sitemap-${n}.xml`)}</loc>${lastmod ? `<lastmod>${date(lastmod)}</lastmod>` : ""}</sitemap>`);
	}
	return `${HEAD}<sitemapindex ${NS}>\n${files.join("\n")}\n</sitemapindex>\n`;
}

/** /sitemap-<n>.xml, counted from 1; null when there's no such file */
export async function sitemapFile(n: number) {
	const list = await entries();
	if (list.length <= FILE_LIMIT || n < 1) return null;
	const part = list.slice((n - 1) * FILE_LIMIT, n * FILE_LIMIT);
	return part.length ? urlset(part) : null;
}
