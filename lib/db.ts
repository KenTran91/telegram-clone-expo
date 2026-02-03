// lib/db.ts
import * as SQLite from 'expo-sqlite'

// Keep DB name stable
const DB_NAME = 'telegram_local.db'

// NOTE: expo-sqlite uses a synchronous open; queries are async via callbacks.
const db = SQLite.openDatabase(DB_NAME)

export type LocalMessageStatus = 'pending' | 'sent' | 'failed'

export type LocalMessage = {
  id: string // local uuid-ish
  room_id: string
  sender_id: string
  content: string
  created_at: string // ISO
  server_id: string | null
  status: LocalMessageStatus
}

function exec(sql: string, params: any[] = []) {
  return new Promise<SQLite.SQLResultSet>((resolve, reject) => {
    db.transaction((tx) => {
      tx.executeSql(
        sql,
        params,
        (_tx, res) => resolve(res),
        (_tx, err) => {
          reject(err)
          return false
        }
      )
    })
  })
}

export async function dbInit() {
  // messages_local: cached + outbox
  await exec(
    `CREATE TABLE IF NOT EXISTS messages_local (
      id TEXT PRIMARY KEY NOT NULL,
      room_id TEXT NOT NULL,
      sender_id TEXT NOT NULL,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL,
      server_id TEXT,
      status TEXT NOT NULL
    );`
  )

  await exec(
    `CREATE INDEX IF NOT EXISTS idx_messages_room_created
     ON messages_local(room_id, created_at);`
  )

  await exec(
    `CREATE TABLE IF NOT EXISTS sync_state (
      room_id TEXT PRIMARY KEY NOT NULL,
      last_server_ts TEXT
    );`
  )
}

export async function getLatestLocalMessages(roomId: string, limit = 50): Promise<LocalMessage[]> {
  const res = await exec(
    `SELECT * FROM messages_local
     WHERE room_id = ?
     ORDER BY created_at DESC
     LIMIT ?;`,
    [roomId, limit]
  )
  // reverse to ascending for UI
  const rows = (res.rows as any)._array as LocalMessage[]
  return rows.reverse()
}

export async function upsertLocalMessage(msg: LocalMessage) {
  await exec(
    `INSERT OR REPLACE INTO messages_local
      (id, room_id, sender_id, content, created_at, server_id, status)
     VALUES (?, ?, ?, ?, ?, ?, ?);`,
    [msg.id, msg.room_id, msg.sender_id, msg.content, msg.created_at, msg.server_id, msg.status]
  )
}

export async function upsertManyLocalMessages(msgs: LocalMessage[]) {
  if (!msgs.length) return
  // Single transaction for performance
  return new Promise<void>((resolve, reject) => {
    db.transaction(
      (tx) => {
        for (const m of msgs) {
          tx.executeSql(
            `INSERT OR REPLACE INTO messages_local
              (id, room_id, sender_id, content, created_at, server_id, status)
             VALUES (?, ?, ?, ?, ?, ?, ?);`,
            [m.id, m.room_id, m.sender_id, m.content, m.created_at, m.server_id, m.status]
          )
        }
      },
      (err) => reject(err),
      () => resolve()
    )
  })
}

export async function updateLocalStatus(localId: string, status: LocalMessageStatus, serverId: string | null = null) {
  await exec(
    `UPDATE messages_local
     SET status = ?, server_id = COALESCE(?, server_id)
     WHERE id = ?;`,
    [status, serverId, localId]
  )
}

export async function replaceLocalIdWithServerId(oldLocalId: string, newServerId: string, serverCreatedAt?: string) {
  // Move the row's primary key from local id -> server id to avoid duplicates.
  await exec(
    `UPDATE messages_local
     SET id = ?, server_id = ?, status = 'sent', created_at = COALESCE(?, created_at)
     WHERE id = ?;`,
    [newServerId, newServerId, serverCreatedAt ?? null, oldLocalId]
  )
}
