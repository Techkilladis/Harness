// Per-Session append-only SQLite Event Log (SPEC "Architecture" & "Persistence"), using node:sqlite.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { LoggedEvent } from '../shared/event-log'
import { projectDir } from '../shared/project-paths'

export interface EventLog {
  append(event: LoggedEvent): void
  readAll(): LoggedEvent[]
  close(): void
}

function safeSessionFile(sessionId: string): string {
  // Replace characters disallowed in Windows filenames so any Agent's session id maps to a valid file.
  return `${sessionId.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')}.sqlite`
}

/** Opens (or creates) the append-only SQLite Event Log for one Session in one project folder. */
export function openEventLog(root: string, folder: string, sessionId: string): EventLog {
  const dir = join(projectDir(root, folder), 'events')
  mkdirSync(dir, { recursive: true })
  const db = new DatabaseSync(join(dir, safeSessionFile(sessionId)))
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS events (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      type TEXT NOT NULL,
      payload TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
  `)
  const insert = db.prepare('INSERT INTO events (type, payload, created_at) VALUES (?, ?, ?)')
  const selectAll = db.prepare('SELECT payload FROM events ORDER BY seq ASC')

  return {
    append(event) {
      insert.run(event.type, JSON.stringify(event), Date.now())
    },
    readAll() {
      return (selectAll.all() as { payload: string }[]).map((row) => JSON.parse(row.payload) as LoggedEvent)
    },
    close() {
      db.close()
    },
  }
}
