// scripts/reset-db.ts
// Empties the LOCAL development database so you can test from a clean start.
// Run it through: pnpm db:reset  (which then runs every migration and clears Redis).
//
// It refuses to run unless BOTH of these are true:
//   - NODE_ENV is "development" (never in production)
//   - MIGRATION_DATABASE_URL points at this machine (localhost / 127.0.0.1 / ::1)
// It empties whichever database that URL names, and prints the name first.
//
// How: DROP SCHEMA public CASCADE removes every table, trigger and function our
// migrations created (including schema_migrations), then the schema is created again
// empty. The connected user must own the database (it does for local setups).
// Profile pictures live in Cloudinary, not in the database, so they are not removed.

import { inspect } from "node:util";
import pg from "pg";

const localHosts = ["localhost", "127.0.0.1", "::1", "[::1]"];

const nodeEnv = process.env["NODE_ENV"]?.trim() || "";
if (nodeEnv !== "development") {
  process.stderr.write(
    `Refusing to reset the database: NODE_ENV is "${nodeEnv}". This only runs when NODE_ENV=development.\n`,
  );
  process.exit(1);
}

const databaseUrl = process.env["MIGRATION_DATABASE_URL"]?.trim() || "";
if (databaseUrl === "") {
  process.stderr.write(
    "MIGRATION_DATABASE_URL is not set. Add the local database URL to .env.\n",
  );
  process.exit(1);
}

let parsedUrl: URL;
try {
  parsedUrl = new URL(databaseUrl);
} catch (err) {
  // The URL is never logged: it contains the database password.
  process.stderr.write(
    `[DB_RESET] MIGRATION_DATABASE_URL could not be read as a URL: ${inspect(err, { depth: null })}\n`,
  );
  process.exit(1);
}

if (!localHosts.includes(parsedUrl.hostname)) {
  process.stderr.write(
    `Refusing to reset the database: it is on "${parsedUrl.hostname}", not on this machine.\n`,
  );
  process.exit(1);
}

const databaseName = parsedUrl.pathname.replace(/^\//, "");
process.stdout.write(`Resetting the local database "${databaseName}"...\n`);

let client: pg.Client;
try {
  client = new pg.Client({ connectionString: databaseUrl });
} catch (err) {
  process.stderr.write(
    `[DB_RESET] Could not create the database client: ${inspect(err, { depth: null })}\n`,
  );
  process.exit(1);
}

try {
  await client.connect();
} catch (err) {
  process.stderr.write(
    `[DB_RESET] Could not connect to the local database. Is Postgres running? ${inspect(err, { depth: null })}\n`,
  );
  process.exit(1);
}

let exitCode = 0;
try {
  try {
    await client.query("BEGIN");
  } catch (err) {
    process.stderr.write(
      `[DB_RESET] BEGIN failed: ${inspect(err, { depth: null })}\n`,
    );
    exitCode = 1;
  }

  if (exitCode === 0) {
    try {
      await client.query("DROP SCHEMA public CASCADE");
    } catch (err) {
      process.stderr.write(
        `[DB_RESET] Dropping the public schema failed, nothing was deleted: ${inspect(err, { depth: null })}\n`,
      );
      exitCode = 1;
    }
  }

  if (exitCode === 0) {
    try {
      await client.query("CREATE SCHEMA public");
    } catch (err) {
      process.stderr.write(
        `[DB_RESET] Creating the empty public schema failed, nothing was deleted: ${inspect(err, { depth: null })}\n`,
      );
      exitCode = 1;
    }
  }

  if (exitCode === 0) {
    try {
      await client.query("COMMIT");
    } catch (err) {
      process.stderr.write(
        `[DB_RESET] COMMIT failed, nothing was deleted: ${inspect(err, { depth: null })}\n`,
      );
      exitCode = 1;
    }
  } else {
    // Undo a half-done reset. Harmless if no transaction was started.
    try {
      await client.query("ROLLBACK");
    } catch (rollbackError) {
      process.stderr.write(
        `[DB_RESET] ROLLBACK failed: ${inspect(rollbackError, { depth: null })}\n`,
      );
    }
  }

  if (exitCode === 0) {
    process.stdout.write(`"${databaseName}" is empty. Running the migrations next.\n`);
  }
} finally {
  try {
    await client.end();
  } catch (err) {
    process.stderr.write(
      `[DB_RESET] Could not close the database connection: ${inspect(err, { depth: null })}\n`,
    );
  }
}

process.exit(exitCode);
