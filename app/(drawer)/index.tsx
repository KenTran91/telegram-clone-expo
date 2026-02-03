import { DrawerActions, useNavigation } from '@react-navigation/native'
import { useRouter } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons'
import StoriesRow from '../../components/StoriesRow'
import {
  Animated,
  FlatList,
  Image,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native'
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'
import { supabase } from '../../supabase'

type Profile = {
  id: string
  username?: string | null
  email?: string | null
  avatar_url?: string | null
}

type ChatRow = {
  other: Profile
  roomId?: string
  lastText?: string
  lastAt?: string
  unread?: number
}

function formatTime(ts?: string | null) {
  if (!ts) return ''
  const d = new Date(ts)
  const now = new Date()
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()

  if (sameDay) {
    const hh = String(d.getHours()).padStart(2, '0')
    const mm = String(d.getMinutes()).padStart(2, '0')
    return `${hh}:${mm}`
  }
  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']
  return `${months[d.getMonth()]} ${String(d.getDate()).padStart(2, '0')}`
}

function StoryItem({
  title,
  imageUri,
  showPlus,
  ring,
  verified,
  onPress,
}: {
  title: string
  imageUri: string
  showPlus?: boolean
  ring?: boolean
  verified?: boolean
  onPress?: () => void
}) {
  return (
    <Pressable onPress={onPress} style={styles.storyItem}>
      <View style={styles.storyAvatarWrap}>
        {ring ? (
          <View style={styles.storyRing}>
            <View style={styles.storyRingInner} />
          </View>
        ) : null}

        <Image source={{ uri: imageUri }} style={styles.storyAvatar} />

        {showPlus ? (
          <View style={styles.storyPlus}>
            <Ionicons name="add" size={16} color="#07202f" />
          </View>
        ) : null}

        {verified ? (
          <View style={styles.verifiedDot}>
            <Ionicons name="checkmark-circle" size={14} color="#07202f" />
          </View>
        ) : null}
      </View>

      <Text numberOfLines={1} style={styles.storyTitle}>
        {title}
      </Text>
    </Pressable>
  )
}

export default function UsersScreen() {
  const router = useRouter()
  const navigation = useNavigation()
  const insets = useSafeAreaInsets()

  const [me, setMe] = useState<any>(null)
  const myId = me?.id as string | undefined

  const [profiles, setProfiles] = useState<Profile[]>([])
  const [rows, setRows] = useState<ChatRow[]>([])
  const [errText, setErrText] = useState('')

  const fabAnim = useRef(new Animated.Value(1)).current
  const lastScrollY = useRef(0)

  const showFab = () => {
    Animated.timing(fabAnim, { toValue: 1, duration: 180, useNativeDriver: true }).start()
  }
  const hideFab = () => {
    Animated.timing(fabAnim, { toValue: 0, duration: 180, useNativeDriver: true }).start()
  }

  // session (nếu mất session -> về /)
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      const u = data.session?.user ?? null
      setMe(u)
      if (!u) router.replace('/')
    })
    const { data: sub } = supabase.auth.onAuthStateChange((_e, session) => {
      const u = session?.user ?? null
      setMe(u)
      if (!u) router.replace('/')
    })
    return () => sub.subscription.unsubscribe()
  }, [])

  // load profiles + build rows (MVP: làm 1 flow để chắc chắn có data)
