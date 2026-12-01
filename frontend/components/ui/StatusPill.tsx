import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors, fonts, radius } from '@/theme';

export type PillTone = 'success' | 'info' | 'emergency' | 'warning' | 'neutral';

const tones: Record<PillTone, { bg: string; fg: string }> = {
  success: { bg: colors.successTint, fg: colors.success },
  info: { bg: colors.lightBlue, fg: colors.primary },
  emergency: { bg: colors.emergencyTint, fg: colors.emergency },
  warning: { bg: colors.warningTint, fg: colors.warning },
  neutral: { bg: colors.background, fg: colors.textMuted },
};

export function StatusPill({ label, tone = 'info' }: { label: string; tone?: PillTone }) {
  const { bg, fg } = tones[tone];
  return (
    <View style={[styles.pill, { backgroundColor: bg }]} accessibilityRole="text">
      <Text style={[styles.text, { color: fg }]}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: { alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 4, borderRadius: radius.pill },
  text: { fontFamily: fonts.semibold, fontSize: 11 },
});
