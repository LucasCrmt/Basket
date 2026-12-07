// PostgreSQL connection and schema migrations.
//
// Columns are snake_case in the database and camelCase in JS (postgres.camel transform).
// Shopping lists, each shared by the people its owner chose; the aisles are the same for everyone.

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
  /* 2: several lists, each shared with chosen people */ `
  CREATE TABLE lists (
    id text PRIMARY KEY,
    name text NOT NULL,
    -- Who manages the list (renames it, chooses who shares it, deletes it).
    owner_id text REFERENCES users(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now()
  );

  -- Who sees and changes a list (its owner included).
  CREATE TABLE list_members (
    list_id text NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
    user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    added_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (list_id, user_id)
  );
  CREATE INDEX list_members_user ON list_members(user_id);

  -- The one list there was becomes "Courses", shared with everyone who had an account.
  INSERT INTO lists (id, name, owner_id)
    SELECT 'household', 'Courses', (SELECT id FROM users ORDER BY is_admin DESC, created_at LIMIT 1)
    WHERE EXISTS (SELECT 1 FROM users);
  INSERT INTO list_members (list_id, user_id) SELECT 'household', id FROM users WHERE EXISTS (SELECT 1 FROM lists);

  ALTER TABLE items ADD COLUMN list_id text REFERENCES lists(id) ON DELETE CASCADE;
  UPDATE items SET list_id = 'household' WHERE EXISTS (SELECT 1 FROM lists);
  DELETE FROM items WHERE list_id IS NULL;
  ALTER TABLE items ALTER COLUMN list_id SET NOT NULL;
  CREATE INDEX items_list ON items(list_id);

  -- What was bought before is remembered per list: suggestions never show another list's items.
  ALTER TABLE known_items DROP CONSTRAINT known_items_pkey;
  ALTER TABLE known_items ADD COLUMN list_id text REFERENCES lists(id) ON DELETE CASCADE;
  UPDATE known_items SET list_id = 'household' WHERE EXISTS (SELECT 1 FROM lists);
  DELETE FROM known_items WHERE list_id IS NULL;
  ALTER TABLE known_items ALTER COLUMN list_id SET NOT NULL;
  ALTER TABLE known_items ADD PRIMARY KEY (list_id, key);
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
