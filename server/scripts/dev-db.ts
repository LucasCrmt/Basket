// Local PostgreSQL for development without Docker (embedded-postgres: real Postgres binaries from npm).
//   npm run db:dev    then DATABASE_URL=postgres://postgres:basket@127.0.0.1:5435/postgres
// Data lives in server/data/postgres. Not for production.

import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import EmbeddedPostgres from "embedded-postgres";

const port = Number(process.env.DEV_DB_PORT ?? 5435);
const databaseDir = fileURLToPath(new URL("../data/postgres", import.meta.url));

const pg = new EmbeddedPostgres({
  databaseDir,
  user: "postgres",
  password: "basket",
  port,
  persistent: true,
  // UTF-8 whatever the OS (on Windows the default would be WIN1252, which has no emoji).
  initdbFlags: ["--encoding=UTF8", "--locale=C"],
  onLog: () => {},
});

if (!existsSync(databaseDir)) await pg.initialise();
await pg.start();
console.log(`Dev Postgres on postgres://postgres:basket@127.0.0.1:${port}/postgres`);

const stop = async () => {
  await pg.stop();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
