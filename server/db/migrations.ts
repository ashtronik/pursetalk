/**
 * The database plan. Each step runs once, in order. Never change a step that has been released: add a new one.
 * Amounts are whole numbers with the currency they were written in, so changing the currency later loses nothing.
 * Every row belongs to one user, and links between rows include the user, so one person's entry can't point at another's bill.
 */
const PERSON = "user_id INTEGER NOT NULL REFERENCES users (id)";
const grows = (table: string) => `
CREATE TRIGGER ${table}_no_change BEFORE UPDATE ON ${table} BEGIN SELECT RAISE(ABORT, 'history only grows'); END;
CREATE TRIGGER ${table}_no_delete BEFORE DELETE ON ${table} WHEN (SELECT leaving FROM users WHERE id = OLD.user_id) IS NOT 1 BEGIN SELECT RAISE(ABORT, 'history only grows'); END;`;

export const MIGRATIONS: readonly string[] = [
  `
CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT, created_at INTEGER NOT NULL,
  currency TEXT NOT NULL CHECK (length(currency) = 3), country TEXT NOT NULL, zone TEXT NOT NULL, payday TEXT NOT NULL,
  wait_minutes INTEGER NOT NULL CHECK (wait_minutes IN (0, 10, 60, 180, 600, 1440)),
  voice INTEGER NOT NULL DEFAULT 1 CHECK (voice IN (0, 1)), demo INTEGER NOT NULL DEFAULT 0 CHECK (demo IN (0, 1)),
  file_key BLOB NOT NULL CHECK (length(file_key) = 32), leaving INTEGER NOT NULL DEFAULT 0
) STRICT;

CREATE TABLE bills (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ${PERSON}, created_at INTEGER NOT NULL,
  name TEXT NOT NULL, amount INTEGER NOT NULL CHECK (amount > 0), currency TEXT NOT NULL, first_due TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('bill', 'sub')), paused INTEGER NOT NULL DEFAULT 0, worried INTEGER NOT NULL DEFAULT 0,
  was INTEGER, deleted_at INTEGER, UNIQUE (user_id, id)
) STRICT;

CREATE TABLE trips (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ${PERSON}, created_at INTEGER NOT NULL,
  name TEXT NOT NULL, items TEXT NOT NULL, amount INTEGER NOT NULL CHECK (amount > 0), currency TEXT NOT NULL,
  closed INTEGER NOT NULL DEFAULT 0, deleted_at INTEGER, UNIQUE (user_id, id)
) STRICT;

CREATE TABLE goals (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ${PERSON}, created_at INTEGER NOT NULL,
  name TEXT NOT NULL, target INTEGER NOT NULL CHECK (target > 0), elsewhere INTEGER NOT NULL DEFAULT 0 CHECK (elsewhere >= 0),
  currency TEXT NOT NULL, deleted_at INTEGER, UNIQUE (user_id, id)
) STRICT;

CREATE TABLE moves (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ${PERSON}, created_at INTEGER NOT NULL,
  goal_id INTEGER NOT NULL, amount INTEGER NOT NULL CHECK (amount <> 0), currency TEXT NOT NULL,
  FOREIGN KEY (user_id, goal_id) REFERENCES goals (user_id, id)
) STRICT;

CREATE TABLE entries (id INTEGER PRIMARY KEY AUTOINCREMENT, ${PERSON}, created_at INTEGER NOT NULL, UNIQUE (user_id, id)) STRICT;

CREATE TABLE versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, entry_id INTEGER NOT NULL, ${PERSON}, created_at INTEGER NOT NULL,
  change TEXT NOT NULL CHECK (change IN ('add', 'edit', 'delete', 'restore')),
  name TEXT NOT NULL, amount INTEGER NOT NULL CHECK (amount > 0), currency TEXT NOT NULL, day TEXT NOT NULL,
  bucket TEXT NOT NULL CHECK (bucket IN ('daily', 'extra', 'bill', 'trip', 'income')), category TEXT NOT NULL,
  cash INTEGER NOT NULL CHECK (cash IN (0, 1)), pay INTEGER NOT NULL CHECK (pay IN (0, 1)),
  bill_id INTEGER, bill_due TEXT, trip_id INTEGER, rule TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '',
  CHECK ((bucket = 'bill') = (bill_id IS NOT NULL) AND (bill_id IS NULL) = (bill_due IS NULL)), CHECK ((bucket = 'trip') = (trip_id IS NOT NULL)),
  FOREIGN KEY (user_id, entry_id) REFERENCES entries (user_id, id),
  FOREIGN KEY (user_id, bill_id) REFERENCES bills (user_id, id),
  FOREIGN KEY (user_id, trip_id) REFERENCES trips (user_id, id)
) STRICT;

CREATE TABLE balances (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ${PERSON}, created_at INTEGER NOT NULL,
  amount INTEGER NOT NULL CHECK (amount >= 0), currency TEXT NOT NULL, day TEXT NOT NULL, after_entry INTEGER NOT NULL
) STRICT;

CREATE TABLE requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ${PERSON}, created_at INTEGER NOT NULL,
  name TEXT NOT NULL, amount INTEGER NOT NULL CHECK (amount > 0), currency TEXT NOT NULL, said TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('open', 'waiting', 'taken', 'part', 'urgent', 'dropped', 'kept')),
  wait_minutes INTEGER, ends_at INTEGER, decided_at INTEGER, entry_id INTEGER,
  CHECK (status <> 'waiting' OR ends_at IS NOT NULL),
  FOREIGN KEY (user_id, entry_id) REFERENCES entries (user_id, id)
) STRICT;

CREATE TABLE done (${PERSON}, key TEXT NOT NULL, what BLOB NOT NULL, result TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (user_id, key)) STRICT;

CREATE UNIQUE INDEX one_wait ON requests (user_id) WHERE status = 'waiting';
CREATE INDEX requests_user ON requests (user_id);
CREATE INDEX versions_entry ON versions (user_id, entry_id, id);
CREATE INDEX moves_goal ON moves (user_id, goal_id);
CREATE INDEX balances_user ON balances (user_id, id);
${["entries", "versions", "moves", "balances"].map(grows).join("")}
`,
  // Sign-in, talking and files. "space" is the person's random name at Pinecone and Box, so those never learn who they are.
  `
ALTER TABLE users ADD COLUMN name TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN space TEXT NOT NULL DEFAULT '';
UPDATE users SET space = lower(hex(randomblob(16)));
CREATE UNIQUE INDEX users_space ON users (space);

CREATE TABLE accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, created_at INTEGER NOT NULL, workos_id TEXT NOT NULL UNIQUE, email TEXT NOT NULL, name TEXT NOT NULL,
  user_id INTEGER UNIQUE REFERENCES users (id)
) STRICT;

CREATE TABLE sessions (
  token BLOB PRIMARY KEY, created_at INTEGER NOT NULL, account_id INTEGER REFERENCES accounts (id), user_id INTEGER REFERENCES users (id),
  workos_session TEXT, refresh TEXT, checked_at INTEGER NOT NULL, CHECK ((account_id IS NULL) <> (user_id IS NULL))
) STRICT, WITHOUT ROWID;

CREATE TABLE logins (state BLOB PRIMARY KEY, created_at INTEGER NOT NULL, verifier TEXT NOT NULL) STRICT, WITHOUT ROWID;

CREATE TABLE messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ${PERSON}, created_at INTEGER NOT NULL, key TEXT NOT NULL,
  who TEXT NOT NULL CHECK (who IN ('me', 'app')), text TEXT NOT NULL, data TEXT NOT NULL DEFAULT '{}', UNIQUE (user_id, key, who)
) STRICT;

CREATE TABLE files (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ${PERSON}, created_at INTEGER NOT NULL, name TEXT NOT NULL UNIQUE, type TEXT NOT NULL, entry_id INTEGER, box_id TEXT, locked BLOB,
  CHECK ((box_id IS NULL) <> (locked IS NULL)), FOREIGN KEY (user_id, entry_id) REFERENCES entries (user_id, id)
) STRICT;

CREATE TABLE jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER REFERENCES users (id), created_at INTEGER NOT NULL, kind TEXT NOT NULL, data TEXT NOT NULL,
  tries INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL
) STRICT;

CREATE TABLE uses (day TEXT NOT NULL, what TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (day, what)) STRICT, WITHOUT ROWID;

CREATE INDEX messages_user ON messages (user_id, id);
CREATE INDEX files_user ON files (user_id);
CREATE INDEX jobs_due ON jobs (next_at);
CREATE INDEX sessions_user ON sessions (user_id);
CREATE INDEX sessions_account ON sessions (account_id);
`,

  `ALTER TABLE users ADD COLUMN pay_later TEXT NOT NULL DEFAULT '';`,

  // One report a month. "salt" makes its key different from every other: a new report gets a new one, and the old file stays shut for good.
  `
CREATE TABLE reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ${PERSON}, created_at INTEGER NOT NULL, month TEXT NOT NULL, name TEXT NOT NULL UNIQUE,
  salt BLOB NOT NULL CHECK (length(salt) = 32), print BLOB NOT NULL, box_id TEXT, locked BLOB,
  CHECK ((box_id IS NULL) <> (locked IS NULL)), UNIQUE (user_id, month)
) STRICT;
`,
  // A paused bill owes nothing for the dates that pass meanwhile.
  `ALTER TABLE bills ADD COLUMN paused_on TEXT NOT NULL DEFAULT ''; ALTER TABLE bills ADD COLUMN skips TEXT NOT NULL DEFAULT '[]';`,
];
