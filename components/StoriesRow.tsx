
import { View, Text, StyleSheet, Pressable, Image } from 'react-native'
import { Ionicons } from '@expo/vector-icons'

export default function StoriesRow() {
  return (
    <View style={styles.wrap}>
      <Pressable style={styles.story}>
        <View style={styles.ring}>
          <View style={styles.avatar}>
            <Ionicons name="add" size={28} color="#5cb6ff" />
          </View>
        </View>
        <Text style={styles.label}>My Story</Text>
      </Pressable>
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: {
    flexDirection: 'row',
    paddingHorizontal: 12,
    paddingBottom: 12,
  },
  story: { alignItems: 'center', marginRight: 14 },
  ring: {
    width: 66,
    height: 66,
    borderRadius: 33,
    borderWidth: 3,
    borderColor: '#5cb6ff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatar: {
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: '#22303c',
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: {
    marginTop: 6,
    fontSize: 12,
    color: 'rgba(255,255,255,0.7)',
  },
})
