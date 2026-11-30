import type { PublicUser } from "@shared/api";
import { account, api } from "@root/api";
import { getRoute, navigate, onRoute } from "@root/router";
import { placeholder, renderMD, updateTitle } from "@root/utils";
import { makeKawaCardView } from "@views/kawa-card";
import { onHiddenTagsChange } from "./catalog";
import { usernameCosmetics } from "@views/user-cosmetics";
import { messagesLink, toggleBlock } from "./messages";

/* Public user page: /u/:username */

let shown: PublicUser | null = null;

export function userPageUnit() {
	document.querySelector<HTMLButtonElement>("#up-back")!.addEventListener("click", () => {
		if (history.length > 1) history.back();
		else navigate("/");
	});
	onRoute(() => {
		if (getRoute()[0] === "u") load();
	});
	onHiddenTagsChange(() => {
		if (getRoute()[0] === "u" && shown) render(shown);
	});
	document.querySelector<HTMLButtonElement>("#up-block")!.addEventListener("click", async () => {
		if (!shown) return;
		const user = shown;
		const blocked = await toggleBlock(user.user.username, user.blocked);
		if (blocked === null) return;
		user.blocked = blocked;
		if (shown === user) updateMessageLink();
	});
	account.listen(updateMessageLink);
	// the signed-in user changed: whether they blocked this user changes too (the first call is the initial sign-in state)
	let identityKnown = false;
	account.listenIdentity(() => {
		if (!identityKnown) return void (identityKnown = true);
		shown = null;
		if (getRoute()[0] === "u") load();
	});
	if (getRoute()[0] === "u") load();
}

async function load() {
	const name = getRoute()[1];
	const status  = document.querySelector<HTMLElement>("#up-status")!;
	const content = document.querySelector<HTMLElement>("#up-content")!;
	if (!name) return;
	if (shown && shown.user.username.toLowerCase() === name.toLowerCase()) {
		updateTitle(shown.user.username);
		return;
	}

	shown = null;
	updateMessageLink();
	content.hidden = true;
	status.hidden = false;
	status.textContent = "Loading...";
	const r = await api<PublicUser>("GET", `/api/users/${encodeURIComponent(name)}`);
	if (getRoute()[1] !== name) return;
	if (!r.success) {
		status.textContent = r.error;
		return;
	}
	shown = r.value;
	status.hidden = true;
	content.hidden = false;
	render(r.value);
}

/** signed-in users can write to anyone but themselves and block anyone but themselves and admins */
function updateMessageLink() {
	const link  = document.querySelector<HTMLAnchorElement>("#up-message")!;
	const block = document.querySelector<HTMLButtonElement>("#up-block")!;
	const me = account.get();
	const other = !!shown && !!me && me.id !== shown.user.id;
	link.hidden = !other || !!shown?.blocked;
	block.hidden = !other || (!!shown?.user.isAdmin && !shown.blocked);
	block.textContent = shown?.blocked ? "unblock" : "block";
	if (shown) link.href = messagesLink(shown.user.username);
}

function render({ user, scenarios }: PublicUser) {
	updateTitle(user.username);
	updateMessageLink();
	document.querySelector<HTMLImageElement>("#up-icon")!.src = placeholder(user.icon);
	const name = document.querySelector<HTMLElement>("#up-name")!;
	name.textContent = user.username;
	const cosmetics = usernameCosmetics(user);
	if (cosmetics) name.append(cosmetics.badge);
	document.querySelector<HTMLElement>("#up-meta")!.textContent = [
		user.isCreator ? "creator" : null,
		`joined ${new Date(user.createdAt).toLocaleDateString()}`
	].filter(t => t).join(" · ");
	document.querySelector<HTMLElement>("#up-bio")!.innerHTML = renderMD(user.bio || "");
	document.querySelector<HTMLElement>("#up-cards-label")!.hidden = scenarios.length === 0;
	document.querySelector<HTMLElement>("#up-cards")!.replaceChildren(...scenarios.map(s => makeKawaCardView(s, {
		tag: tag => navigate(`/?tag=${encodeURIComponent(tag)}`)
	})));
}

/** drop the cached page after the signed-in user edits their own profile */
export function forgetUserPage() {
	shown = null;
}
