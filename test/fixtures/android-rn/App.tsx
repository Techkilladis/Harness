import React, { useState } from 'react'
import { Pressable, SafeAreaView, StyleSheet, Text, View } from 'react-native'

export default function App() {
  const [count, setCount] = useState(0)

  return (
    <SafeAreaView style={styles.root} testID="root-screen">
      <View style={styles.card}>
        <Text style={styles.title} testID="fixture-title">
          Harness RN Fixture
        </Text>
        <Text style={styles.count} testID="counter-value">
          Count: {count}
        </Text>
        <View style={styles.row}>
          <Pressable
            style={styles.button}
            testID="increment-button"
            onPress={() => setCount((c) => c + 1)}
          >
            <Text style={styles.buttonText}>Increment</Text>
          </Pressable>
          <Pressable
            style={[styles.button, styles.secondary]}
            testID="reset-button"
            onPress={() => setCount(0)}
          >
            <Text style={styles.buttonText}>Reset</Text>
          </Pressable>
        </View>
      </View>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#f6f6f7' },
  card: { padding: 24, borderRadius: 12, backgroundColor: '#ffffff', alignItems: 'center', gap: 12 },
  title: { fontSize: 20, fontWeight: '600', color: '#111111' },
  count: { fontSize: 16, color: '#333333' },
  row: { flexDirection: 'row', gap: 8 },
  button: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 8, backgroundColor: '#2563eb' },
  secondary: { backgroundColor: '#6b7280' },
  buttonText: { color: '#ffffff', fontWeight: '500' },
})
