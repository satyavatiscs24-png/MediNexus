import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors, fonts } from '@/theme';

/**
 * Profile picture. Figma shows a portrait photo; LifeSaver has no photo upload yet,
 * so the person's initials are shown instead (never someone else's face).
 */
export function Avatar({ initials, size = 42 }: { initials: string; size?: number }) {
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.circle, { width: size, height: size, borderRadius: size / 2 }]}
    >
      <Text style={[styles.text, { fontSize: Math.round(size * 0.38) }]}>{initials}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  circle: { backgroundColor: colors.lightBlue, alignItems: 'center', justifyContent: 'center' },
  text: { fontFamily: fonts.bold, color: colors.primary },
});
