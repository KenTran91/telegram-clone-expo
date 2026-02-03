import { Ionicons } from '@expo/vector-icons'
import { DrawerContentScrollView } from '@react-navigation/drawer'
import { useRouter } from 'expo-router'
import { Image, Pressable, Text, View } from 'react-native'

export default function DrawerContent(props: any) {
  const router = useRouter()

  const Item = ({ icon, label, onPress }: any) => (
    <Pressable
      onPress={onPress}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 18,
        paddingVertical: 14,
        paddingHorizontal: 20,
      }}
    >
      <Ionicons name={icon} size={22} color="#c9d4dc" />
      <Text style={{ color: '#fff', fontSize: 16 }}>{label}</Text>
    </Pressable>
  )

  return (
    <DrawerContentScrollView
      {...props}
      contentContainerStyle={{ paddingTop: 0 }}
    >
      {/* HEADER */}
      <View style={{ padding: 20, backgroundColor: '#22303c' }}>
        <Image
          source={{ uri: 'https://i.pravatar.cc/200' }}
          style={{
            width: 64,
            height: 64,
            borderRadius: 32,
            marginBottom: 12,
          }}
        />
        <Text style={{ color: '#fff', fontSize: 18, fontWeight: '800' }}>
          Ken Tran
        </Text>
        <Text style={{ color: '#9fb2c1', marginTop: 4 }}>
          +1 (437) 771-7767
        </Text>
      </View>

      {/* MENU */}
      <Item icon="person-outline" label="My Profile" onPress={() => {}} />
      <Item icon="people-outline" label="New Group" onPress={() => {}} />
      <Item icon="person-add-outline" label="Contacts" onPress={() => {}} />
      <Item icon="call-outline" label="Calls" onPress={() => {}} />
      <Item icon="bookmark-outline" label="Saved Messages" onPress={() => {}} />

      <Item
        icon="settings-outline"
        label="Settings"
        onPress={() => router.push('/settings')}
      />

      <View
        style={{
          height: 1,
          backgroundColor: 'rgba(255,255,255,0.08)',
          marginVertical: 10,
        }}
      />

      <Item icon="person-add-outline" label="Invite Friends" onPress={() => {}} />
      <Item icon="bulb-outline" label="Telegram Features" onPress={() => {}} />
    </DrawerContentScrollView>
  )
}
