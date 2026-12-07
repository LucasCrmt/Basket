// The signed-in app's API: the shopping lists and who shares them, the aisles, profile, sessions, admin.

import { Hono } from "hono";
import { sql } from "./db.ts";
import { APP_VERSION, COOKING_URL, UPDATE_CHECK, oidc } from "./config.ts";
import { requireAdmin, requireUser, signOutEverywhere, type AppEnv } from "./auth.ts";
import { sha256 } from "./crypto.ts";
import { HttpError, bad, body, rateLimit, str } from "./http.ts";
import { RELEASES_URL, updateStatus } from "./updates.ts";
import { USERNAME, getUser, meView } from "./users.ts";
import {
  applyOps,
  createCategory,
  createList,
  deleteCategory,
  deleteList,
  forgetKnown,
  leaveAllLists,
  leaveList,
  listState,
  people,
  reorderCategories,
  updateCategory,
  updateList,
} from "./list.ts";

export const api = new Hono<AppEnv>();
api.use("*", requireUser);

// --- The list ---

/** The user's lists; `?rev=N` answers `{ unchanged: true }` when nothing changed since revision N. */
api.get("/list", async (c) => {
  const rev = Number(c.req.query("rev"));
  return c.json(await listState(c.get("user"), Number.isFinite(rev) && rev > 0 ? rev : undefined));
});

/** A batch of changes made in the app (possibly offline), applied in order; answers the new list. */
api.post("/list/ops", async (c) => c.json(await applyOps(c.get("user"), (await body(c)).ops)));

api.delete("/known/:listId/:key", async (c) => {
  await forgetKnown(c.get("user"), c.req.param("listId"), c.req.param("key"));
  return c.json({ ok: true });
});

// --- Lists ---

/** Who a list can be shared with. */
api.get("/people", async (c) => c.json(await people()));

api.post("/lists", async (c) => c.json({ id: await createList(c.get("user"), await body(c)) }));

api.patch("/lists/:id", async (c) => {
  await updateList(c.get("user"), c.req.param("id"), await body(c));
  return c.json({ ok: true });
});

api.delete("/lists/:id", async (c) => {
  await deleteList(c.get("user"), c.req.param("id"));
  return c.json({ ok: true });
});

api.post("/lists/:id/leave", async (c) => {
  await leaveList(c.get("user"), c.req.param("id"));
  return c.json({ ok: true });
});

// --- Aisles ---

api.post("/categories", async (c) => c.json({ id: await createCategory(await body(c)) }));

api.put("/categories/order", async (c) => {
  await reorderCategories((await body(c)).order);
  return c.json({ ok: true });
});

api.patch("/categories/:id", async (c) => {
  await updateCategory(c.req.param("id"), await body(c));
  return c.json({ ok: true });
});

api.delete("/categories/:id", async (c) => {
  await deleteCategory(c.req.param("id"));
  return c.json({ ok: true });
});

// --- Profile & preferences ---

/** Name and email from a request body, checked: for the profile and for admins. */
async function identityPatch(b: Record<string, unknown>, userId: string) {
  const patch: { name?: string; email?: string | null } = {};
  if (b.name !== undefined) patch.name = str(b.name, 100);
  if (b.email !== undefined) {
    const email = str(b.email, 255).toLowerCase();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw bad("That email doesn't look right");
    if (email) {
      const [taken] = await sql`SELECT 1 FROM users WHERE lower(email) = ${email} AND id <> ${userId}`;
      if (taken) throw new HttpError(409, "Another account uses that email");
    }
    patch.email = email || null;
  }
  return patch;
}

api.patch("/profile", async (c) => {
  const user = c.get("user");
  const b = await body(c);
  if (b.name === undefined && b.email === undefined) return c.json(meView(user));
  // The provider owns the identity of SSO accounts: only an admin changes it.
  if (user.oidcSub && !user.isAdmin) throw new HttpError(403, "Your name and email come from single sign-on. Ask an admin to change them.");
  const patch = await identityPatch(b, user.id);
  if (Object.keys(patch).length) await sql`UPDATE users SET ${sql(patch)} WHERE id = ${user.id}`;
  return c.json(meView((await getUser(user.id))!));
});

