import React, { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { colors, fonts, fontSizes, radius, sizes } from '@/theme';

export interface OTPInputProps {
  value: string;
  onChange: (next: string) => void;
  length?: number;
  /** Figma: "Code not recognized" - red boxes, digits kept so they can be corrected. */
  error?: boolean;
  /** Figma: "Code expired" - red boxes showing dashes. */
  expired?: boolean;
  editable?: boolean;
  testID?: string;
}

export function OTPInput({
  value,
  onChange,
  length = 6,
  error = false,
  expired = false,
  editable = true,
  testID,
}: OTPInputProps) {
  const inputRef = useRef<TextInput>(null);
  const [focused, setFocused] = useState(false);
  const activeIndex = Math.min(value.length, length - 1);
  const invalid = error || expired;

  return (
    <Pressable onPress={() => inputRef.current?.focus()} accessibilityRole="none" style={styles.row}>
      {Array.from({ length }).map((_, i) => {
        const digit = value[i] ?? '';
        const isActive = focused && i === activeIndex && !invalid;
        const borderColor = invalid ? colors.emergency : isActive ? colors.primary : colors.border;
        const shown = digit || (expired ? '–' : '');
        // Figma: resting boxes have a 1px border; the active and error boxes use 1.5px.
        const borderWidth = invalid || isActive ? sizes.inputBorder : 1;
        return (
          <View key={i} style={[styles.box, { borderColor, borderWidth }]}>
            <Text style={[styles.digit, { color: invalid ? colors.emergency : colors.navy }]}>{shown}</Text>
          </View>
        );
      })}
      <TextInput
        ref={inputRef}
        testID={testID}
        value={value}
        editable={editable}
        onChangeText={(t) => onChange(t.replace(/\D/g, '').slice(0, length))}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        keyboardType="number-pad"
        textContentType="oneTimeCode"
        autoComplete="sms-otp"
        maxLength={length}
        caretHidden
        accessibilityLabel={`${length}-digit verification code`}
        style={styles.hiddenInput}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: sizes.otpGap, alignSelf: 'stretch' },
  box: {
    flex: 1,
    height: sizes.otpBoxHeight,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
    borderRadius: radius.otpBox,
  },
  digit: { fontFamily: fonts.semibold, fontSize: fontSizes.otpDigit },
  hiddenInput: { ...StyleSheet.absoluteFillObject, opacity: 0 },
});
