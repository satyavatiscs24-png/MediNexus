import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Info } from 'lucide-react-native';
import { colors, fonts } from '@/theme';

/**
 * Safety and honesty notice shown through the whole emergency flow.
 * LifeSaver is a college demonstration. It must never look like a working emergency service.
 */
export function DemoNotice({ compact = false }: { compact?: boolean }) {
  return (
    <View style={styles.box} accessibilityRole="alert">
      <Info size={17} color={colors.primary} />
      <View style={styles.text}>
        <Text style={styles.title}>College demonstration</Text>
        <Text style={styles.body}>
          {compact
            ? 'This app does not contact emergency services or send an ambulance.'
            : 'This app does not contact emergency services or send an ambulance. In a real emergency, call 112 (India) or your local emergency number.'}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { flexDirection: 'row', gap: 9, alignItems: 'flex-start', backgroundColor: colors.lightBlue, borderRadius: 14, padding: 13 },
  text: { flex: 1, gap: 3 },
  title: { fontFamily: fonts.bold, fontSize: 11, color: colors.navy },
  body: { fontFamily: fonts.regular, fontSize: 10, lineHeight: 15, color: colors.text },
});
