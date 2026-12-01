import React from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { colors, radius } from '@/theme';

export interface CardProps {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  /** "emergency" uses the red-tint SOS card style from Figma. */
  tone?: 'default' | 'emergency' | 'info';
}

export function Card({ children, style, tone = 'default' }: CardProps) {
  return <View style={[styles.base, toneStyles[tone], style]}>{children}</View>;
}

const styles = StyleSheet.create({
  base: {
    backgroundColor: colors.surface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 16,
  },
});

const toneStyles = StyleSheet.create({
  default: {},
  emergency: {
    backgroundColor: colors.emergencyTint,
    borderColor: colors.emergencyBorder,
    borderRadius: radius.sosCard,
    padding: 18,
  },
  info: { backgroundColor: colors.lightBlue, borderColor: colors.lightBlue },
});
