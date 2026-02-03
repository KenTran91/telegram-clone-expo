// components/EmojiKeyboardPanel.tsx
import AsyncStorage from '@react-native-async-storage/async-storage'
import { useEffect, useMemo, useRef, useState } from 'react'
import { FlatList, Pressable, Text, TextInput, View } from 'react-native'
import { ALL_EMOJIS, EMOJI_BY_CATEGORY, EMOJI_CATEGORIES, EmojiCategory } from '../constants/emoji'

type EmojiTab = 'emoji' | 'gifs' | 'stickers'

const RECENT_KEY = 'emoji_recent_v1'
const RECENT_LIMIT = 36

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

export default function EmojiKeyboardPanel({
  open,
  height,
  onPickEmoji,
}: {
  open: boolean
  height: number
  onPickEmoji: (emoji: string) => void
}) {
  const [tab, setTab] = useState<EmojiTab>('emoji')
  const [category, setCategory] = useState<EmojiCategory>('Recent')
  const [query, setQuery] = useState('')
  const [recent, setRecent] = useState<string[]>([])
  const listRef = useRef<FlatList<string>>(null)

  useEffect(() => {
    if (!open) return
    ;(async () => {
      try {
        const raw = await AsyncStorage.getItem(RECENT_KEY)
        const arr = raw ? (JSON.parse(raw) as string[]) : []
        setRecent(clampRecent(Array.isArray(arr) ? arr : []))
      } catch {
        setRecent([])
      }
    })()
  }, [open])

  const data = useMemo(() => {
    if (tab !== 'emoji') return []

    const q = query.trim()

    // category set
    let base: string[] = []
    if (category === 'Recent') base = recent
    else base = EMOJI_BY_CATEGORY[category as Exclude<EmojiCategory, 'Recent'>] || []

    // if searching: ignore category, search over all
    if (q.length > 0) {
      const lower = q.toLowerCase()
      // NOTE: emoji itself has no name; “search” MVP => match by emoji char is meaningless.
      // To still feel Telegram-ish, we do a simple contains on a prebuilt pool: allow user paste emoji or part of it.
      // You can upgrade later using an emoji-name dataset.
      return ALL_EMOJIS.filter((e) => e.includes(lower))
    }

    return base
  }, [tab, category, query, recent])

  const persistRecent = async (emoji: string) => {
    const next = clampRecent([emoji, ...recent])
    setRecent(next)
    try {
      await AsyncStorage.setItem(RECENT_KEY, JSON.stringify(next))
    } catch {}
  }

  const pick = (emoji: string) => {
    // ✅ Telegram: chọn emoji KHÔNG đóng panel
    onPickEmoji(emoji)
    persistRecent(emoji)
  }

  // when category changes, scroll grid to top (Telegram feel)
  useEffect(() => {
    if (!open) return
    if (tab !== 'emoji') return
    requestAnimationFrame(() => {
      try {
        listRef.current?.scrollToOffset({ offset: 0, animated: false })
      } catch {}
    })
  }, [category, tab, open])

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
      {/* Top row: Tabs */}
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
          {/* Search + Category icons */}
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

            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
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

            {/* Label like Telegram (optional) */}
            <Text style={{ color: 'rgba(255,255,255,0.55)', fontSize: 12, marginTop: 2 }}>
              {category === 'Recent' ? 'Recently used' : cLabel(category)}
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
                onPress={() => pick(item)}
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
                  {category === 'Recent'
                    ? 'No recent emojis yet.'
                    : 'Nothing here (MVP dataset). Add more emojis in constants/emoji.ts'}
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

function cLabel(c: EmojiCategory) {
  const found = EMOJI_CATEGORIES.find((x) => x.key === c)
  return found?.label ?? c
}
