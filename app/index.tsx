import { useRouter } from 'expo-router'
import { useEffect, useState } from 'react'
import { Pressable, StatusBar, Text, TextInput, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { supabase } from '../supabase'

export default function Index() {
  const router = useRouter()

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [checking, setChecking] = useState(true)

  // check session -> nếu có thì vào /users
  useEffect(() => {
    let mounted = true

    supabase.auth.getSession().then(({ data }) => {
      if (!mounted) return
      if (data.session?.user) {
        router.replace('/(drawer)')
      } else {
        setChecking(false)
      }
    })

    const { data: sub } = supabase.auth.onAuthStateChange((_e, session) => {
      if (session?.user) router.replace('/(drawer)')
    })

    return () => {
      mounted = false
      sub.subscription.unsubscribe()
    }
  }, [])

  async function signIn() {
    if (!email.trim() || !password.trim()) return alert('Bạn chưa nhập email hoặc password')
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
    if (error) return alert(error.message)
    router.replace('/(drawer)')
  }

  async function signUp() {
    if (!email.trim() || !password.trim()) return alert('Bạn chưa nhập email hoặc password')
    const { data, error } = await supabase.auth.signUp({ email: email.trim(), password })
    if (error) return alert(error.message)

    if (data.user) {
      await supabase.from('profiles').insert({
        id: data.user.id,
        email: email.trim(),
        username: email.trim().split('@')[0],
      })
    }

    router.replace('/(drawer)')
  }

  if (checking) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: '#0b141a' }}>
        <StatusBar barStyle="light-content" />
      </SafeAreaView>
    )
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: '#0b141a' }}>
      <StatusBar barStyle="light-content" />

      <View style={{ flex: 1, justifyContent: 'center', padding: 18, gap: 12 }}>
        <Text style={{ color: '#fff', fontSize: 22, fontWeight: '800' }}>Login / Register</Text>

        <TextInput
          placeholder="Email"
          placeholderTextColor="#8899a6"
          value={email}
          onChangeText={setEmail}
          autoCapitalize="none"
          keyboardType="email-address"
          style={{
            borderWidth: 1,
            borderColor: '#22303c',
            backgroundColor: '#0f1b24',
            color: '#fff',
            paddingHorizontal: 12,
            paddingVertical: 12,
            borderRadius: 10,
          }}
        />

        <TextInput
          placeholder="Password (>= 6 ký tự)"
          placeholderTextColor="#8899a6"
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          style={{
            borderWidth: 1,
            borderColor: '#22303c',
            backgroundColor: '#0f1b24',
            color: '#fff',
            paddingHorizontal: 12,
            paddingVertical: 12,
            borderRadius: 10,
          }}
        />

        <Pressable
          onPress={signIn}
          style={{
            backgroundColor: '#2f80ff',
            paddingVertical: 14,
            borderRadius: 10,
            alignItems: 'center',
          }}
        >
          <Text style={{ color: '#fff', fontWeight: '800' }}>SIGN IN</Text>
        </Pressable>

        <Pressable
          onPress={signUp}
          style={{
            backgroundColor: '#2f80ff',
            paddingVertical: 14,
            borderRadius: 10,
            alignItems: 'center',
          }}
        >
          <Text style={{ color: '#fff', fontWeight: '800' }}>SIGN UP</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  )
}
