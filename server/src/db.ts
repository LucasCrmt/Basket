// PostgreSQL connection and schema migrations.
//
// Columns are snake_case in the database and camelCase in JS (postgres.camel transform).
// One shopping list for the whole household: everyone who signs in sees and ticks the same items.

import postgres from "postgres";
import { DATABASE_URL } from "./config.ts";

export const sql = postgres(DATABASE_URL, {
  max: Number(process.env.DATABASE_POOL_MAX ?? 10),
  // Close idle connections: each one is a Postgres process holding several MB.
  idle_timeout: 60,
  onnotice: () => {},
  transform: postgres.camel,
});

export type Sql = typeof sql;

const MIGRATIONS: string[] = [
  /* 1: initial schema */ `
  CREATE TABLE users (
    id text PRIMARY KEY,
    name text NOT NULL DEFAULT '',
    email text UNIQUE,
    oidc_sub text UNIQUE,
    is_admin boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    last_seen_at timestamptz
  );

  CREATE TABLE sessions (
    id text PRIMARY KEY,
    user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    method text NOT NULL,
    user_agent text NOT NULL DEFAULT '',
    ip text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now(),
    last_seen_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL
  );
  CREATE INDEX sessions_user ON sessions(user_id);

  CREATE TABLE oidc_states (
    state text PRIMARY KEY,
    verifier text NOT NULL,
    nonce text NOT NULL,
    expires_at timestamptz NOT NULL
  );

  -- The aisles the list is grouped by. "kind" puts them under food or household in the sidebar;
  -- "key" names the built-in ones (see categories.ts), so guessing still works after a rename.
  CREATE TABLE categories (
    id text PRIMARY KEY,
    key text UNIQUE,
    name text NOT NULL,
    emoji text NOT NULL DEFAULT '',
    kind text NOT NULL DEFAULT 'food' CHECK (kind IN ('food', 'household', 'other')),
    position integer NOT NULL DEFAULT 0
  );

  -- Ids are made by the app (UUIDs), so an item added offline keeps its id once synced.
  CREATE TABLE items (
    id text PRIMARY KEY,
    name text NOT NULL,
    quantity text NOT NULL DEFAULT '',
    note text NOT NULL DEFAULT '',
    category_id text REFERENCES categories(id) ON DELETE SET NULL,
    checked boolean NOT NULL DEFAULT false,
    checked_at timestamptz,
    -- The recipes it was imported for ("Blanquette de veau"), shown under the name.
    recipes text[] NOT NULL DEFAULT '{}',
    added_by text REFERENCES users(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX items_category ON items(category_id);

  -- What the household has bought before: suggestions while typing, and the aisle each one goes in.
  CREATE TABLE known_items (
    key text PRIMARY KEY,
    name text NOT NULL,
    category_id text REFERENCES categories(id) ON DELETE SET NULL,
    uses integer NOT NULL DEFAULT 1,
    last_used_at timestamptz NOT NULL DEFAULT now()
  );

  -- "revision" goes up on every change to the list, so the apps only download it when it changed.
  CREATE TABLE kv (key text PRIMARY KEY, value text NOT NULL);
  INSERT INTO kv VALUES ('revision', '1');
  `,
];

export async function migrate() {
  await sql.begin(async (tx) => {
    // Several containers starting at once: only one migrates.
    await tx`SELECT pg_advisory_xact_lock(4242004)`;
    await tx`CREATE TABLE IF NOT EXISTS schema_migrations (version integer PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`;
    const [{ v }] = await tx<{ v: number }[]>`SELECT coalesce(max(version), 0)::int AS v FROM schema_migrations`;
    for (let i = v; i < MIGRATIONS.length; i++) {
      await tx.unsafe(MIGRATIONS[i]);
      await tx`INSERT INTO schema_migrations (version) VALUES (${i + 1})`;
      console.log(`Database migrated to version ${i + 1}`);
    }
  });
}