api.post("/profile/delete-account", async (c) => {
  const user = c.get("user");
  const b = await body(c);
  if (str(b.confirm) !== user.id) throw bad("Type your username to confirm");
  if (user.isAdmin) {
    const [{ count }] = await sql<{ count: number }[]>`SELECT count(*)::int AS count FROM users WHERE is_admin AND id <> ${user.id}`;
    if (count === 0) throw bad("You're the only admin. Make someone else an admin first.");
  }
  // Their shared lists go on with the other members (the items they added stay on them).
  await leaveAllLists(user);
  await sql`DELETE FROM users WHERE id = ${user.id}`;
  return c.json({ ok: true });
});

// --- Sessions ---

api.get("/sessions", async (c) => {
  const current = c.get("session").id;
  const rows = await sql<{ id: string; method: string; userAgent: string; ip: string; createdAt: Date; lastSeenAt: Date }[]>`
    SELECT id, method, user_agent, ip, created_at, last_seen_at FROM sessions
    WHERE user_id = ${c.get("user").id} AND expires_at > now()
    ORDER BY last_seen_at DESC`;
  // The id is the token's hash; hash it again so the page never sees anything a cookie could be checked against.
  return c.json(rows.map((r) => ({ ...r, id: sha256(r.id).slice(0, 24), current: r.id === current })));
});

api.delete("/sessions/:id", async (c) => {
  const user = c.get("user");
  const rows = await sql<{ id: string }[]>`SELECT id FROM sessions WHERE user_id = ${user.id}`;
  const target = rows.find((r) => sha256(r.id).slice(0, 24) === c.req.param("id"));
  if (target) await sql`DELETE FROM sessions WHERE id = ${target.id}`;
  return c.json({ ok: true });
});

api.post("/sessions/revoke-others", async (c) => {
  await signOutEverywhere(c.get("user").id, c.get("session").id);
  return c.json({ ok: true });
});

// --- Server ---

api.get("/server", (c) => c.json({ oidc: oidc ? { name: oidc.name } : null, version: APP_VERSION, cookingUrl: COOKING_URL }));

/** Whether a newer release is out. `?refresh=1` skips the cache (the "Check for updates" button). */
api.get("/updates", async (c) => {
  if (!UPDATE_CHECK) {
    return c.json({ current: APP_VERSION, latest: null, available: false, releasesUrl: RELEASES_URL, checkedAt: null, disabled: true });
  }
  const refresh = c.req.query("refresh") === "1";
  if (refresh) rateLimit(c, "update-check", 10, 60 * 60_000);
  return c.json(await updateStatus(refresh));
});

// --- Admin ---

const admin = new Hono<AppEnv>();
admin.use("*", requireAdmin);

admin.get("/users", async (c) =>
  c.json(
    await sql`
      SELECT u.id, u.name, u.email, u.is_admin, (u.oidc_sub IS NOT NULL) AS sso_linked, u.created_at, u.last_seen_at,
             (SELECT count(*)::int FROM items WHERE added_by = u.id) AS items
      FROM users u ORDER BY u.created_at`,
  ),
);

admin.post("/users", async (c) => {
  const b = await body(c);
  const id = str(b.username, 63);
  if (!USERNAME.test(id)) throw bad("Use letters, numbers, dots, dashes and underscores");
  const [taken] = await sql`SELECT 1 FROM users WHERE lower(id) = lower(${id})`;
  if (taken) throw new HttpError(409, "That username is taken");
  const identity = await identityPatch(b, id);
  await sql`
    INSERT INTO users (id, name, email, is_admin)
    VALUES (${id}, ${identity.name ?? ""}, ${identity.email ?? null}, ${b.isAdmin === true})`;
  return c.json({ ok: true });
});

admin.patch("/users/:id", async (c) => {
  const id = c.req.param("id");
  const b = await body(c);
  if (!(await getUser(id))) throw new HttpError(404, "No such user");
  if (typeof b.isAdmin === "boolean") {
    if (!b.isAdmin && id === c.get("user").id) throw bad("You can't remove your own admin rights");
    await sql`UPDATE users SET is_admin = ${b.isAdmin} WHERE id = ${id}`;
  }
  if (b.signOut === true) await signOutEverywhere(id);
  const identity = await identityPatch(b, id);
  if (Object.keys(identity).length) await sql`UPDATE users SET ${sql(identity)} WHERE id = ${id}`;
  return c.json({ ok: true });
});

admin.delete("/users/:id", async (c) => {
  const id = c.req.param("id");
  if (id === c.get("user").id) throw bad("Delete your own account from Settings → Profile");
  const user = await getUser(id);
  if (user) await leaveAllLists(user);
  await sql`DELETE FROM users WHERE id = ${id}`;
  return c.json({ ok: true });
});

api.route("/admin", admin);
