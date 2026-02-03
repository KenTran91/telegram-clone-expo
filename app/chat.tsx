// app/chat.tsx
// ===== Step 3: SQLite local cache (offline-first) =====
import * as SQLite from 'expo-sqlite';

const _db = SQLite.openDatabaseSync('telegram_local.db')

function _exec(sql: string, params: any[] = []) {
  // expo-sqlite mới: API sync
  return _db.prepareSync(sql).executeSync(params);
}

async function dbInit() {
  await _exec(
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
  await _exec(`CREATE INDEX IF NOT EXISTS idx_messages_room_time ON messages_local(room_id, created_at);`)
  await _exec(`CREATE UNIQUE INDEX IF NOT EXISTS uq_messages_server_id ON messages_local(server_id) WHERE server_id IS NOT NULL;`)
  await _exec(
    `CREATE TABLE IF NOT EXISTS sync_state (
      room_id TEXT PRIMARY KEY NOT NULL,
      last_server_ts TEXT
    );`
  )
}

async function upsertLocalMessage(m: {
  id: string
  room_id: string
  sender_id: string
  content: string
  created_at: string
  server_id?: string | null
  status?: 'pending' | 'sent' | 'failed'
}) {
  const status = (m.status || 'sent') as string
  const server_id = m.server_id ?? null

  try {
    await _exec(
      `INSERT INTO messages_local(id, room_id, sender_id, content, created_at, server_id, status)
       VALUES(?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         room_id=excluded.room_id,
         sender_id=excluded.sender_id,
         content=excluded.content,
         created_at=excluded.created_at,
         server_id=excluded.server_id,
         status=excluded.status;`,
      [m.id, m.room_id, m.sender_id, m.content, m.created_at, server_id, status]
    )
  } catch (e) {
    // Fallback: if an older row kept local id but already has same server_id (unique index), update that row.
    if (server_id) {
      try {
        await _exec(
          `UPDATE messages_local
           SET room_id=?, sender_id=?, content=?, created_at=?, status='sent'
           WHERE server_id=?;`,
          [m.room_id, m.sender_id, m.content, m.created_at, server_id]
        )
      } catch {}
    }
  }
}


async function replaceLocalIdWithServerId(localId: string, serverId: string, createdAt?: string) {
  // Migrate primary key from localId -> serverId to avoid duplicates (offline/outbox + pull)
  // This lets future inserts for the same server message "upsert" cleanly on id conflict.
  await _exec(
    `UPDATE messages_local
     SET id = ?, server_id = ?, status = 'sent', created_at = COALESCE(?, created_at)
     WHERE id = ?;`,
    [serverId, serverId, createdAt ?? null, localId]
  )
}

async function updateLocalStatus(localId: string, status: 'pending' | 'sent' | 'failed', serverId?: string) {
  await _exec(
    `UPDATE messages_local
     SET status = ?, server_id = COALESCE(server_id, ?)
     WHERE id = ?;`,
    [status, serverId ?? null, localId]
  )
}

async function getLastServerTs(roomId: string): Promise<string | null> {
  try {
    const res = _exec(`SELECT last_server_ts FROM sync_state WHERE room_id = ? LIMIT 1;`, [roomId])
    const rows = res.getAllSync() as any[]
    const ts = rows?.[0]?.last_server_ts
    return ts ? String(ts) : null
  } catch {
    return null
  }
}

async function setLastServerTs(roomId: string, ts: string) {
  try {
    await _exec(
      `INSERT INTO sync_state(room_id, last_server_ts) VALUES(?, ?)
       ON CONFLICT(room_id) DO UPDATE SET last_server_ts=excluded.last_server_ts;`,
      [roomId, ts]
    )
  } catch {}
}

async function getOutbox(roomId: string, limit = 200): Promise<Msg[]> {
  const res = _exec(
    `SELECT id, room_id, sender_id, content, created_at, server_id, status
     FROM messages_local
     WHERE room_id = ? AND status IN ('pending','failed')
     ORDER BY created_at ASC
     LIMIT ?;`,
    [roomId, limit]
  )
  return (res.getAllSync() as any[]) as Msg[]
}

async function getLatestLocalMessages(
  roomId: string,
  limit: number
): Promise<Msg[]> {
  const sql = `
    SELECT
      id,
      room_id,
      sender_id,
      content,
      created_at,
      server_id,
      status
    FROM messages_local
    WHERE room_id = ?
    ORDER BY created_at DESC
    LIMIT ?;
  `;

  const res = _exec(sql, [roomId, limit]);
  return res.getAllSync() as Msg[];
}

async function getOlderLocalMessages(
  roomId: string,
  beforeCreatedAt: string,
  limit: number
): Promise<Msg[]> {
  const sql = `
    SELECT
      id,
      room_id as room_id,
      sender_id as sender_id,
      content,
      created_at as created_at,
      server_id as server_id,
      status
    FROM messages_local
    WHERE room_id = ? AND created_at < ?
    ORDER BY created_at DESC
    LIMIT ?;
  `;

  const res = _exec(sql, [roomId, beforeCreatedAt, limit]);
  return res.getAllSync() as Msg[];
}



import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StatusBar,
  Text,
  TextInput,
  View,
  ViewToken,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { supabase } from '../supabase';
// ===== Step 1 helpers (simple & safe) =====
// Unique key for FlatList items (avoid duplicate key crash)
function uniqueMsgKey(m: any) {
  const sid = m?.server_id
  if (sid !== undefined && sid !== null && String(sid).length > 0) {
    return `msg-server-${String(sid)}`
  }
  const id = m?.id ? String(m.id) : 'noid'
  const ca = m?.created_at ? String(m.created_at) : 'nots'
  return `msg-local-${id}-${ca}`
}

function makeLocalId() {
  return `local-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

function toISO(date: Date) {
  return date.toISOString()
}

/* ================= TYPES ================= */

type Msg = {
  id: string
  room_id: string
  sender_id: string
  content: string
  created_at: string
  server_id?: string | null

  // 👇 thêm dòng này
  status?: 'pending' | 'sent' | 'failed'
}


type ChatItem =
  | { type: 'date'; key: string; label: string }
  | { type: 'msg'; key: string; msg: Msg }

type EmojiTab = 'emoji' | 'gifs' | 'stickers'

type EmojiCategory =
  | 'Recent'
  | 'Smileys'
  | 'People'
  | 'Animals'
  | 'Food'
  | 'Activities'
  | 'Travel'
  | 'Objects'
  | 'Symbols'
  | 'Flags'

/* ================= DATE HELPERS ================= */

function startOfDayLocal(d: Date) {
  const x = new Date(d)
  x.setHours(0, 0, 0, 0)
  return x
}

function isSameDay(a: Date, b: Date) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
}

function formatDateLabelSmart(iso: string): string | null {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null

  const today = startOfDayLocal(new Date())
  const msgDay = startOfDayLocal(d)

  if (isSameDay(msgDay, today)) return null

  const yesterday = new Date(today)
  yesterday.setDate(yesterday.getDate() - 1)
  if (isSameDay(msgDay, yesterday)) return 'Yesterday'

  return d.toLocaleDateString('en-US', { month: 'long', day: '2-digit', year: 'numeric' })
}

function formatTime24h(iso: string) {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
}

/* ================= BUILD ITEMS (DESC: newest first) ================= */

function buildChatItemsDesc(messages: Msg[]): ChatItem[] {
  const items: ChatItem[] = []
  let lastDayKey = ''

  // Expect messages already in DESC order (newest -> oldest) for performance.
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i]
    const d = new Date(m.created_at)
    if (Number.isNaN(d.getTime())) continue

    const dayKey = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`

    if (dayKey !== lastDayKey) {
      lastDayKey = dayKey
      const label = formatDateLabelSmart(m.created_at)
      if (label) items.push({ type: 'date', key: `date-${dayKey}`, label })
    }

    items.push({ type: 'msg', key: uniqueMsgKey(m), msg: m })
  }

  return items
}

