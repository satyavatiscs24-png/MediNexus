import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { colors, fonts, fontSizes, radius, sizes } from '@/theme';

export type ButtonVariant = 'primary' | 'secondary' | 'emergency';

export interface ButtonProps {
  title: string;
  onPress?: () => void;
  variant?: ButtonVariant;
  /** Shows a spinner and blocks repeat taps (Figma: "Submitting request..."). */
  loading?: boolean;
  /** Greyed-out style (Figma: "Disabled action"). */
  disabled?: boolean;
  icon?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  accessibilityHint?: string;
}

const palette: Record<ButtonVariant, { bg: string; fg: string }> = {
  primary: { bg: colors.primary, fg: colors.surface },
  secondary: { bg: colors.lightBlue, fg: colors.primary },
  emergency: { bg: colors.emergency, fg: colors.surface },
};

export function Button({
  title,
  onPress,
  variant = 'primary',
  loading = false,
  disabled = false,
  icon,
  style,
  testID,
  accessibilityHint,
}: ButtonProps) {
  const blocked = disabled || loading;
  const { bg, fg } = palette[variant];
  const background = disabled && !loading ? colors.disabledBg : bg;
  const foreground = disabled && !loading ? colors.disabledText : fg;

  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: blocked, busy: loading }}
      onPress={() => {
        if (!blocked) onPress?.();
      }}
      style={({ pressed }) => [
        styles.base,
        { backgroundColor: background, opacity: pressed && !blocked ? 0.88 : 1 },
        style,
      ]}
    >
      <View style={styles.row}>
        {loading ? <ActivityIndicator size="small" color={foreground} /> : icon}
        <Text style={[styles.label, { color: foreground }]}>{title}</Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    height: sizes.buttonHeight,
    borderRadius: radius.button,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'stretch',
    overflow: 'hidden',
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  label: { fontFamily: fonts.bold, fontSize: fontSizes.button },
});
