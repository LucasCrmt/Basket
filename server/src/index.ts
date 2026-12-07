// Basket server: the web app (an installable PWA) and its API.

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { secureHeaders } from "hono/secure-headers";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { COOKING_URL, DEV_LOGIN_USER, DIST_DIR, PORT, PUBLIC_URL, oidc } from "./config.ts";
import { migrate, sql } from "./db.ts";
import { api } from "./api.ts";
import { seedCategories } from "./list.ts";
import { authRoutes, sameOrigin } from "./auth.ts";
import { HttpError } from "./http.ts";

await migrate();
await seedCategories();

const indexPath = resolve(DIST_DIR, "index.html");
const indexHtml = existsSync(indexPath) ? readFileSync(indexPath, "utf8") : null;
// index.html applies the theme in a tiny inline script before the bundle loads (no flash of the
// wrong theme). The policy allows exactly that script, by hash.
const inlineScripts = [...(indexHtml ?? "").matchAll(/<script>([\s\S]*?)<\/script>/g)].map(
  (m) => `'sha256-${createHash("sha256").update(m[1]).digest("base64")}'`,
);

const app = new Hono();

app.onError((err, c) => {
  if (err instanceof HttpError) return c.json({ error: err.message, code: err.code }, err.status);
  console.error(err);
  return c.json({ error: "Internal error" }, 500);
});

app.use(
  "*",
  secureHeaders({
    contentSecurityPolicy: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", ...inlineScripts],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", "data:", "blob:"],
      manifestSrc: ["'self'"],
      workerSrc: ["'self'"],
      // prefs.bayfield.dev: the preferences shared with the other apps.
      connectSrc: ["'self'", "https://prefs.bayfield.dev"],
      frameAncestors: ["'none'"],
      formAction: ["'self'"],
      baseUri: ["'self'"],
    },
    referrerPolicy: "strict-origin-when-cross-origin",
    // No isolation from the page that opened it: Cooking opens Basket in a tab named "basket" and,
    // the next time ingredients are exported, finds that same tab again and brings it forward.
    crossOriginOpenerPolicy: false,
  }),
);
app.use("/api/*", bodyLimit({ maxSize: 1024 * 1024, onError: (c) => c.json({ error: "Request too large" }, 413) }));
app.use("/api/*", sameOrigin);

app.get("/api/health", async (c) => {
  await sql`SELECT 1`;
  return c.json({ ok: true });
});

app.route("/api/auth", authRoutes);
app.route("/api/app", api);
app.all("/api/*", (c) => c.json({ error: "Not found" }, 404));


if (indexHtml) {
  const index = indexHtml;
  app.use("/assets/*", async (c, next) => {
    await next();
    c.header("Cache-Control", "public, max-age=31536000, immutable");
  });
  // The service worker and manifest must never be cached, or the installed app wouldn't see updates.
  app.use("/sw.js", async (c, next) => {
    await next();
    c.header("Cache-Control", "no-cache");
  });
  app.get("/manifest.webmanifest", (c) => {
    c.header("Cache-Control", "no-cache");
    return c.body(readFileSync(resolve(DIST_DIR, "manifest.webmanifest")), 200, { "Content-Type": "application/manifest+json" });
  });
  // The page itself is always checked again: it names the bundle of the version deployed.
  app.get("/", (c) => {
    c.header("Cache-Control", "no-cache");
    return c.html(index);
  });
  app.use("/*", serveStatic({ root: relative(process.cwd(), DIST_DIR) }));
  app.get("*", (c) => {
    c.header("Cache-Control", "no-cache");
    return c.html(index);
  });
} else {
  console.warn(`No web build at ${DIST_DIR}; only the API is served. Run \`npm run build\` in the project root.`);
}

// Expired sessions and sign-in attempts, once an hour.
setInterval(
  () => {
    void sql`DELETE FROM sessions WHERE expires_at < now()`.catch(() => {});
    void sql`DELETE FROM oidc_states WHERE expires_at < now()`.catch(() => {});
  },
  60 * 60_000,
);

serve({ fetch: app.fetch, port: PORT }, ({ port }) => {
  console.log(`Basket on http://localhost:${port} (public URL ${PUBLIC_URL})`);
  console.log(`  sign-in: ${[oidc && `SSO (${oidc.name})`, DEV_LOGIN_USER && `development sign-in as ${DEV_LOGIN_USER}`].filter(Boolean).join(", ")}`);
  console.log(`  Cooking: ${COOKING_URL ?? "not set (COOKING_URL)"}`);
});