/* ================= SCROLL MEMORY (ANCHOR) ================= */

const anchorKeyForRoom = (roomId: string) => `chat_anchor_v1:${roomId}`

/* ================= EMOJI DATA (INLINE, 1 FILE ONLY) ================= */

const EMOJI_CATEGORIES: { key: EmojiCategory; label: string; icon: string }[] = [
  { key: 'Recent', label: 'Recent', icon: '🕘' },
  { key: 'Smileys', label: 'Smileys', icon: '😄' },
  { key: 'People', label: 'People', icon: '🧑' },
  { key: 'Animals', label: 'Animals', icon: '🐶' },
  { key: 'Food', label: 'Food', icon: '🍔' },
  { key: 'Activities', label: 'Activities', icon: '⚽' },
  { key: 'Travel', label: 'Travel', icon: '🚗' },
  { key: 'Objects', label: 'Objects', icon: '💡' },
  { key: 'Symbols', label: 'Symbols', icon: '❤️' },
  { key: 'Flags', label: 'Flags', icon: '🏳️' },
]

const EMOJI_BY_CATEGORY: Record<Exclude<EmojiCategory, 'Recent'>, string[]> = {
  Smileys: [
    '😀','😁','😂','🤣','😃','😄','😅','😆','😉','😊','😋','😎','😍','😘','🥰','😗','😙','😚',
    '🙂','🤗','🤩','🤔','🫡','🤨','😐','😑','😶','🫥','🙄','😏','😣','😥','😮','🤐','😯','😪',
    '😫','🥱','😴','😌','😛','😜','😝','🤤','😒','😓','😔','😕','🫤','🙃','🫠','🤑','😲',
    '☹️','🙁','😖','😞','😟','😤','😢','😭','😦','😧','😨','😩','🤯','😬','😰','😱','🥵','🥶',
    '😳','🤪','😵','😵‍💫','🥴','😡','😠','🤬','😷','🤒','🤕','🤢','🤮','🤧','😇','🥳','🥸',
    '🤠','🤡','👻','💀','☠️','👽','🤖',
  ],
  People: [
    '👋','🤚','🖐️','✋','🖖','👌','🤌','🤏','✌️','🤞','🫰','🤟','🤘','🤙','👍','👎','✊','👊','🤛','🤜',
    '👏','🙌','🫶','👐','🤲','🙏','💪','🦾','🫵','👀','🧠','🫀','🫁','🦷','👅',
    '👶','🧒','👦','👧','🧑','👨','👩','🧔','👴','👵',
    '👮','🕵️','💂','👷','🤴','👸','🧙','🧝','🧛','🧟','🧞','🧜','🧚','🦸','🦹',
  ],
  Animals: [
    '🐶','🐱','🐭','🐹','🐰','🦊','🐻','🐼','🐻‍❄️','🐨','🐯','🦁','🐮','🐷','🐸','🐵',
    '🐔','🐧','🐦','🐤','🦆','🦉','🦇','🐺','🐗','🐴','🦄','🐝','🪲','🦋','🐌','🐞',
    '🐢','🐍','🦎','🐙','🦑','🦐','🦀','🐠','🐟','🐬','🦈','🐳','🐋',
  ],
  Food: [
    '🍏','🍎','🍐','🍊','🍋','🍌','🍉','🍇','🍓','🫐','🍒','🍑','🥭','🍍','🥥','🥝',
    '🍅','🥑','🥦','🥬','🥒','🌶️','🫑','🌽','🥕','🧄','🧅','🥔',
    '🍞','🥐','🥖','🥨','🧀','🥚','🍳','🥞','🧇',
    '🍔','🍟','🌭','🍕','🥪','🌮','🌯','🥙','🧆','🍝','🍜','🍲','🍛','🍣','🍱',
    '🍦','🍨','🍩','🍪','🎂','🍰','🧁','🍫','🍬','🍭','☕','🧋','🥤','🍺','🍻',
  ],
  Activities: [
    '⚽','🏀','🏈','⚾','🎾','🏐','🏉','🥏','🎱','🏓','🏸','🥊','🥋','⛳','🏹','🎣',
    '🎽','🛹','🛼','⛸️','🥌','🎿','🏂','🪂','🏋️','🤸','🧘','🏇','🏊','🚴','🚵',
    '🎮','🎲','🎯','🎳','🎸','🎹','🥁','🎺','🎷','🎻','🎨','🎭','🎬',
  ],
  Travel: [
    '🚗','🚕','🚙','🚌','🚎','🏎️','🚓','🚑','🚒','🚐','🛻','🚚','🚛','🚜','🛵','🏍️','🚲',
    '✈️','🛫','🛬','🛩️','🚁','🚀','🛰️','🚤','🛥️','⛵','🚢',
    '🗺️','🧭','🏔️','⛰️','🌋','🏖️','🏝️','🏜️','🏕️','🏟️','🏛️','🗽','🗼','🏰','🕌',
  ],
  Objects: [
    '⌚','📱','💻','⌨️','🖥️','🖨️','🧮','📷','📸','🎥','📹','📺','📻','🎙️','🎚️','🎛️',
    '💡','🔦','🕯️','🧯','🧰','🔧','🔨','🪛','⚙️','🔩','🧲',
    '💳','💰','💎','🔑','🗝️','🚪','🪑','🛏️','🛋️','🚿','🧻',
    '✉️','📩','📦','📌','📍','✏️','🖊️','📚','📓','📅','🗑️',
  ],
  Symbols: [
    '❤️','🧡','💛','💚','💙','💜','🖤','🤍','🤎','💔','❤️‍🔥','❤️‍🩹','💘','💝','💖','💗','💓','💞','💕',
    '✅','☑️','✔️','❌','❎','⚠️','⛔','🚫','💯','✨','⭐','🌟','🔥','💥','💫',
    '☀️','🌙','☁️','🌧️','⛈️','❄️','⚡',
  ],
  Flags: [
    '🏳️','🏴','🏁','🚩','🏳️‍🌈','🏳️‍⚧️',
    '🇻🇳','🇺🇸','🇬🇧','🇯🇵','🇰🇷','🇨🇳','🇫🇷','🇩🇪','🇮🇹','🇪🇸','🇷🇺','🇮🇳','🇨🇦','🇦🇺',
  ],
}

