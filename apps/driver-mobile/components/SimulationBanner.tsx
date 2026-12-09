import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Radio } from 'lucide-react-native';
import { colors, fonts, fontSizes, radius, spacing } from '@/theme/tokens';

interface SimulationBannerProps {
  mode: 'gps' | 'demo';
}

/** Clearly separates real device GPS from college demonstration GPS simulation. */
export function SimulationBanner({ mode }: SimulationBannerProps) {
  const isDemo = mode === 'demo';
  return (
    <View
      style={[
        styles.banner,
        {
          backgroundColor: isDemo ? colors.simulationBg : colors.successTint,
          borderColor: isDemo ? colors.simulationBorder : '#B7E7CD',
        },
      ]}
    >
      <Radio size={15} color={isDemo ? colors.warning : colors.success} />
      <Text style={[styles.text, { color: isDemo ? colors.warning : colors.success }]}>
        {isDemo
          ? 'DEMO SIMULATION MODE · Simulated ambulance GPS (not real vehicle telemetry)'
          : 'LIVE DEVICE GPS · Real foreground driver location enabled'}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.card,
    borderWidth: 1,
  },
  text: {
    flex: 1,
    fontFamily: fonts.semibold,
    fontSize: fontSizes.caption,
  },
});