useEffect(() => {
  if (!myId) return

  let alive = true

  ;(async () => {
    try {
      setErrText('')

      // 1) load profiles
      const { data: profs, error: pErr } = await supabase
        .from('profiles')
        .select('id, username, email, avatar_url')
        .neq('id', myId)
        .order('username', { ascending: true })

      if (pErr) throw pErr
      

      if (!alive) return
      setProfiles(profs || [])

      // ✅ nếu không có user thì set rows rỗng luôn
      if (!profs?.length) {
        setRows([])
        return
      }

      // 2) get my room ids
      const { data: myRooms, error: e1 } = await supabase
        .from('room_members')
        .select('room_id')
        .eq('user_id', myId)

      if (e1) throw e1

      const roomIds = (myRooms || []).map((r: any) => r.room_id).filter(Boolean)

      // 3) build rows
      const base: ChatRow[] = (profs || []).map((p: any) => ({
        other: p,
        roomId: undefined,
        lastText: 'Tap to chat',
        lastAt: '',
        unread: 0,
      }))

      // nếu chưa có room nào thì khỏi query shared/lastMsg
      if (!roomIds.length) {
        if (!alive) return
        setRows(base)
        return
      }

      const out: ChatRow[] = []
      for (const r of base) {
        const otherId = r.other.id

        const { data: shared, error: e2 } = await supabase
          .from('room_members')
          .select('room_id')
          .eq('user_id', otherId)
          .in('room_id', roomIds)
          .limit(1)

        if (e2) throw e2

        const roomId = shared?.[0]?.room_id
        if (!roomId) {
          out.push(r)
          continue
        }

        const { data: lastMsg, error: e3 } = await supabase
          .from('messages')
          .select('content, created_at')
          .eq('room_id', roomId)
          .order('created_at', { ascending: false })
          .limit(1)

        if (e3) throw e3

        const last = lastMsg?.[0]
        out.push({
          ...r,
          roomId,
          lastText: last?.content || 'No messages yet…',
          lastAt: formatTime(last?.created_at),
          unread: 0,
        })
      }

      if (!alive) return
      setRows(out)
    } catch (e: any) {
      if (!alive) return
      setErrText(e?.message ? String(e.message) : 'Unknown error')
      setProfiles([])
      setRows([])
    }
  })()

  return () => {
    alive = false
  }
}, [myId])


  

  async function openChat(row: ChatRow) {
    if (!myId) return
    const other = row.other

    const otherName = other.username ?? other.email ?? 'Chat'
    const otherAvatar = other.avatar_url || `https://i.pravatar.cc/200?u=${other.id}`

    if (row.roomId) {
      router.push({
        pathname: '/chat',
        params: { roomId: row.roomId, title: otherName, avatar: otherAvatar },
      })
      return
    }

    const { data: room, error: e1 } = await supabase.from('rooms').insert({}).select().single()
    if (e1) return alert(e1.message)

    const { error: e2 } = await supabase.from('room_members').insert([
      { room_id: room.id, user_id: myId },
      { room_id: room.id, user_id: other.id },
    ])
    if (e2) return alert(e2.message)

    router.push({
      pathname: '/chat',
      params: { roomId: room.id, title: otherName, avatar: otherAvatar },
    })
  }

  async function signOut() {
    await supabase.auth.signOut()
    router.replace('/')
  }

  return (
    <SafeAreaView style={styles.root}>
      <StatusBar barStyle="light-content" />

      {/* Header */}
      <View style={[styles.header, { paddingTop: Math.max(6, insets.top) }]}>
        <Pressable
          onPress={() => navigation.dispatch(DrawerActions.openDrawer())}
          style={styles.headerIcon}
        >
          <Ionicons name="menu" size={26} color="#fff" />
        </Pressable>


        <Text style={styles.headerTitle}>Telegram</Text>

        <Pressable onPress={() => alert('Search (làm sau)')} style={styles.headerIcon}>
          <Ionicons name="search" size={24} color="#fff" />
        </Pressable>
      </View>

      {/* STORIES ROW */}
      <View style={styles.storiesWrap}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.storiesContent}>
          <StoryItem
            title="My Story"
            imageUri={`https://i.pravatar.cc/200?u=${myId}`}
            showPlus
            onPress={() => alert('My Story (làm sau)')}
          />

          <StoryItem
            title="Telegram"
            imageUri="https://telegram.org/img/t_logo.png?1"
            ring
            verified
            onPress={() => alert('Telegram Story (làm sau)')}
          />

          {profiles.slice(0, 14).map((p) => (
            <StoryItem
              key={p.id}
              title={(p.username || p.email || 'User').slice(0, 10)}
              imageUri={`https://i.pravatar.cc/200?u=${p.id}`}
              ring
              onPress={() => alert('Story (làm sau)')}
            />
          ))}
        </ScrollView>
      </View>

      {errText ? (
        <View style={{ paddingHorizontal: 14, paddingVertical: 10 }}>
          <Text style={{ color: '#ff7b7b', fontWeight: '800' }}>Có lỗi:</Text>
          <Text style={{ color: '#ffb3b3', marginTop: 6 }}>{errText}</Text>
        </View>
      ) : null}

      <FlatList
        data={rows}
        onScroll={(e) => {
          const y = e.nativeEvent.contentOffset.y
          const dy = y - lastScrollY.current
          if (dy > 10) hideFab()
          if (dy < -10) showFab()
          lastScrollY.current = y
        }}
        scrollEventThrottle={16}
        keyExtractor={(r) => r.other.id}
        contentContainerStyle={{ paddingBottom: 110 }}
        ItemSeparatorComponent={() => <View style={styles.sep} />}
        renderItem={({ item }) => {
          const name = item.other.username || item.other.email || 'User'
          return (
            <Pressable style={styles.row} android_ripple={{ color: 'rgba(255,255,255,0.08)' }} onPress={() => openChat(item)}>
              <Image
                source={{ uri: item.other.avatar_url || `https://i.pravatar.cc/100?u=${item.other.id}` }}
                style={styles.avatar}
              />

              <View style={{ flex: 1, minWidth: 0 }}>
                <View style={styles.rowTop}>
                  <Text numberOfLines={1} style={styles.rowTitle}>
                    {name}
                  </Text>
                  <Text style={styles.rowTime}>{item.lastAt}</Text>
                </View>

                <View style={styles.rowBottom}>
                  <Text numberOfLines={1} style={styles.rowSub}>
                    {item.lastText}
                  </Text>

                  {item.unread ? (
                    <View style={styles.badge}>
                      <Text style={styles.badgeText}>{item.unread}</Text>
                    </View>
                  ) : null}
                </View>
              </View>
            </Pressable>
          )
        }}
        ListEmptyComponent={() => (
          <View style={{ padding: 18 }}>
            <Text style={{ color: '#fff', fontWeight: '800', fontSize: 16 }}>Không có user nào</Text>
            <Text style={{ color: '#9fb2c1', marginTop: 8 }}>
              Hãy tạo thêm account khác hoặc kiểm tra RLS/policy.
            </Text>
          </View>
        )}
      />

      {/* FAB */}
      <Animated.View
        style={{
          transform: [
            {
              translateY: fabAnim.interpolate({ inputRange: [0, 1], outputRange: [80, 0] }),
            },
          ],
          opacity: fabAnim,
        }}
      >
        <Pressable
        onPress={() => router.push('/new-message')}
        style={[styles.fab, { bottom: 20 + insets.bottom }]}
      >
        <MaterialCommunityIcons name="pencil" size={24} color="#0b141a" />
      </Pressable>
      </Animated.View>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0f1b24' },

  header: {
    height: 56,
    paddingHorizontal: 10,
    backgroundColor: '#1b2a36',
    flexDirection: 'row',
    alignItems: 'center',
  },
  headerTitle: {
    flex: 1,
    color: '#fff',
    fontSize: 20,
    fontWeight: '700',
    textAlign: 'left',
    paddingLeft: 6,
  },
  headerIcon: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },

  storiesWrap: {
    paddingTop: 8,
    paddingBottom: 10,
    backgroundColor: '#1b2a36',
  },
  storiesContent: {
    paddingHorizontal: 12,
    gap: 14,
    alignItems: 'center',
  },
  storyItem: { width: 78, alignItems: 'center', gap: 8 },
  storyAvatarWrap: { width: 64, height: 64, alignItems: 'center', justifyContent: 'center' },
  storyRing: {
    position: 'absolute',
    width: 64,
    height: 64,
    borderRadius: 32,
    borderWidth: 2.5,
    borderColor: '#2ecb71',
    alignItems: 'center',
    justifyContent: 'center',
  },
  storyRingInner: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: '#1b2a36',
  },
  storyAvatar: { width: 56, height: 56, borderRadius: 28, backgroundColor: '#22303c' },
  storyPlus: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#5cb6ff',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: '#1b2a36',
  },
  storyPlusText: { color: '#07202f', fontWeight: '900', fontSize: 14, marginTop: -1 },
  storyTitle: { color: 'rgba(255,255,255,0.86)', fontSize: 12 },

  verifiedDot: {
    position: 'absolute',
    right: -1,
    bottom: -1,
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: '#5cb6ff',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: '#1b2a36',
  },
  verifiedDotText: { color: '#07202f', fontWeight: '900', fontSize: 11, marginTop: -1 },

  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 11,
    gap: 12,
    backgroundColor: '#0f1b24',
  },
  sep: { height: 1, backgroundColor: 'rgba(255,255,255,0.06)', marginLeft: 82 },

  avatar: { width: 56, height: 56, borderRadius: 28, backgroundColor: '#22303c' },

  rowTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  rowTitle: { color: '#fff', fontSize: 17, fontWeight: '700', flex: 1, minWidth: 0 },
  rowTime: { color: 'rgba(255,255,255,0.45)', fontSize: 12 },

  rowBottom: { flexDirection: 'row', alignItems: 'center', marginTop: 3, gap: 10 },
  rowSub: { color: 'rgba(255,255,255,0.55)', fontSize: 13, flex: 1, minWidth: 0 },

  badge: {
    minWidth: 28,
    height: 22,
    borderRadius: 11,
    paddingHorizontal: 7,
    backgroundColor: '#5cb6ff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { color: '#07202f', fontWeight: '900', fontSize: 12 },

  fab: {
    position: 'absolute',
    right: 18,
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: '#5cb6ff',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 6 },
    elevation: 8,
  },
})
