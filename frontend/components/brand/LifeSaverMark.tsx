import React from 'react';
import { View } from 'react-native';
import { Activity } from 'lucide-react-native';
import { colors } from '@/theme';

export interface LifeSaverMarkProps {
  size?: number;
  /** "brand" = blue tile with white pulse. "light" = white tile with blue pulse (on the splash). */
  variant?: 'brand' | 'light';
}

/**
 * The LifeSaver logo mark: a rounded tile with the "care pulse" line.
 * Drawn in code from the Figma "LifeSaver mark" frame; the corner radius is estimated.
 */
export function LifeSaverMark({ size = 40, variant = 'brand' }: LifeSaverMarkProps) {
  const bg = variant === 'brand' ? colors.primary : colors.surface;
  const fg = variant === 'brand' ? colors.surface : colors.primary;
  return (
    <View
      accessibilityRole="image"
      accessibilityLabel="LifeSaver"
      style={{
        width: size,
        height: size,
        borderRadius: size * 0.28,
        backgroundColor: bg,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Activity size={size * 0.62} color={fg} strokeWidth={2.4} />
    </View>
  );
}
