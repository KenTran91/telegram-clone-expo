import { Stack } from 'expo-router'
import 'react-native-gesture-handler'
import { GestureHandlerRootView } from 'react-native-gesture-handler'

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <Stack screenOptions={{ headerShown: false }}>
        {/* index = login/register */}
        <Stack.Screen name="index" />
        {/* group drawer */}
        <Stack.Screen name="(drawer)" />
        {/* các screen khác */}
        <Stack.Screen name="chat" />
        <Stack.Screen name="new-message" />
        <Stack.Screen name="modal" />
      </Stack>
    </GestureHandlerRootView>
  )
}
