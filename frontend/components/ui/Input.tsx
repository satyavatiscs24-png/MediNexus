import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';
import { Eye, EyeOff } from 'lucide-react-native';
import { colors, fonts, fontSizes, radius, sizes } from '@/theme';

export interface InputProps extends Omit<TextInputProps, 'style'> {
  label?: string;
  /** Validation message (Figma: "Validation error"). Turns the border red. */
  error?: string;
  leftIcon?: React.ReactNode;
}

export function Input({ label, error, leftIcon, secureTextEntry, onFocus, onBlur, ...rest }: InputProps) {
  const [focused, setFocused] = useState(false);
  const [hidden, setHidden] = useState(true);
  const isPassword = secureTextEntry === true;

  const borderColor = error ? colors.emergency : focused ? colors.primary : colors.border;
  // Figma: default fields have a 1px border; focused and error fields use 1.5px.
  const borderWidth = focused || error ? sizes.inputBorder : 1;

  return (
    <View style={styles.wrapper}>
      {label ? <Text style={styles.label}>{label}</Text> : null}
      <View style={[styles.container, { borderColor, borderWidth }]}>
        {leftIcon}
        <TextInput
          {...rest}
          secureTextEntry={isPassword && hidden}
          placeholderTextColor={colors.placeholder}
          accessibilityLabel={label ?? rest.accessibilityLabel}
          onFocus={(e) => {
            setFocused(true);
            onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            onBlur?.(e);
          }}
          style={styles.input}
        />
        {isPassword ? (
          <Pressable
            onPress={() => setHidden((h) => !h)}
            hitSlop={12}
            accessibilityRole="button"
            accessibilityLabel={hidden ? 'Show password' : 'Hide password'}
          >
            {hidden ? (
              <EyeOff size={19} color={colors.textMuted} />
            ) : (
              <Eye size={19} color={colors.textMuted} />
            )}
          </Pressable>
        ) : null}
      </View>
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: { gap: 7, alignSelf: 'stretch' },
  label: { fontFamily: fonts.semibold, fontSize: fontSizes.label, color: colors.text },
  container: {
    height: sizes.inputHeight,
    flexDirection: 'row',
    alignItems: 'center',
    gap: sizes.inputGap,
    paddingHorizontal: sizes.inputPaddingX,
    backgroundColor: colors.surface,
    borderRadius: radius.input,
  },
  input: { flex: 1, fontFamily: fonts.regular, fontSize: fontSizes.body, color: colors.text, padding: 0 },
  error: { fontFamily: fonts.regular, fontSize: fontSizes.caption, color: colors.emergency },
});
