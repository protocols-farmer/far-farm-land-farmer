// scripts/migrate.ts
// DIY migration runner. Commands: new, up, down, status.
// Run through the package.json scripts: db:new, db:migrate, db:rollback, db:status.
//
// FILE FORMAT (migrations/YYYYMMDDHHMMSS_name.sql):
//
//   -- migrate:up
//   CREATE TABLE ...;
//
//   -- migrate:down
//   DROP TABLE ...;
//
// Optional line anywhere in the file:
//
//   -- migrate:no-transaction
//
// Without it, up (or down) runs inside BEGIN/COMMIT together with the bookkeeping row,
// so a failure leaves nothing half applied. With it, the SQL runs outside a transaction.
// Use it only for statements Postgres refuses inside a transaction, such as
// CREATE INDEX CONCURRENTLY, and put ONE statement per such file: several statements sent
// in one query still run in an implicit transaction and CONCURRENTLY would fail.
//
// DATABASE: uses MIGRATION_DATABASE_URL, a DIRECT connection. Neon's pooler (PgBouncer in
// transaction mode) can hand each query to a different server connection, which breaks
// the session-level advisory lock this script relies on.
//
// CHECKSUMS: file content is normalised (\r\n -> \n) before hashing, so the same file
// checked out on Windows and Linux has the same checksum.

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { inspect } from "node:util";
import pg from "pg";

const command = process.argv[2];
let migrationsDir: URL;
try {
  migrationsDir = new URL("../migrations/", import.meta.url);
} catch (err) {
  process.stderr.write(
    `[MIGRATE] Could not build the migrations folder path from ${import.meta.url}: ${inspect(err, { depth: null })}\n`,
  );
  process.exit(1);
}
const fileNamePattern = /^(\d{14})_([a-z0-9_]+)\.sql$/;
const upMarker = "-- migrate:up";
const downMarker = "-- migrate:down";
const noTransactionPattern = /^-- migrate:no-transaction[ \t]*$/m;
// Fixed number used for the advisory lock so two runs can never overlap.
const advisoryLockKey = 727270;
// A migration waiting longer than this for a table lock fails instead of making every
// app query queue up behind it.
const lockTimeout = "10s";

const createMigrationsTableSql = `
  CREATE TABLE IF NOT EXISTS schema_migrations (
    version text PRIMARY KEY,
    name text NOT NULL,
    checksum text NOT NULL,
    applied_at timestamptz NOT NULL DEFAULT now()
  )
`;

type AppliedRow = {
  version: string;
  name: string;
  checksum: string;
};

// ---------------------------------------------------------------------------
// new
// ---------------------------------------------------------------------------
const runNew = async (): Promise<void> => {
  const name = process.argv[3];

  if (name === undefined || !/^[a-z0-9_]+$/.test(name)) {
    process.stderr.write(
      "Usage: pnpm db:new <name>  (lowercase letters, numbers and underscores only)\n",
    );
    process.exitCode = 1;
    return;
  }

  const now = new Date();
  const year = String(now.getUTCFullYear());
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");
  const day = String(now.getUTCDate()).padStart(2, "0");
  const hours = String(now.getUTCHours()).padStart(2, "0");
  const minutes = String(now.getUTCMinutes()).padStart(2, "0");
  const seconds = String(now.getUTCSeconds()).padStart(2, "0");
  const version = `${year}${month}${day}${hours}${minutes}${seconds}`;
  const fileName = `${version}_${name}.sql`;

  try {
    await mkdir(migrationsDir, { recursive: true });
  } catch (err) {
    process.stderr.write(
      `[MIGRATE_NEW] Could not create the migrations folder: ${inspect(err, { depth: null })}\n`,
    );
    process.exitCode = 1;
    return;
  }

  try {
    // flag "wx" fails if the file already exists, so nothing is overwritten.
    await writeFile(
      new URL(fileName, migrationsDir),
      `${upMarker}\n\n\n${downMarker}\n\n`,
      { flag: "wx" },
    );
  } catch (err) {
    process.stderr.write(
      `[MIGRATE_NEW] Could not create migrations/${fileName}: ${inspect(err, { depth: null })}\n`,
    );
    process.exitCode = 1;
    return;
  }

  process.stdout.write(`Created migrations/${fileName}\n`);
};