const ALL_EMOJIS: string[] = [...Object.values(EMOJI_BY_CATEGORY).flat()]

const RECENT_KEY = 'emoji_recent_v1'
const RECENT_LIMIT = 40

function clampRecent(list: string[]) {
  const seen = new Set<string>()
  const out: string[] = []
  for (const e of list) {
    if (!e) continue
    if (seen.has(e)) continue
    seen.add(e)
    out.push(e)
    if (out.length >= RECENT_LIMIT) break
  }
  return out
}

function labelForCategory(c: EmojiCategory) {
  const found = EMOJI_CATEGORIES.find((x) => x.key === c)
  return found?.label ?? c
}

/* ================= UI: Emoji Keyboard (Telegram-like) ================= */

function TabPill({
  active,
  label,
  onPress,
}: {
  active: boolean
  label: string
  onPress: () => void
}) {
  return (
    <Pressable
      onPress={onPress}
      style={{
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: 16,
        backgroundColor: active ? 'rgba(255,255,255,0.14)' : 'rgba(255,255,255,0.06)',
        borderWidth: 1,
        borderColor: active ? 'rgba(255,255,255,0.18)' : 'rgba(255,255,255,0.08)',
      }}
    >
      <Text style={{ color: 'rgba(255,255,255,0.92)', fontSize: 13, fontWeight: active ? '800' : '600' }}>
        {label}
      </Text>
    </Pressable>
  )
}

function IconChip({
  active,
  icon,
  onPress,
}: {
  active: boolean
  icon: string
  onPress: () => void
}) {
  return (
    <Pressable
      onPress={onPress}
      hitSlop={10}
      style={{
        width: 34,
        height: 34,
        borderRadius: 17,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: active ? 'rgba(255,255,255,0.14)' : 'rgba(255,255,255,0.06)',
        borderWidth: 1,
        borderColor: active ? 'rgba(255,255,255,0.18)' : 'rgba(255,255,255,0.08)',
      }}
    >
      <Text style={{ fontSize: 16 }}>{icon}</Text>
    </Pressable>
  )
}

/**
 * Panel inline giống Telegram:
 * - KHÔNG modal
 * - KHÔNG auto-close khi chọn emoji
 * - Tabs + category icons trong suốt
 */
function EmojiKeyboardPanel({
  open,
  height,
  tab,
  setTab,
  category,
  setCategory,
  query,
  setQuery,
  recent,
  onPickEmoji,
}: {
  open: boolean
  height: number
  tab: EmojiTab
  setTab: (t: EmojiTab) => void
  category: EmojiCategory
  setCategory: (c: EmojiCategory) => void
  query: string
  setQuery: (s: string) => void
  recent: string[]
  onPickEmoji: (emoji: string) => void
}) {
  const listRef = useRef<FlatList<string>>(null)

  const data = useMemo(() => {
    if (tab !== 'emoji') return []
    const q = query.trim()

    if (q.length > 0) {
      // MVP search: match by direct contains (emoji chars)
      // Upgrade: map emoji names -> keywords nếu bạn muốn search như Telegram.
      return ALL_EMOJIS.filter((e) => e.includes(q))
    }

    if (category === 'Recent') return recent
    return EMOJI_BY_CATEGORY[category as Exclude<EmojiCategory, 'Recent'>] || []
  }, [tab, query, category, recent])

  useEffect(() => {
    if (!open) return
    if (tab !== 'emoji') return
    requestAnimationFrame(() => {
      try {
        listRef.current?.scrollToOffset({ offset: 0, animated: false })
      } catch {}
    })
  }, [open, tab, category])

  if (!open) return null

  return (
    <View
      style={{
        height,
        backgroundColor: 'rgba(16,33,45,0.92)',
        borderTopWidth: 1,
        borderTopColor: 'rgba(255,255,255,0.08)',
      }}
    >
      {/* Tabs row */}
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10, paddingTop: 10, gap: 8 }}>
        <TabPill active={tab === 'emoji'} label="Emoji" onPress={() => setTab('emoji')} />
        <TabPill active={tab === 'gifs'} label="GIFs" onPress={() => setTab('gifs')} />
        <TabPill active={tab === 'stickers'} label="Stickers" onPress={() => setTab('stickers')} />
        <View style={{ flex: 1 }} />
        <View
          style={{
            width: 34,
            height: 34,
            borderRadius: 17,
            backgroundColor: 'rgba(255,255,255,0.06)',
            borderWidth: 1,
            borderColor: 'rgba(255,255,255,0.08)',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Text style={{ color: 'rgba(255,255,255,0.8)', fontSize: 16 }}>⚙️</Text>
        </View>
      </View>

      {tab === 'emoji' ? (
        <>
          {/* Search + categories */}
          <View style={{ paddingHorizontal: 10, paddingTop: 8, paddingBottom: 8, gap: 8 }}>
            <View
              style={{
                borderRadius: 14,
                backgroundColor: 'rgba(255,255,255,0.06)',
                borderWidth: 1,
                borderColor: 'rgba(255,255,255,0.08)',
                paddingHorizontal: 12,
                paddingVertical: 8,
              }}
            >
              <TextInput
                value={query}
                onChangeText={setQuery}
                placeholder="Search (MVP)"
                placeholderTextColor="rgba(255,255,255,0.35)"
                style={{ color: '#fff', fontSize: 14, padding: 0 }}
              />
            </View>

            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              {EMOJI_CATEGORIES.map((c) => (
                <IconChip
                  key={c.key}
                  active={category === c.key}
                  icon={c.icon}
                  onPress={() => {
                    setQuery('')
                    setCategory(c.key)
                  }}
                />
              ))}
            </View>

            <Text style={{ color: 'rgba(255,255,255,0.55)', fontSize: 12, marginTop: 2 }}>
              {category === 'Recent' ? 'Recently used' : labelForCategory(category)}
            </Text>
          </View>

          {/* Emoji grid */}
          <FlatList
            ref={listRef}
            data={data}
            keyExtractor={(e, i) => `${e}-${i}`}
            numColumns={8}
            contentContainerStyle={{ paddingHorizontal: 8, paddingBottom: 10 }}
            keyboardShouldPersistTaps="handled"
            renderItem={({ item }) => (
              <Pressable
                onPress={() => onPickEmoji(item)}
                style={{
                  width: `${100 / 8}%`,
                  aspectRatio: 1,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Text style={{ fontSize: 26 }}>{item}</Text>
              </Pressable>
            )}
            ListEmptyComponent={
              <View style={{ padding: 16 }}>
                <Text style={{ color: 'rgba(255,255,255,0.7)' }}>
                  {category === 'Recent' ? 'No recent emojis yet.' : 'Empty (MVP dataset).'}
                </Text>
              </View>
            }
          />
        </>
      ) : (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 18 }}>
          <Text style={{ color: 'rgba(255,255,255,0.9)', fontSize: 16, fontWeight: '800' }}>
            {tab === 'gifs' ? 'GIFs' : 'Stickers'}
          </Text>
          <Text style={{ color: 'rgba(255,255,255,0.6)', marginTop: 8, textAlign: 'center' }}>
            MVP: phần này để sau. UI/flow đã giống Telegram, chỉ cần nối API là có data.
          </Text>
        </View>
      )}
    </View>
  )
}

