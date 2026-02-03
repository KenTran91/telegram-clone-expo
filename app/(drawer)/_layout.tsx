import { Drawer } from 'expo-router/drawer'
import DrawerContent from '../../components/DrawerContent'

export default function DrawerLayout() {
  return (
    <Drawer
      screenOptions={{
        headerShown: false,
        drawerStyle: { backgroundColor: '#1b2730', width: 300 },
        sceneStyle: { backgroundColor: '#0b1720' }, // ✅ thay vì sceneContainerStyle
      }}
      drawerContent={(props) => <DrawerContent {...props} />}
    >
      <Drawer.Screen name="index" />
      <Drawer.Screen name="settings" />
    </Drawer>
  )
}
