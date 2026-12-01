import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors, fonts, fontSizes } from '@/theme';
import { Button } from './Button';

export interface EmptyStateProps {
  icon?: React.ReactNode;
  title: string;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}

/** Figma "UI states": My Requests / Notifications empty states. */
export function EmptyState({ icon, title, message, actionLabel, onAction }: EmptyStateProps) {
  return (
    <View style={styles.wrap}>
      {icon}
      <Text style={styles.title}>{title}</Text>
      <Text style={styles.message}>{message}</Text>
      {actionLabel ? <Button title={actionLabel} variant="secondary" onPress={onAction} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'center', gap: 10, paddingVertical: 24, alignSelf: 'stretch' },
  title: { fontFamily: fonts.bold, fontSize: 16, color: colors.navy, textAlign: 'center' },
  message: {
    fontFamily: fonts.regular,
    fontSize: fontSizes.label,
    color: colors.textMuted,
    textAlign: 'center',
    marginBottom: 8,
  },
});