/* ================= SCREEN ================= */

export default function ChatScreen() {
  const router = useRouter()
  const params = useLocalSearchParams()

  const roomId = useMemo(() => {
    const raw = (params as any)?.roomId
    if (!raw) return ''
    if (Array.isArray(raw)) return String(raw[0] || '')
    return String(raw)
  }, [params])

  const title = useMemo(() => {
    const raw = (params as any)?.title
    if (!raw) return 'Chat'
    if (Array.isArray(raw)) return String(raw[0] || 'Chat')
    return String(raw)
  }, [params])

  const avatar = useMemo(() => {
    const raw = (params as any)?.avatar
    if (!raw) return ''
    if (Array.isArray(raw)) return String(raw[0] || '')
    return String(raw)
  }, [params])

  const [me, setMe] = useState<any>(null)
  const [messages, setMessages] = useState<Msg[]>([])
  const [text, setText] = useState('')

  const PAGE_SIZE = 50
  const [loadingMore, setLoadingMore] = useState(false)
  const [hasMore, setHasMore] = useState(true)
  const [syncing, setSyncing] = useState(false)
  const manualSync = async () => {
    if (syncing) return
    if (!roomId || !me?.id) return
    setSyncing(true)
    try {
      await dbInit().catch(() => {})

      // 1) PUSH outbox (pending/failed)
      const outbox = await getOutbox(roomId).catch(() => [])
      if (Array.isArray(outbox) && outbox.length) {
        for (const m of outbox) {
          try {
            const { data, error } = await supabase
              .from('messages')
              .insert({
                room_id: m.room_id,
                sender_id: m.sender_id,
                content: m.content,
                created_at: m.created_at, // keep local timestamp for easier merge
              })
              .select()
              .single()

            if (error) throw error

            const serverId = String((data as any)?.id)
            const serverCreatedAt = String((data as any)?.created_at ?? m.created_at)
            await replaceLocalIdWithServerId(m.id, serverId, serverCreatedAt).catch(() => {})
            setMessages((prev) => prev.map((x) => (String(x.id) === String(m.id) ? { ...x, id: serverId, server_id: serverId, created_at: serverCreatedAt, status: 'sent' as const } : x)))
          } catch {
            await updateLocalStatus(m.id, 'failed').catch(() => {})
            setMessages((prev) => prev.map((x) => (String(x.id) === String(m.id) ? { ...x, status: 'failed' as const } : x)))
          }
        }
      }

      // 2) PULL new messages since last_server_ts
      const lastTs = (await getLastServerTs(roomId).catch(() => null)) || '1970-01-01T00:00:00.000Z'
      const { data: newMsgs, error: pullErr } = await supabase
        .from('messages')
        .select('*')
        .eq('room_id', roomId)
        .gt('created_at', lastTs)
        .order('created_at', { ascending: true })
        .limit(500)

      if (pullErr) throw pullErr

      if (Array.isArray(newMsgs) && newMsgs.length) {
        for (const sm of newMsgs as any[]) {
          const sid = String(sm.id)
          await upsertLocalMessage({
            id: sid,
            room_id: String(sm.room_id),
            sender_id: String(sm.sender_id),
            content: String(sm.content ?? ''),
            created_at: String(sm.created_at),
            server_id: sid,
            status: 'sent',
          })
        }
        const newestTs = String((newMsgs as any[])[(newMsgs as any[]).length - 1]?.created_at)
        if (newestTs) await setLastServerTs(roomId, newestTs).catch(() => {})

        // reload latest from local to reflect merged results
        const latest = await getLatestLocalMessages(roomId, PAGE_SIZE).catch(() => [])
        const arr = Array.isArray(latest) ? latest : []
        setMessages(arr.sort((a: any, b: any) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()))
      }
    } finally {
      setSyncing(false)
    }
  }


  const [inputFocused, setInputFocused] = useState(false)
  const [showJumpDown, setShowJumpDown] = useState(false)

  // ✅ selection để insert emoji như gõ chữ
  const [selection, setSelection] = useState<{ start: number; end: number }>({ start: 0, end: 0 })

  // ✅ Emoji keyboard state
  const [emojiOpen, setEmojiOpen] = useState(false)
  const [emojiTab, setEmojiTab] = useState<EmojiTab>('emoji')
  const [emojiCategory, setEmojiCategory] = useState<EmojiCategory>('Recent')
  const [emojiQuery, setEmojiQuery] = useState('')
  const [recentEmojis, setRecentEmojis] = useState<string[]>([])

  // anchor restore
  const [savedAnchorKey, setSavedAnchorKey] = useState<string | null>(null)
  const [anchorReady, setAnchorReady] = useState(false)
  const didInitialRestoreRef = useRef(false)

  // newest/at-bottom
  const atLatestRef = useRef(true)

  const listRef = useRef<FlatList<ChatItem>>(null)
  const inputRef = useRef<TextInput>(null)

  const items = useMemo(() => buildChatItemsDesc(messages), [messages])
  const isMine = (m: Msg) => m.sender_id === me?.id

  const mergeDedupSortDesc = (a: Msg[], b: Msg[]) => {
    const map = new Map<string, Msg>()
    const put = (m: Msg) => {
      const key = String(m.server_id ?? m.id)
      map.set(key, m)
    }
    for (const m of a) put(m)
    for (const m of b) put(m)
    return Array.from(map.values()).sort((x, y) => new Date(y.created_at).getTime() - new Date(x.created_at).getTime())
  }

  const upsertMessage = (m: Msg) => {
    const normalized: Msg = {
      ...m,
      // if message comes from server (id bigint/uuid), we also store it as server_id
      server_id: (m.server_id ?? (m.id ? String(m.id) : null)) as any,
      status: (m.status ?? 'sent') as any,
    }

    // persist best-effort (offline cache)
    upsertLocalMessage({
      id: String(normalized.id),
      room_id: normalized.room_id,
      sender_id: normalized.sender_id,
      content: normalized.content,
      created_at: normalized.created_at,
      server_id: normalized.server_id ?? null,
      status: normalized.status ?? 'sent',
    }).catch(() => {})

    setMessages((prev) => {
      const mid = String(normalized.id)
      const sid = normalized.server_id !== null && normalized.server_id !== undefined ? String(normalized.server_id) : null

      const exists = prev.some((x) => {
        const xid = String(x.id)
        const xsid = x.server_id !== null && x.server_id !== undefined ? String(x.server_id) : null
        if (xid === mid) return true
        if (xsid && xsid === mid) return true
        if (sid && (xid === sid || (xsid && xsid === sid))) return true
        return false
      })

      if (exists) return prev
      // New incoming messages are usually the latest -> keep DESC order (newest first)
      return [normalized, ...prev]
    })
  }

  const jumpToLatest = (animated = true) => {
    requestAnimationFrame(() => {
      try {
        listRef.current?.scrollToOffset({ offset: 0, animated })
      } catch {}
    })
  }

  /* ================= anchor load/save ================= */

  const loadAnchor = async () => {
    if (!roomId) return
    try {
      const raw = await AsyncStorage.getItem(anchorKeyForRoom(roomId))
      setSavedAnchorKey(raw || null)
    } catch {
      setSavedAnchorKey(null)
    } finally {
      setAnchorReady(true)
    }
  }

  const saveAnchor = async (key: string) => {
    if (!roomId || !key) return
    try {
      await AsyncStorage.setItem(anchorKeyForRoom(roomId), key)
    } catch {}
  }

  useEffect(() => {
    didInitialRestoreRef.current = false
    setAnchorReady(false)
    setSavedAnchorKey(null)
    if (!roomId) return
    loadAnchor()
  }, [roomId])

  /* ================= viewability -> remember reading spot ================= */

  const viewabilityConfig = useRef({
    itemVisiblePercentThreshold: 20,
    minimumViewTime: 100,
  }).current

  const onViewableItemsChanged = useRef(
    ({ viewableItems }: { viewableItems: Array<ViewToken> }) => {
      let pick: ViewToken | null = null
      for (const v of viewableItems) {
        if (!v?.isViewable) continue
        if (typeof v.index !== 'number') continue
        if (!pick || (typeof pick.index === 'number' && v.index > pick.index)) pick = v
      }
      const key = (pick?.item as any)?.key
      if (key && typeof key === 'string') saveAnchor(key)
    }
  ).current

  /* ================= restore anchor ================= */

  const restoreToAnchorIfPossible = () => {
    if (didInitialRestoreRef.current) return
    if (!anchorReady) return
    if (!items.length) return

    didInitialRestoreRef.current = true

    if (!savedAnchorKey) {
      jumpToLatest(false)
      return
    }

    const idx = items.findIndex((it) => it.key === savedAnchorKey)
    if (idx < 0) {
      jumpToLatest(false)
      return
    }

    requestAnimationFrame(() => {
      try {
        listRef.current?.scrollToIndex({ index: idx, animated: false, viewPosition: 0.1 })
      } catch {
        setTimeout(() => {
          try {
            listRef.current?.scrollToIndex({ index: idx, animated: false, viewPosition: 0.1 })
          } catch {
            jumpToLatest(false)
          }
        }, 120)
      }
    })
  }

  /* ================= scroll tracking ================= */

  const onScroll = (ev: any) => {
    const e = ev?.nativeEvent
    if (!e) return
    const offsetY = e.contentOffset?.y ?? 0
    const nearLatest = offsetY <= 40
    atLatestRef.current = nearLatest
    setShowJumpDown(!nearLatest)
  }

  const loadMoreOlder = async () => {
    if (!roomId) return
    if (loadingMore) return
    if (!hasMore) return
    const oldest = messages[messages.length - 1]
    if (!oldest?.created_at) return

    setLoadingMore(true)
    try {
      // 1) local older first
      const localOlder = await getOlderLocalMessages(roomId, oldest.created_at, PAGE_SIZE)
      const localArr = Array.isArray(localOlder) ? localOlder : []

      let next = mergeDedupSortDesc(messages, localArr)

      // 2) if not enough locally, try server older (best-effort)
      const need = PAGE_SIZE - localArr.length
      if (need > 0) {
        const { data, error } = await supabase
          .from('messages')
          .select('*')
          .eq('room_id', roomId)
          .lt('created_at', oldest.created_at)
          .order('created_at', { ascending: false })
          .limit(need)

        if (!error && data && Array.isArray(data) && data.length > 0) {
          const serverOlder = (data as any[]).map((m) => {
            const sid = String(m.id)
            return { ...m, id: sid, server_id: sid, status: 'sent' as const } as Msg
          })

          // cache
          Promise.all(
            serverOlder.map((m) =>
              upsertLocalMessage({
                id: String(m.id),
                room_id: m.room_id,
                sender_id: m.sender_id,
                content: m.content,
                created_at: m.created_at,
                server_id: m.server_id ?? null,
                status: 'sent',
              }).catch(() => {})
            )
          ).catch(() => {})

          next = mergeDedupSortDesc(next, serverOlder)

          if (serverOlder.length < need) setHasMore(false)
        } else {
          // server not reachable or none
          if (localArr.length < PAGE_SIZE) setHasMore(false)
        }
      }

      setMessages(next)
      if (localArr.length < PAGE_SIZE && need <= 0) setHasMore(false)
    } catch {
      // ignore
    } finally {
      setLoadingMore(false)
    }
  }

  /* ================= me ================= */

  useEffect(() => {
    let mounted = true
    supabase.auth.getSession().then(({ data }) => {
      if (!mounted) return
      setMe(data.session?.user || null)
    })
    return () => {
      mounted = false
    }
  }, [])

  /* ================= load + realtime ================= */

  useEffect(() => {
    if (!me?.id || !roomId) return
    let alive = true

    const init = async () => {
      // 1) Local: load latest page first (fast)
      try {
        await dbInit()
        const local = await getLatestLocalMessages(roomId, PAGE_SIZE)
        const localArr = Array.isArray(local) ? local : []
        if (alive) {
          setMessages(
            localArr
              .map((m) => ({ ...m, status: (m as any).status ?? 'sent' }))
              .sort((x, y) => new Date(y.created_at).getTime() - new Date(x.created_at).getTime())
          )
          setHasMore(localArr.length >= PAGE_SIZE)
        }
      } catch {
        // ignore local errors
      }

      // 2) Server: fetch latest page (DESC) then merge (still fast)
      const { data, error } = await supabase
        .from('messages')
        .select('*')
        .eq('room_id', roomId)
        .order('created_at', { ascending: false })
        .limit(PAGE_SIZE)

      if (!alive) return
      if (error || !data) return

      const serverMsgs = (data as any[]).map((m) => {
        const sid = String(m.id)
        return { ...m, id: sid, server_id: sid, status: 'sent' as const } as Msg
      })

      // cache server messages (best-effort)
      Promise.all(
        serverMsgs.map((m) =>
          upsertLocalMessage({
            id: String(m.id),
            room_id: m.room_id,
            sender_id: m.sender_id,
            content: m.content,
            created_at: m.created_at,
            server_id: m.server_id ?? null,
            status: 'sent',
          }).catch(() => {})
        )
      ).catch(() => {})

      setMessages((prev) => mergeDedupSortDesc(prev, serverMsgs))
      // if server returns less than a page, there might be no more history
      if (serverMsgs.length < PAGE_SIZE) setHasMore(false)
    }

    init()

    const channel = supabase
      .channel(`room:${roomId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'messages', filter: `room_id=eq.${roomId}` },
        (payload) => {
          const m = payload.new as Msg
          ;(m as any).server_id = String((m as any).server_id ?? (m as any).id)
          ;(m as any).status = (m as any).status ?? 'sent'
          upsertMessage(m)
          setTimeout(() => {
            if (atLatestRef.current) jumpToLatest(true)
          }, 0)
        }
      )
      .subscribe()

    return () => {
      alive = false
      supabase.removeChannel(channel)
    }
  }, [me?.id, roomId])

  useEffect(() => {
    restoreToAnchorIfPossible()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anchorReady, items.length])

  /* ================= emoji recent load/save ================= */

  useEffect(() => {
    ;(async () => {
      try {
        const raw = await AsyncStorage.getItem(RECENT_KEY)
        const arr = raw ? (JSON.parse(raw) as string[]) : []
        setRecentEmojis(clampRecent(Array.isArray(arr) ? arr : []))
      } catch {
        setRecentEmojis([])
      }
    })()
  }, [])

  const persistRecent = async (emoji: string) => {
    const next = clampRecent([emoji, ...recentEmojis])
    setRecentEmojis(next)
    try {
      await AsyncStorage.setItem(RECENT_KEY, JSON.stringify(next))
    } catch {}
  }

  /* ================= emoji insertion (Telegram style) ================= */

  const insertEmoji = (emoji: string) => {
    if (!emoji) return

    setText((prev) => {
      const start = selection.start ?? prev.length
      const end = selection.end ?? start
      return prev.slice(0, start) + emoji + prev.slice(end)
    })

    const nextPos = (selection.start ?? 0) + emoji.length
    requestAnimationFrame(() => setSelection({ start: nextPos, end: nextPos }))
  }

  const onPickEmoji = (emoji: string) => {
    // ✅ Telegram: chọn emoji KHÔNG đóng panel
    insertEmoji(emoji)
    persistRecent(emoji)
  }

  const openEmoji = () => {
    Keyboard.dismiss()
    setEmojiOpen(true)
  }

  const closeEmojiAndOpenKeyboard = () => {
    setEmojiOpen(false)
    requestAnimationFrame(() => inputRef.current?.focus())
  }

  const toggleEmoji = () => {
    if (emojiOpen) closeEmojiAndOpenKeyboard()
    else openEmoji()
  }

  /* ================= guard ================= */

  if (!roomId) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: '#0b1720' }}>
        <StatusBar barStyle="light-content" />
        <View style={{ padding: 16 }}>
          <Text style={{ color: '#fff', fontSize: 18, fontWeight: '800' }}>Có lỗi</Text>
          <Text style={{ color: '#9fb2c1', marginTop: 8 }}>Không nhận được roomId.</Text>

          <Pressable
            onPress={() => router.back()}
            style={{
              marginTop: 14,
              alignSelf: 'flex-start',
              paddingHorizontal: 14,
              paddingVertical: 10,
              borderRadius: 10,
              backgroundColor: 'rgba(255,255,255,0.08)',
            }}
          >
            <Text style={{ color: '#fff', fontWeight: '700' }}>Back</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    )
  }

  async function send() {
    const content = text.trim()
    if (!content || !me?.id || !roomId) return

    setText('')

    // Ensure DB tables exist
    await dbInit().catch(() => {})

    // 1) Optimistic: local pending message
    const localId = makeLocalId()
    const now = toISO(new Date())

    const localMsg: Msg = {
      id: localId,
      room_id: roomId,
      sender_id: me.id,
      content,
      created_at: now,
      status: 'pending',
      server_id: null,
    }

    // Add to UI once
    upsertMessage(localMsg)

    // Persist locally
    await upsertLocalMessage({
      id: localMsg.id,
      room_id: localMsg.room_id,
      sender_id: localMsg.sender_id,
      content: localMsg.content,
      created_at: localMsg.created_at,
      server_id: null,
      status: 'pending',
    }).catch(() => {})

    setTimeout(() => {
      if (atLatestRef.current) jumpToLatest(true)
    }, 0)

    // 2) Best-effort push to Supabase
    const { data, error } = await supabase
      .from('messages')
      .insert({
        room_id: roomId,
        sender_id: me.id,
        content,
        created_at: now,
      })
      .select()
      .single()

    if (!error && data) {
      const serverId = String((data as any).id)
      const serverCreatedAt = String((data as any).created_at || now)

      // Update local cache
      await replaceLocalIdWithServerId(localId, serverId, serverCreatedAt).catch(() => {})

      // Update UI: migrate local id -> server id (avoid duplicates later)
      setMessages((prev) =>
        prev.map((m) =>
          m.id === localId
            ? {
                ...m,
                id: serverId,
                server_id: serverId,
                created_at: serverCreatedAt,
                status: 'sent' as const,
              }
            : m
        )
      )
    } else {
      await updateLocalStatus(localId, 'failed').catch(() => {})
      setMessages((prev) => prev.map((m) => (m.id === localId ? { ...m, status: 'failed' as const } : m)))
    }
  }

  async function retrySend(msg: Msg) {
    if (!me?.id || !roomId) return
    if (String(msg.sender_id) !== String(me.id)) return
    if (msg.status !== 'failed') return

    const localId = String(msg.id)
    const content = String(msg.content || '').trim()
    if (!content) return

    await dbInit().catch(() => {})

    // mark pending immediately
    setMessages((prev) => prev.map((m) => (m.id === localId ? { ...m, status: 'pending' as const } : m)))
    await updateLocalStatus(localId, 'pending').catch(() => {})

    const now = toISO(new Date())
    const createdAt = msg.created_at || now

    const { data, error } = await supabase
      .from('messages')
      .insert({
        room_id: roomId,
        sender_id: me.id,
        content,
        created_at: createdAt,
      })
      .select()
      .single()

    if (!error && data) {
      const serverId = String((data as any).id)
      const serverCreatedAt = String((data as any).created_at || createdAt)

      await replaceLocalIdWithServerId(localId, serverId, serverCreatedAt).catch(() => {})

      setMessages((prev) =>
        prev.map((m) =>
          m.id === localId
            ? {
                ...m,
                id: serverId,
                server_id: serverId,
                created_at: serverCreatedAt,
                status: 'sent' as const,
              }
            : m
        )
      )
    } else {
      await updateLocalStatus(localId, 'failed').catch(() => {})
      setMessages((prev) => prev.map((m) => (m.id === localId ? { ...m, status: 'failed' as const } : m)))
    }

  async function pullNewFromServer() {
    if (!roomId) return
    await dbInit().catch(() => {})
    const lastTs = (await getLastServerTs(roomId)) || '1970-01-01T00:00:00.000Z'

    const { data, error } = await supabase
      .from('messages')
      .select('*')
      .eq('room_id', roomId)
      .gt('created_at', lastTs)
      .order('created_at', { ascending: true })
      .limit(500)

    if (error || !data || !Array.isArray(data) || data.length === 0) return

    const pulled = (data as any[]).map((m) => {
      const sid = String(m.id)
      return { ...m, id: sid, server_id: sid, status: 'sent' as const } as Msg
    })

    // cache pulled (best-effort)
    for (const m of pulled) {
      await upsertLocalMessage({
        id: String(m.id),
        room_id: m.room_id,
        sender_id: m.sender_id,
        content: m.content,
        created_at: m.created_at,
        server_id: m.server_id ?? null,
        status: 'sent',
      }).catch(() => {})
    }

    // update sync cursor
    const newestTs = String(pulled[pulled.length - 1].created_at)
    await setLastServerTs(roomId, newestTs)

    // merge into UI
    setMessages((prev) => mergeDedupSortDesc(prev, pulled))
  }

  async function pushOutboxToServer() {
    if (!me?.id || !roomId) return
    await dbInit().catch(() => {})

    const outbox = await getOutbox(roomId, 200).catch(() => [])
    if (!outbox || !Array.isArray(outbox) || outbox.length === 0) return

    for (const msg of outbox) {
      // mark pending in UI + local
      const localId = String(msg.id)
      setMessages((prev) => prev.map((m) => (String(m.id) === localId ? { ...m, status: 'pending' as const } : m)))
      await updateLocalStatus(localId, 'pending').catch(() => {})

      const createdAt = msg.created_at || toISO(new Date())
      const content = String(msg.content || '').trim()
      if (!content) continue

      const { data, error } = await supabase
        .from('messages')
        .insert({
          room_id: roomId,
          sender_id: me.id,
          content,
          created_at: createdAt,
        })
        .select()
        .single()

      if (!error && data) {
        const serverId = String((data as any).id)
        const serverCreatedAt = String((data as any).created_at || createdAt)

        await replaceLocalIdWithServerId(localId, serverId, serverCreatedAt).catch(() => {})

        setMessages((prev) =>
          prev.map((m) =>
            String(m.id) === localId
              ? {
                  ...m,
                  id: serverId,
                  server_id: serverId,
                  created_at: serverCreatedAt,
                  status: 'sent' as const,
                }
              : m
          )
        )
      } else {
        await updateLocalStatus(localId, 'failed').catch(() => {})
        setMessages((prev) => prev.map((m) => (String(m.id) === localId ? { ...m, status: 'failed' as const } : m)))
      }
    }
  }

  async function manualSync() {
    if (syncing) return
    setSyncing(true)
    try {
      await pushOutboxToServer()
      await pullNewFromServer()
    } finally {
      setSyncing(false)
    }
  }
  }

// UI rule: focus => show send, not focus => mic
// : focus => show send, not focus => mic
  const showSend = inputFocused
  const canSend = text.trim().length > 0

  const getNeighborMsg = (index: number): Msg | null => {
    for (let i = index - 1; i >= 0; i--) {
      const it = items[i]
      if (it?.type === 'msg') return it.msg
    }
    return null
  }

  const getNextMsg = (index: number): Msg | null => {
    for (let i = index + 1; i < items.length; i++) {
      const it = items[i]
      if (it?.type === 'msg') return it.msg
    }
    return null
  }

  const emojiPanelHeight = 320

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: '#0b1720' }}>
      <StatusBar barStyle="light-content" />

      {/* TOP BAR */}
      <View
        style={{
          height: 56,
          paddingHorizontal: 12,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          backgroundColor: 'rgba(16,33,45,0.92)',
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Pressable onPress={() => router.back()} hitSlop={10} style={{ padding: 6 }}>
            <Ionicons name="chevron-back" size={26} color="#fff" />
          </Pressable>

          <Image
            source={{ uri: avatar || `https://i.pravatar.cc/200?u=${title}` }}
            style={{
              width: 34,
              height: 34,
              borderRadius: 17,
              marginLeft: 6,
              backgroundColor: 'rgba(255,255,255,0.12)',
            }}
          />

          <View style={{ marginLeft: 10, maxWidth: 220 }}>
            <Text style={{ color: '#fff', fontSize: 15, fontWeight: '800' }} numberOfLines={1}>
              {title}
            </Text>
            <Text style={{ color: '#54d67a', fontSize: 11 }}>last seen recently</Text>
          </View>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Pressable
            onPress={manualSync}
            disabled={syncing}
            hitSlop={10}
            style={{ padding: 8, opacity: syncing ? 0.5 : 1 }}
          >
            <Ionicons name="sync-outline" size={20} color="#fff" />
          </Pressable>

          <Pressable onPress={() => alert('Call (làm sau)')} hitSlop={10} style={{ padding: 8 }}>
            <Text style={{ color: '#fff', fontSize: 18 }}>📞</Text>
          </Pressable>
          <Pressable onPress={() => alert('Menu (làm sau)')} hitSlop={10} style={{ padding: 8 }}>
            <Text style={{ color: '#fff', fontSize: 20 }}>⋮</Text>
          </Pressable>
        </View>
      </View>

      {/* BODY */}
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <View style={{ flex: 1 }}>
          <FlatList
            ref={listRef}
            data={items}
            keyExtractor={(it) => it.key}
            inverted
keyboardShouldPersistTaps="handled"
            onScrollBeginDrag={() => Keyboard.dismiss()}
            onScroll={onScroll}
            scrollEventThrottle={16}
            onEndReached={loadMoreOlder}
            onEndReachedThreshold={0.25}
            viewabilityConfig={viewabilityConfig}
            onViewableItemsChanged={onViewableItemsChanged}
            contentContainerStyle={{ padding: 8 }}
            renderItem={({ item, index }) => {
              if (item.type === 'date') {
                return (
                  <View style={{ alignItems: 'center', marginVertical: 10 }}>
                    <View
                      style={{
                        paddingHorizontal: 12,
                        paddingVertical: 5,
                        borderRadius: 14,
                        backgroundColor: 'rgba(255,255,255,0.14)',
                      }}
                    >
                      <Text style={{ color: 'rgba(255,255,255,0.9)', fontSize: 13, fontWeight: '600' }}>
                        {item.label}
                      </Text>
                    </View>
                  </View>
                )
              }

              const m = item.msg
              const mine = isMine(m)
              const timeText = formatTime24h(m.created_at)

              const neighbor = getNeighborMsg(index)
              const sameSenderAsNeighbor = neighbor ? String(neighbor.sender_id) === String(m.sender_id) : false
              const topGap = neighbor ? (sameSenderAsNeighbor ? 2 : 12) : 8

              const nextMsg = getNextMsg(index)
              const sameSenderAsNext = nextMsg ? String(nextMsg.sender_id) === String(m.sender_id) : false

              // Telegram-ish grouping: reduce corner radius between consecutive bubbles
              const rBig = 18
              const rSmall = 6
              const bubbleRadii = mine
                ? {
                    borderTopLeftRadius: rBig,
                    borderTopRightRadius: sameSenderAsNeighbor ? rSmall : rBig,
                    borderBottomLeftRadius: rBig,
                    borderBottomRightRadius: sameSenderAsNext ? rSmall : rBig,
                  }
                : {
                    borderTopLeftRadius: sameSenderAsNeighbor ? rSmall : rBig,
                    borderTopRightRadius: rBig,
                    borderBottomLeftRadius: sameSenderAsNext ? rSmall : rBig,
                    borderBottomRightRadius: rBig,
                  }

              const showTail = !sameSenderAsNext

              const minBubbleW = mine ? 104 : 96
              const rightPad = mine ? 84 : 62

              return (
                <View
                  style={{
                    alignSelf: mine ? 'flex-end' : 'flex-start',
                    marginTop: topGap,
                    marginBottom: 1,
                    maxWidth: '86%',
                  }}
                >
                  <Pressable
                    onPress={() => {
                      if (mine && m.status === 'failed') retrySend(m)
                    }}
                    style={{
                      position: 'relative',
                      minWidth: minBubbleW,
                      backgroundColor: mine ? '#7a5cff' : 'rgba(255,255,255,0.08)',
                      ...bubbleRadii,
                      paddingHorizontal: 12,
                      paddingTop: 8,
                      paddingBottom: 8,
                      paddingRight: rightPad,
                    }}
                  >
                    {/* Tail */}
                    {showTail ? (
                      <View
                        pointerEvents="none"
                        style={
                          mine
                            ? {
                                position: 'absolute',
                                right: -6,
                                bottom: 2,
                                width: 0,
                                height: 0,
                                borderTopWidth: 10,
                                borderTopColor: mine ? '#7a5cff' : 'rgba(255,255,255,0.08)',
                                borderLeftWidth: 10,
                                borderLeftColor: 'transparent',
                                transform: [{ rotate: '45deg' }],
                              }
                            : {
                                position: 'absolute',
                                left: -6,
                                bottom: 2,
                                width: 0,
                                height: 0,
                                borderTopWidth: 10,
                                borderTopColor: 'rgba(255,255,255,0.08)',
                                borderRightWidth: 10,
                                borderRightColor: 'transparent',
                                transform: [{ rotate: '-45deg' }],
                              }
                        }
                      />
                    ) : null}

                    <Text style={{ color: '#fff', fontSize: 17, lineHeight: 20 }}>{m.content}</Text>

                    <View
                      style={{
                        position: 'absolute',
                        right: 8,
                        bottom: 6,
                        flexDirection: 'row',
                        alignItems: 'flex-end',
                      }}
                      pointerEvents="none"
                    >
                      <Text style={{ color: 'rgba(255,255,255,0.6)', fontSize: 12, lineHeight: 12 }}>
                        {timeText}
                      </Text>

                      {mine && (
  <View style={{ flexDirection: 'row', alignItems: 'center', marginLeft: 3 }}>
    {m.status === 'pending' ? (
      <Ionicons name="time-outline" size={12} color="rgba(255,255,255,0.6)" />
    ) : m.status === 'failed' ? (
      <Ionicons name="alert-circle-outline" size={12} color="rgba(255,255,255,0.6)" />
    ) : (
      <>
        <Ionicons
          name="checkmark"
          size={12}
          color="rgba(255,255,255,0.6)"
          style={{ marginRight: -5 }}
        />
        <Ionicons name="checkmark" size={12} color="rgba(255,255,255,0.6)" />
      </>
    )}
  </View>
)}
                    </View>
                  </Pressable>
                </View>
              )
            }}
          />

          {showJumpDown ? (
            <Pressable
              onPress={() => {
                jumpToLatest(true)
                setShowJumpDown(false)
              }}
              style={{
                position: 'absolute',
                right: 14,
                bottom: 14,
                width: 44,
                height: 44,
                borderRadius: 22,
                backgroundColor: 'rgba(255,255,255,0.14)',
                borderWidth: 1,
                borderColor: 'rgba(255,255,255,0.12)',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Ionicons name="arrow-down" size={20} color="#fff" />
            </Pressable>
          ) : null}
        </View>

        {/* ✅ Emoji keyboard panel (inline, KHÔNG auto-close) */}
        <EmojiKeyboardPanel
          open={emojiOpen}
          height={emojiPanelHeight}
          tab={emojiTab}
          setTab={setEmojiTab}
          category={emojiCategory}
          setCategory={setEmojiCategory}
          query={emojiQuery}
          setQuery={setEmojiQuery}
          recent={recentEmojis}
          onPickEmoji={onPickEmoji}
        />

        {/* INPUT BAR */}
        <View style={{ padding: 10, backgroundColor: 'rgba(16,33,45,0.92)' }}>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'flex-end',
              borderRadius: 22,
              paddingHorizontal: 12,
              paddingVertical: 10,
              backgroundColor: 'rgba(255,255,255,0.06)',
              borderWidth: 1,
              borderColor: 'rgba(255,255,255,0.08)',
            }}
          >
            {/* ✅ Toggle emoji/keyboard giống Telegram */}
            <Pressable onPress={toggleEmoji} hitSlop={10} style={{ paddingHorizontal: 6 }}>
              <Text style={{ fontSize: 18, color: 'rgba(255,255,255,0.9)' }}>{emojiOpen ? '⌨️' : '🙂'}</Text>
            </Pressable>

            <TextInput
              ref={inputRef}
              value={text}
              onChangeText={setText}
              placeholder="Message"
              placeholderTextColor="rgba(255,255,255,0.35)"
              multiline
              onFocus={() => setInputFocused(true)}
              onBlur={() => setInputFocused(false)}
              selection={selection}
              onSelectionChange={(e) => setSelection(e.nativeEvent.selection)}
              style={{
                flex: 1,
                flexShrink: 1,
                minWidth: 10,
                color: '#fff',
                fontSize: 17,
                padding: 0,
                marginHorizontal: 6,
                maxHeight: 110,
                lineHeight: 20,
              }}
            />

            <Pressable onPress={() => alert('Attach (làm sau)')} hitSlop={10} style={{ paddingHorizontal: 8 }}>
              <Text style={{ color: 'rgba(255,255,255,0.75)', fontSize: 18 }}>📎</Text>
            </Pressable>

            {/* Right slot: Mic OR Send */}
            {showSend ? (
              <Pressable
                onPress={canSend ? send : undefined}
                hitSlop={10}
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 16,
                  marginLeft: 2,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: canSend ? '#2f80ff' : 'rgba(255,255,255,0.12)',
                }}
              >
                <Ionicons name="send" size={16} color={canSend ? '#fff' : 'rgba(255,255,255,0.5)'} />
              </Pressable>
            ) : (
              <Pressable onPress={() => alert('Mic (làm sau)')} hitSlop={10} style={{ paddingHorizontal: 6 }}>
                <Text style={{ color: 'rgba(255,255,255,0.75)', fontSize: 18 }}>🎙️</Text>
              </Pressable>
            )}
          </View>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  )
}