// ---------------------------------------------------------------------------
// up
// ---------------------------------------------------------------------------
const runUp = async (): Promise<void> => {
  const databaseUrl = process.env["MIGRATION_DATABASE_URL"]?.trim() || "";
  if (databaseUrl === "") {
    process.stderr.write(
      "MIGRATION_DATABASE_URL is not set. Add the DIRECT (non-pooled) database URL to .env.\n",
    );
    process.exitCode = 1;
    return;
  }

  // 1. Read and check the migration files before touching the database.
  let directoryEntries: string[] = [];
  if (!existsSync(migrationsDir)) {
    // A missing folder is not an error: it just means there is nothing to apply.
    // Applied rows without files are still caught by the "missing file" check below.
    process.stdout.write(
      "No migrations/ folder yet. Create the first migration with: pnpm db:new <name>\n",
    );
  } else {
    try {
      directoryEntries = await readdir(migrationsDir);
    } catch (err) {
      process.stderr.write(
        `[MIGRATE_UP] Could not read the migrations folder: ${inspect(err, { depth: null })}\n`,
      );
      process.exitCode = 1;
      return;
    }
  }

  const files: string[] = [];
  for (const entry of directoryEntries) {
    if (entry.endsWith(".sql")) {
      files.push(entry);
    }
  }
  files.sort();

  for (const file of files) {
    if (!fileNamePattern.test(file)) {
      process.stderr.write(
        `Invalid migration file name: ${file}. Expected YYYYMMDDHHMMSS_name.sql\n`,
      );
      process.exitCode = 1;
      return;
    }
  }

  // Two files with the same timestamp would both claim one schema_migrations row.
  const fileByVersion = new Map<string, string>();
  for (const file of files) {
    const match = fileNamePattern.exec(file);
    const version = match?.[1];
    if (version === undefined) {
      continue;
    }
    const existingFile = fileByVersion.get(version);
    if (existingFile !== undefined) {
      process.stderr.write(
        `Duplicate migration version ${version}: ${existingFile} and ${file}. Rename one with a newer timestamp.\n`,
      );
      process.exitCode = 1;
      return;
    }
    fileByVersion.set(version, file);
  }

  // 2. Connect and take the lock.
  let client: pg.Client;
  try {
    client = new pg.Client({ connectionString: databaseUrl });
  } catch (err) {
    // The URL is never logged: it contains the database password. A common cause is
    // a password with special characters that are not URL-encoded (@ -> %40, + -> %2B).
    process.stderr.write(
      `[MIGRATE_UP] MIGRATION_DATABASE_URL could not be read as a database URL: ${inspect(err, { depth: null })}\n`,
    );
    process.exitCode = 1;
    return;
  }

  try {
    await client.connect();
  } catch (err) {
    process.stderr.write(
      `[MIGRATE_UP] Could not connect to MIGRATION_DATABASE_URL: ${inspect(err, { depth: null })}\n`,
    );
    process.exitCode = 1;
    return;
  }

  try {
    let lockAcquired = false;
    try {
      const lockResult = await client.query<{ locked: boolean }>(
        "SELECT pg_try_advisory_lock($1::bigint) AS locked",
        [advisoryLockKey],
      );
      lockAcquired = lockResult.rows[0]?.locked === true;
    } catch (err) {
      process.stderr.write(
        `[MIGRATE_UP] Could not request advisory lock ${advisoryLockKey}: ${inspect(err, { depth: null })}\n`,
      );
      process.exitCode = 1;
      return;
    }

    if (!lockAcquired) {
      process.stderr.write(
        `Another migration run is in progress (advisory lock ${advisoryLockKey} is held). Wait for it to finish and run again.\n` +
          `If no run is active, a crashed session still holds it. Find it with:\n` +
          `  SELECT pid FROM pg_locks WHERE locktype = 'advisory' AND objid = ${advisoryLockKey};\n` +
          `and end it with: SELECT pg_terminate_backend(<pid>);\n`,
      );
      process.exitCode = 1;
      return;
    }

    try {
      await client.query(`SET lock_timeout = '${lockTimeout}'`);
    } catch (err) {
      process.stderr.write(
        `[MIGRATE_UP] Could not set lock_timeout: ${inspect(err, { depth: null })}\n`,
      );
      process.exitCode = 1;
      return;
    }

    try {
      await client.query(createMigrationsTableSql);
    } catch (err) {
      process.stderr.write(
        `[MIGRATE_UP] Could not create the schema_migrations table: ${inspect(err, { depth: null })}\n`,
      );
      process.exitCode = 1;
      return;
    }

    let applied: AppliedRow[] = [];
    try {
      const appliedResult = await client.query<AppliedRow>(
        "SELECT version, name, checksum FROM schema_migrations ORDER BY version ASC",
      );
      applied = appliedResult.rows;
    } catch (err) {
      process.stderr.write(
        `[MIGRATE_UP] Could not read schema_migrations: ${inspect(err, { depth: null })}\n`,
      );
      process.exitCode = 1;
      return;
    }

    // 3. Every migration already applied must still exist and be unchanged.
    for (const row of applied) {
      const expectedFile = `${row.version}_${row.name}.sql`;

      if (!files.includes(expectedFile)) {
        process.stderr.write(
          `Applied migration ${expectedFile} is missing from the migrations folder.\n`,
        );
        process.exitCode = 1;
        return;
      }

      let rawContent = "";
      try {
        rawContent = await readFile(new URL(expectedFile, migrationsDir), "utf8");
      } catch (err) {
        process.stderr.write(
          `[MIGRATE_UP] Could not read migrations/${expectedFile}: ${inspect(err, { depth: null })}\n`,
        );
        process.exitCode = 1;
        return;
      }
      const content = rawContent.replace(/\r\n/g, "\n");
      let currentChecksum = "";
      try {
        currentChecksum = createHash("sha256").update(content).digest("hex");
      } catch (err) {
        process.stderr.write(
          `[MIGRATE_UP] Could not compute the checksum of migrations/${expectedFile}: ${inspect(err, { depth: null })}\n`,
        );
        process.exitCode = 1;
        return;
      }

      if (currentChecksum !== row.checksum) {
        process.stderr.write(
          `Applied migration ${expectedFile} was edited after it ran. Never edit an applied migration, write a new one.\n`,
        );
        process.exitCode = 1;
        return;
      }
    }

    // 4. Work out what is pending.
    const appliedVersions = new Set<string>();
    for (const row of applied) {
      appliedVersions.add(row.version);
    }

    const pending: string[] = [];
    for (const file of files) {
      const match = fileNamePattern.exec(file);
      const version = match?.[1];
      if (version !== undefined && !appliedVersions.has(version)) {
        pending.push(file);
      }
    }

    const lastApplied = applied[applied.length - 1];
    if (lastApplied !== undefined) {
      for (const file of pending) {
        const match = fileNamePattern.exec(file);
        const version = match?.[1];
        if (version !== undefined && version < lastApplied.version) {
          process.stderr.write(
            `Pending migration ${file} is older than the last applied migration (${lastApplied.version}). Rename it with a newer timestamp.\n`,
          );
          process.exitCode = 1;
          return;
        }
      }
    }

    if (pending.length === 0) {
      process.stdout.write("No pending migrations.\n");
      return;
    }

    // 5. Apply each pending migration in order. Stop at the first failure.
    for (const file of pending) {
      const match = fileNamePattern.exec(file);
      const version = match?.[1];
      const name = match?.[2];

      if (version === undefined || name === undefined) {
        process.stderr.write(`Could not read version and name from ${file}\n`);
        process.exitCode = 1;
        return;
      }

      let rawContent = "";
      try {
        rawContent = await readFile(new URL(file, migrationsDir), "utf8");
      } catch (err) {
        process.stderr.write(
          `[MIGRATE_UP] Could not read migrations/${file}: ${inspect(err, { depth: null })}\n`,
        );
        process.exitCode = 1;
        return;
      }
      const content = rawContent.replace(/\r\n/g, "\n");
      let checksum = "";
      try {
        checksum = createHash("sha256").update(content).digest("hex");
      } catch (err) {
        process.stderr.write(
          `[MIGRATE_UP] Could not compute the checksum of migrations/${file}: ${inspect(err, { depth: null })}\n`,
        );
        process.exitCode = 1;
        return;
      }

      const upIndex = content.indexOf(upMarker);
      const downIndex = content.indexOf(downMarker);

      if (upIndex === -1 || downIndex === -1 || downIndex < upIndex) {
        process.stderr.write(
          `${file} must contain "${upMarker}" followed by "${downMarker}".\n`,
        );
        process.exitCode = 1;
        return;
      }

      const upSql = content.slice(upIndex + upMarker.length, downIndex).trim();
      const downSql = content.slice(downIndex + downMarker.length).trim();

      if (upSql === "") {
        process.stderr.write(`${file} has an empty up section.\n`);
        process.exitCode = 1;
        return;
      }
      if (downSql === "") {
        process.stderr.write(
          `${file} has an empty down section. Every migration needs a working down.\n`,
        );
        process.exitCode = 1;
        return;
      }

      const runWithoutTransaction = noTransactionPattern.test(content);

      if (runWithoutTransaction) {
        try {
          await client.query(upSql);
        } catch (err) {
          process.stderr.write(
            `[MIGRATE_UP] ${file} (no-transaction) failed. Statements before the failure may already be applied; check the database before running again: ${inspect(err, { depth: null })}\n`,
          );
          process.exitCode = 1;
          return;
        }

        try {
          await client.query(
            "INSERT INTO schema_migrations (version, name, checksum) VALUES ($1, $2, $3)",
            [version, name, checksum],
          );
        } catch (err) {
          process.stderr.write(
            `[MIGRATE_UP] ${file} (no-transaction) ran, but recording it in schema_migrations failed. Insert the row by hand (version ${version}, name ${name}, checksum ${checksum}): ${inspect(err, { depth: null })}\n`,
          );
          process.exitCode = 1;
          return;
        }

        process.stdout.write(`Applied ${file} (no transaction)\n`);
        continue;
      }

      try {
        await client.query("BEGIN");
      } catch (err) {
        process.stderr.write(
          `[MIGRATE_UP] BEGIN failed before ${file}: ${inspect(err, { depth: null })}\n`,
        );
        process.exitCode = 1;
        return;
      }

      try {
        await client.query(upSql);
        await client.query(
          "INSERT INTO schema_migrations (version, name, checksum) VALUES ($1, $2, $3)",
          [version, name, checksum],
        );
        await client.query("COMMIT");
      } catch (err) {
        process.stderr.write(
          `[MIGRATE_UP] Migration ${file} failed, rolling back: ${inspect(err, { depth: null })}\n`,
        );
        try {
          await client.query("ROLLBACK");
        } catch (rollbackError) {
          process.stderr.write(
            `[MIGRATE_UP] ROLLBACK failed for ${file}: ${inspect(rollbackError, { depth: null })}\n`,
          );
        }
        process.exitCode = 1;
        return;
      }

      process.stdout.write(`Applied ${file}\n`);
    }
  } finally {
    // Closing the session also releases the advisory lock.
    try {
      await client.end();
    } catch (err) {
      process.stderr.write(
        `[MIGRATE_UP] Could not close the database connection: ${inspect(err, { depth: null })}\n`,
      );
    }
  }
};

