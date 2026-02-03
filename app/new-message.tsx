// app/new-message.tsx
import { Ionicons } from '@expo/vector-icons'
import { useFocusEffect } from '@react-navigation/native'
import { useRouter } from 'expo-router'
import { useCallback, useMemo, useState } from 'react'
import {
    FlatList,
    Image,
    Pressable,
    StatusBar,
    Text,
    TextInput,
    View,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { supabase } from '../supabase'

type Profile = {
  id: string
  username: string | null
  email: string | null
  avatar_url: string | null
}

export default function NewMessageScreen() {
  const router = useRouter()

  const [me, setMe] = useState<any>(null)
  const [users, setUsers] = useState<Profile[]>([])
  const [q, setQ] = useState('')
  const [loading, setLoading] = useState(true)
  const [errText, setErrText] = useState('')

  const loadAll = useCallback(async () => {
    setErrText('')
    setLoading(true)

    // 1) get session
    const { data: sessData, error: sessErr } = await supabase.auth.getSession()
    if (sessErr) {
      setLoading(false)
      setErrText('Session error: ' + sessErr.message)
      setUsers([])
      return
    }

    const user = sessData.session?.user || null
    setMe(user)

    if (!user?.id) {
      // mất session -> về login
      setLoading(false)
      setUsers([])
      router.replace('/')
      return
    }

    // 2) load profiles
    const { data, error } = await supabase
      .from('profiles')
      .select('id, username, email, avatar_url')
      .neq('id', user.id)
      .order('username', { ascending: true })

    setLoading(false)

    if (error) {
      setErrText('Load profiles error: ' + error.message)
      setUsers([])
      return
    }

    setUsers((data as any) || [])
  }, [router])

  // ✅ mỗi lần vào screen này đều reload để chắc chắn có data
  useFocusEffect(
    useCallback(() => {
      loadAll()
    }, [loadAll])
  )

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase()
    if (!s) return users
    return users.filter((u) => {
      const name = (u.username || '').toLowerCase()
      const email = (u.email || '').toLowerCase()
      return name.includes(s) || email.includes(s)
    })
  }, [users, q])

  async function openChatWith(user: Profile) {
    if (!me?.id) return

    // A) find my room ids
    const { data: myMembers, error: e1 } = await supabase
      .from('room_members')
      .select('room_id')
      .eq('user_id', me.id)

    if (e1) return alert('Load room_members lỗi: ' + e1.message)

    const myRoomIds = (myMembers || []).map((x: any) => x.room_id).filter(Boolean)

    // B) find shared room with other user
    let sharedRoomId: string | null = null
    if (myRoomIds.length > 0) {
      const { data: otherMembers, error: e2 } = await supabase
        .from('room_members')
        .select('room_id')
        .eq('user_id', user.id)
        .in('room_id', myRoomIds)
        .limit(1)

      if (e2) return alert('Find shared room lỗi: ' + e2.message)

      sharedRoomId = (otherMembers?.[0] as any)?.room_id || null
    }

    // C) create room if not exist
    if (!sharedRoomId) {
      const { data: room, error: e3 } = await supabase
        .from('rooms')
        .insert({})
        .select()
        .single()

      if (e3) return alert('Create room lỗi: ' + e3.message)

      const roomId = (room as any)?.id as string

      const { error: e4 } = await supabase.from('room_members').insert([
        { room_id: roomId, user_id: me.id },
        { room_id: roomId, user_id: user.id },
      ])

      if (e4) return alert('Insert room_members lỗi: ' + e4.message)

      sharedRoomId = roomId
    }

    // D) push chat
    router.push({
      pathname: '/chat',
      params: {
        roomId: sharedRoomId,
        title: user.username || user.email || 'Chat',
        avatar: user.avatar_url || '',
      },
    })
  }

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
          backgroundColor: 'rgba(16, 33, 45, 0.92)',
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Pressable onPress={() => router.back()} hitSlop={10} style={{ padding: 6, marginLeft: 2 }}>
            <Ionicons name="chevron-back" size={26} color="#fff" />
          </Pressable>

          <Text style={{ color: '#fff', fontSize: 18, fontWeight: '900' }}>New Message</Text>
        </View>

        <Pressable onPress={loadAll} style={{ padding: 8 }}>
          <Ionicons name="refresh" size={18} color="#fff" />
        </Pressable>
      </View>

      {/* SEARCH */}
      <View style={{ padding: 12 }}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            borderRadius: 14,
            paddingHorizontal: 10,
            paddingVertical: 10,
            backgroundColor: 'rgba(255,255,255,0.06)',
            borderWidth: 1,
            borderColor: 'rgba(255,255,255,0.08)',
            gap: 8,
          }}
        >
          <Ionicons name="search" size={18} color="rgba(255,255,255,0.7)" />
          <TextInput
            value={q}
            onChangeText={setQ}
            placeholder="Search"
            placeholderTextColor="rgba(255,255,255,0.35)"
            style={{ flex: 1, color: '#fff', fontSize: 16, padding: 0 }}
          />
          {q.trim().length > 0 ? (
            <Pressable onPress={() => setQ('')} hitSlop={10} style={{ padding: 4 }}>
              <Ionicons name="close-circle" size={18} color="rgba(255,255,255,0.6)" />
            </Pressable>
          ) : null}
        </View>
      </View>

      {/* ERROR */}
      {errText ? (
        <View style={{ paddingHorizontal: 12, paddingBottom: 8 }}>
          <Text style={{ color: '#ff7b7b', fontWeight: '800' }}>Có lỗi:</Text>
          <Text style={{ color: '#ffb3b3', marginTop: 6 }}>{errText}</Text>
        </View>
      ) : null}

      {/* LIST */}
      <FlatList
        data={filtered}
        keyExtractor={(u) => u.id}
        contentContainerStyle={{ paddingBottom: 16 }}
        renderItem={({ item }) => {
          const name = item.username || item.email || 'User'
          const ava = item.avatar_url || `https://i.pravatar.cc/200?u=${item.id}`
          return (
            <Pressable
              onPress={() => openChatWith(item)}
              style={{
                paddingHorizontal: 12,
                paddingVertical: 10,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
              }}
            >
              <Image
                source={{ uri: ava }}
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: 22,
                  backgroundColor: 'rgba(255,255,255,0.12)',
                }}
              />
              <View style={{ flex: 1 }}>
                <Text style={{ color: '#fff', fontSize: 16, fontWeight: '800' }} numberOfLines={1}>
                  {name}
                </Text>
                <Text style={{ color: 'rgba(255,255,255,0.55)', marginTop: 2 }} numberOfLines={1}>
                  {item.email || ''}
                </Text>
              </View>
            </Pressable>
          )
        }}
        ListEmptyComponent={
          <View style={{ padding: 16 }}>
            <Text style={{ color: 'rgba(255,255,255,0.7)' }}>
              {loading ? 'Loading...' : 'No users'}
            </Text>
          </View>
        }
      />
    </SafeAreaView>
  )
}
