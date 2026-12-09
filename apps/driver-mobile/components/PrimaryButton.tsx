import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, type ViewStyle } from 'react-native';
import { colors, fonts, fontSizes, radius } from '@/theme/tokens';

interface PrimaryButtonProps {
  label: string;
  onPress: () => void;
  variant?: 'emergency' | 'navy' | 'primary' | 'outline';
  disabled?: boolean;
  loading?: boolean;
  style?: ViewStyle;
}

export function PrimaryButton({
  label,
  onPress,
  variant = 'emergency',
  disabled = false,
  loading = false,
  style,
}: PrimaryButtonProps) {
  const isDisabled = disabled || loading;
  const isOutline = variant === 'outline';
  const bgColor = isDisabled
    ? colors.disabledBg
    : isOutline
      ? colors.surface
      : variant === 'navy'
        ? colors.navy
        : variant === 'primary'
          ? colors.primary
          : colors.emergency;

  const textColor = isDisabled ? colors.disabledText : isOutline ? colors.text : colors.surface;

  return (
    <Pressable
      accessibilityRole="button"
      disabled={isDisabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        {
          backgroundColor: bgColor,
          borderColor: isOutline ? colors.border : bgColor,
          borderWidth: isOutline ? 1.5 : 0,
          opacity: pressed && !isDisabled ? 0.88 : 1,
        },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={textColor} />
      ) : (
        <Text style={[styles.label, { color: textColor }]}>{label}</Text>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    height: 52,
    borderRadius: radius.button,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 18,
  },
  label: {
    fontFamily: fonts.bold,
    fontSize: fontSizes.button,
  },
});