// ---------------------------------------------------------------------------
// down (rolls back the single most recent migration)
// ---------------------------------------------------------------------------
const runDown = async (): Promise<void> => {
  const databaseUrl = process.env["MIGRATION_DATABASE_URL"]?.trim() || "";
  if (databaseUrl === "") {
    process.stderr.write(
      "MIGRATION_DATABASE_URL is not set. Add the DIRECT (non-pooled) database URL to .env.\n",
    );
    process.exitCode = 1;
    return;
  }

  let client: pg.Client;
  try {
    client = new pg.Client({ connectionString: databaseUrl });
  } catch (err) {
    // The URL is never logged: it contains the database password. A common cause is
    // a password with special characters that are not URL-encoded (@ -> %40, + -> %2B).
    process.stderr.write(
      `[MIGRATE_DOWN] MIGRATION_DATABASE_URL could not be read as a database URL: ${inspect(err, { depth: null })}\n`,
    );
    process.exitCode = 1;
    return;
  }

  try {
    await client.connect();
  } catch (err) {
    process.stderr.write(
      `[MIGRATE_DOWN] Could not connect to MIGRATION_DATABASE_URL: ${inspect(err, { depth: null })}\n`,
    );
    process.exitCode = 1;
    return;
  }

  try {
    let lockAcquired = false;
    try {
      const lockResult = await client.query<{ locked: boolean }>(
        "SELECT pg_try_advisory_lock($1::bigint) AS locked",
        [advisoryLockKey],
      );
      lockAcquired = lockResult.rows[0]?.locked === true;
    } catch (err) {
      process.stderr.write(
        `[MIGRATE_DOWN] Could not request advisory lock ${advisoryLockKey}: ${inspect(err, { depth: null })}\n`,
      );
      process.exitCode = 1;
      return;
    }

    if (!lockAcquired) {
      process.stderr.write(
        `Another migration run is in progress (advisory lock ${advisoryLockKey} is held). Wait for it to finish and run again.\n` +
          `If no run is active, a crashed session still holds it. Find it with:\n` +
          `  SELECT pid FROM pg_locks WHERE locktype = 'advisory' AND objid = ${advisoryLockKey};\n` +
          `and end it with: SELECT pg_terminate_backend(<pid>);\n`,
      );
      process.exitCode = 1;
      return;
    }

    try {
      await client.query(`SET lock_timeout = '${lockTimeout}'`);
    } catch (err) {
      process.stderr.write(
        `[MIGRATE_DOWN] Could not set lock_timeout: ${inspect(err, { depth: null })}\n`,
      );
      process.exitCode = 1;
      return;
    }

    try {
      await client.query(createMigrationsTableSql);
    } catch (err) {
      process.stderr.write(
        `[MIGRATE_DOWN] Could not create the schema_migrations table: ${inspect(err, { depth: null })}\n`,
      );
      process.exitCode = 1;
      return;
    }

    let last: AppliedRow | undefined = undefined;
    try {
      const lastResult = await client.query<AppliedRow>(
        "SELECT version, name, checksum FROM schema_migrations ORDER BY version DESC LIMIT 1",
      );
      last = lastResult.rows[0];
    } catch (err) {
      process.stderr.write(
        `[MIGRATE_DOWN] Could not read schema_migrations: ${inspect(err, { depth: null })}\n`,
      );
      process.exitCode = 1;
      return;
    }

    if (last === undefined) {
      process.stdout.write("Nothing to roll back.\n");
      return;
    }

    const file = `${last.version}_${last.name}.sql`;

    let rawContent = "";
    try {
      rawContent = await readFile(new URL(file, migrationsDir), "utf8");
    } catch (err) {
      process.stderr.write(
        `[MIGRATE_DOWN] Could not read migrations/${file}: ${inspect(err, { depth: null })}\n`,
      );
      process.exitCode = 1;
      return;
    }
    const content = rawContent.replace(/\r\n/g, "\n");
    let currentChecksum = "";
    try {
      currentChecksum = createHash("sha256").update(content).digest("hex");
    } catch (err) {
      process.stderr.write(
        `[MIGRATE_DOWN] Could not compute the checksum of migrations/${file}: ${inspect(err, { depth: null })}\n`,
      );
      process.exitCode = 1;
      return;
    }

    if (currentChecksum !== last.checksum) {
      process.stderr.write(
        `${file} was edited after it ran. Refusing to roll back with a file that does not match what was applied.\n`,
      );
      process.exitCode = 1;
      return;
    }

    const upIndex = content.indexOf(upMarker);
    const downIndex = content.indexOf(downMarker);

    if (upIndex === -1 || downIndex === -1 || downIndex < upIndex) {
      process.stderr.write(
        `${file} must contain "${upMarker}" followed by "${downMarker}".\n`,
      );
      process.exitCode = 1;
      return;
    }

    const downSql = content.slice(downIndex + downMarker.length).trim();

    if (downSql === "") {
      process.stderr.write(`${file} has an empty down section.\n`);
      process.exitCode = 1;
      return;
    }

    const runWithoutTransaction = noTransactionPattern.test(content);

    if (runWithoutTransaction) {
      try {
        await client.query(downSql);
      } catch (err) {
        process.stderr.write(
          `[MIGRATE_DOWN] Rollback of ${file} (no-transaction) failed. Statements before the failure may already be undone; check the database: ${inspect(err, { depth: null })}\n`,
        );
        process.exitCode = 1;
        return;
      }

      try {
        await client.query("DELETE FROM schema_migrations WHERE version = $1", [
          last.version,
        ]);
      } catch (err) {
        process.stderr.write(
          `[MIGRATE_DOWN] ${file} (no-transaction) was rolled back, but removing its schema_migrations row failed. Delete version ${last.version} by hand: ${inspect(err, { depth: null })}\n`,
        );
        process.exitCode = 1;
        return;
      }

      process.stdout.write(`Rolled back ${file} (no transaction)\n`);
      return;
    }

    try {
      await client.query("BEGIN");
    } catch (err) {
      process.stderr.write(
        `[MIGRATE_DOWN] BEGIN failed before rolling back ${file}: ${inspect(err, { depth: null })}\n`,
      );
      process.exitCode = 1;
      return;
    }

    try {
      await client.query(downSql);
      await client.query("DELETE FROM schema_migrations WHERE version = $1", [
        last.version,
      ]);
      await client.query("COMMIT");
    } catch (err) {
      process.stderr.write(
        `[MIGRATE_DOWN] Rollback of ${file} failed, undoing: ${inspect(err, { depth: null })}\n`,
      );
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        process.stderr.write(
          `[MIGRATE_DOWN] ROLLBACK failed for ${file}: ${inspect(rollbackError, { depth: null })}\n`,
        );
      }
      process.exitCode = 1;
      return;
    }

    process.stdout.write(`Rolled back ${file}\n`);
  } finally {
    try {
      await client.end();
    } catch (err) {
      process.stderr.write(
        `[MIGRATE_DOWN] Could not close the database connection: ${inspect(err, { depth: null })}\n`,
      );
    }
  }
};

