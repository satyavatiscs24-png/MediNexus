import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View, type KeyboardTypeOptions } from 'react-native';
import { Eye, EyeOff } from 'lucide-react-native';
import { colors, fonts, fontSizes, radius, spacing } from '@/theme/tokens';

interface FormInputProps {
  label: string;
  value: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
  secureTextEntry?: boolean;
  keyboardType?: KeyboardTypeOptions;
  autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
  error?: string | null;
  helper?: string | null;
  editable?: boolean;
  multiline?: boolean;
  leftAdornment?: React.ReactNode;
  maxLength?: number;
}

export function FormInput({
  label,
  value,
  onChangeText,
  placeholder,
  secureTextEntry = false,
  keyboardType = 'default',
  autoCapitalize = 'none',
  error = null,
  helper = null,
  editable = true,
  multiline = false,
  leftAdornment,
  maxLength,
}: FormInputProps) {
  const [hidden, setHidden] = useState(secureTextEntry);

  return (
    <View style={styles.wrapper}>
      <Text style={styles.label}>{label}</Text>
      <View
        style={[
          styles.inputBox,
          multiline ? styles.multilineBox : null,
          { borderColor: error ? colors.emergency : colors.border, backgroundColor: editable ? colors.surface : colors.background },
        ]}
      >
        {leftAdornment}
        <TextInput
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={colors.placeholder}
          secureTextEntry={secureTextEntry ? hidden : false}
          keyboardType={keyboardType}
          autoCapitalize={autoCapitalize}
          editable={editable}
          multiline={multiline}
          maxLength={maxLength}
          style={[styles.input, multiline ? styles.multilineInput : null]}
        />
        {secureTextEntry ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={hidden ? 'Show password' : 'Hide password'}
            onPress={() => setHidden((prev) => !prev)}
            hitSlop={8}
          >
            {hidden ? <Eye size={18} color={colors.textMuted} /> : <EyeOff size={18} color={colors.textMuted} />}
          </Pressable>
        ) : null}
      </View>
      {error ? <Text style={styles.error}>{error}</Text> : helper ? <Text style={styles.helper}>{helper}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: { gap: 6 },
  label: { fontFamily: fonts.semibold, fontSize: fontSizes.label, color: colors.text },
  inputBox: {
    minHeight: 50,
    borderRadius: radius.input,
    borderWidth: 1.5,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  multilineBox: { minHeight: 96, alignItems: 'flex-start', paddingVertical: 10 },
  input: {
    flex: 1,
    fontFamily: fonts.regular,
    fontSize: fontSizes.body,
    color: colors.text,
    paddingVertical: 10,
  },
  multilineInput: { textAlignVertical: 'top' },
  error: { fontFamily: fonts.regular, fontSize: fontSizes.caption, color: colors.emergency },
  helper: { fontFamily: fonts.regular, fontSize: fontSizes.caption, color: colors.textMuted },
});
