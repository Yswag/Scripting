import { ensureParent, removeIfPresent } from "../files"

const VERSION = 1

export interface IndexRow {
  path: string
  size: number
  modified: number
  record: string
}

export interface IndexStore {
  readonly rows: IndexRow[]
  save(put: IndexRow[], drop: string[]): Promise<void>
}

function connect(path: string): SQLite.Database {
  return SQLite.open(path, {
    foreignKeysEnabled: false,
    readonly: false,
    label: "amrip-library",
    busyMode: 5,
    journalMode: "default",
    maximumReaderCount: 1,
  })
}

async function readRows(database: SQLite.Database): Promise<IndexRow[]> {
  const [version] = await database.fetchAll<{ user_version: number }>("PRAGMA user_version")
  if (version?.user_version !== VERSION) throw new Error("library: index version differs")
  return database.fetchAll<IndexRow>("SELECT path, size, modified, record FROM tracks")
}

async function create(path: string): Promise<SQLite.Database> {
  for (const suffix of ["", "-journal", "-wal", "-shm"]) removeIfPresent(path + suffix)
  const database = connect(path)
  await database.transaction([
    { sql: "CREATE TABLE tracks (path TEXT PRIMARY KEY, size INTEGER NOT NULL, modified REAL NOT NULL, record TEXT NOT NULL)" },
    { sql: `PRAGMA user_version = ${VERSION}` },
  ])
  return database
}

export async function openIndexStore(path: string): Promise<IndexStore> {
  ensureParent(path)
  let database: SQLite.Database
  let rows: IndexRow[] = []
  try {
    database = connect(path)
    rows = await readRows(database)
  } catch {
    database = await create(path)
  }
  return {
    rows,
    async save(put: IndexRow[], drop: string[]): Promise<void> {
      if (put.length === 0 && drop.length === 0) return
      await database.transaction([
        ...drop.map(entry => ({ sql: "DELETE FROM tracks WHERE path = ?", args: [entry] })),
        ...put.map(row => ({
          sql: "INSERT OR REPLACE INTO tracks (path, size, modified, record) VALUES (?, ?, ?, ?)",
          args: [row.path, row.size, row.modified, row.record],
        })),
      ])
    },
  }
}