// ---------------------------------------------------------------------------
// status (read only, takes no lock)
// ---------------------------------------------------------------------------
const runStatus = async (): Promise<void> => {
  const databaseUrl = process.env["MIGRATION_DATABASE_URL"]?.trim() || "";
  if (databaseUrl === "") {
    process.stderr.write(
      "MIGRATION_DATABASE_URL is not set. Add the DIRECT (non-pooled) database URL to .env.\n",
    );
    process.exitCode = 1;
    return;
  }

  let directoryEntries: string[] = [];
  if (!existsSync(migrationsDir)) {
    process.stdout.write("No migrations/ folder yet.\n");
  } else {
    try {
      directoryEntries = await readdir(migrationsDir);
    } catch (err) {
      process.stderr.write(
        `[MIGRATE_STATUS] Could not read the migrations folder: ${inspect(err, { depth: null })}\n`,
      );
      process.exitCode = 1;
      return;
    }
  }

  const files: string[] = [];
  for (const entry of directoryEntries) {
    if (entry.endsWith(".sql")) {
      files.push(entry);
    }
  }
  files.sort();

  let client: pg.Client;
  try {
    client = new pg.Client({ connectionString: databaseUrl });
  } catch (err) {
    // The URL is never logged: it contains the database password. A common cause is
    // a password with special characters that are not URL-encoded (@ -> %40, + -> %2B).
    process.stderr.write(
      `[MIGRATE_STATUS] MIGRATION_DATABASE_URL could not be read as a database URL: ${inspect(err, { depth: null })}\n`,
    );
    process.exitCode = 1;
    return;
  }

  try {
    await client.connect();
  } catch (err) {
    process.stderr.write(
      `[MIGRATE_STATUS] Could not connect to MIGRATION_DATABASE_URL: ${inspect(err, { depth: null })}\n`,
    );
    process.exitCode = 1;
    return;
  }

  try {
    let tableExists = false;
    try {
      const existsResult = await client.query<{ table_name: string | null }>(
        "SELECT to_regclass('schema_migrations')::text AS table_name",
      );
      tableExists = existsResult.rows[0]?.table_name != null;
    } catch (err) {
      process.stderr.write(
        `[MIGRATE_STATUS] Could not check for the schema_migrations table: ${inspect(err, { depth: null })}\n`,
      );
      process.exitCode = 1;
      return;
    }

    let applied: AppliedRow[] = [];
    if (tableExists) {
      try {
        const appliedResult = await client.query<AppliedRow>(
          "SELECT version, name, checksum FROM schema_migrations ORDER BY version ASC",
        );
        applied = appliedResult.rows;
      } catch (err) {
        process.stderr.write(
          `[MIGRATE_STATUS] Could not read schema_migrations: ${inspect(err, { depth: null })}\n`,
        );
        process.exitCode = 1;
        return;
      }
    }

    let problems = 0;
    const seenVersions = new Map<string, string>();

    for (const file of files) {
      const match = fileNamePattern.exec(file);
      const version = match?.[1];

      if (version === undefined) {
        process.stdout.write(`[INVALID NAME] ${file}\n`);
        problems++;
        continue;
      }

      const earlierFile = seenVersions.get(version);
      if (earlierFile !== undefined) {
        process.stdout.write(`[DUPLICATE]    ${file}  (same version as ${earlierFile})\n`);
        problems++;
        continue;
      }
      seenVersions.set(version, file);

      let rawContent = "";
      try {
        rawContent = await readFile(new URL(file, migrationsDir), "utf8");
      } catch (err) {
        process.stderr.write(
          `[MIGRATE_STATUS] Could not read migrations/${file}: ${inspect(err, { depth: null })}\n`,
        );
        problems++;
        continue;
      }
      const content = rawContent.replace(/\r\n/g, "\n");
      let flag = "";
      if (noTransactionPattern.test(content)) {
        flag = "  (no-transaction)";
      }

      let row: AppliedRow | undefined = undefined;
      for (const item of applied) {
        if (item.version === version) {
          row = item;
        }
      }

      if (row === undefined) {
        process.stdout.write(`[pending]      ${file}${flag}\n`);
        continue;
      }

      let checksum = "";
      try {
        checksum = createHash("sha256").update(content).digest("hex");
      } catch (err) {
        process.stderr.write(
          `[MIGRATE_STATUS] Could not compute the checksum of migrations/${file}: ${inspect(err, { depth: null })}\n`,
        );
        process.exitCode = 1;
        return;
      }

      if (checksum !== row.checksum) {
        process.stdout.write(`[EDITED]       ${file}  (changed after it was applied)\n`);
        problems++;
      } else {
        process.stdout.write(`[applied]      ${file}${flag}\n`);
      }
    }

    for (const row of applied) {
      const expectedFile = `${row.version}_${row.name}.sql`;
      if (!files.includes(expectedFile)) {
        process.stdout.write(`[MISSING FILE] ${expectedFile}\n`);
        problems++;
      }
    }

    if (files.length === 0 && applied.length === 0) {
      process.stdout.write("No migrations yet.\n");
    }
    if (problems > 0) {
      process.stderr.write(`${problems} problem(s) found.\n`);
      process.exitCode = 1;
    }
  } finally {
    try {
      await client.end();
    } catch (err) {
      process.stderr.write(
        `[MIGRATE_STATUS] Could not close the database connection: ${inspect(err, { depth: null })}\n`,
      );
    }
  }
};

// ---------------------------------------------------------------------------
// entry
// ---------------------------------------------------------------------------
if (command === "new") {
  try {
    await runNew();
  } catch (err) {
    process.stderr.write(`[MIGRATE_NEW] Unexpected failure: ${inspect(err, { depth: null })}\n`);
    process.exitCode = 1;
  }
} else if (command === "up") {
  try {
    await runUp();
  } catch (err) {
    process.stderr.write(`[MIGRATE_UP] Unexpected failure: ${inspect(err, { depth: null })}\n`);
    process.exitCode = 1;
  }
} else if (command === "down") {
  try {
    await runDown();
  } catch (err) {
    process.stderr.write(`[MIGRATE_DOWN] Unexpected failure: ${inspect(err, { depth: null })}\n`);
    process.exitCode = 1;
  }
} else if (command === "status") {
  try {
    await runStatus();
  } catch (err) {
    process.stderr.write(`[MIGRATE_STATUS] Unexpected failure: ${inspect(err, { depth: null })}\n`);
    process.exitCode = 1;
  }
} else {
  process.stderr.write("Usage: node scripts/migrate.ts <new|up|down|status>\n");
  process.exitCode = 1;
}
