import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, fonts, radius } from '@/theme';

export interface ChoiceOption<T extends string> {
  id: T;
  label: string;
}

interface Props<T extends string> {
  options: readonly ChoiceOption<T>[];
  value: T;
  onChange: (id: T) => void;
  accessibilityLabel?: string;
}

/** Figma "Who needs assistance?": equal-width outlined options, the selected one tinted blue. */
export function ChoiceRow<T extends string>({ options, value, onChange, accessibilityLabel }: Props<T>) {
  return (
    <View style={styles.row} accessibilityRole="radiogroup" accessibilityLabel={accessibilityLabel}>
      {options.map((o) => {
        const active = o.id === value;
        return (
          <Pressable
            key={o.id}
            onPress={() => onChange(o.id)}
            accessibilityRole="radio"
            accessibilityState={{ selected: active, checked: active }}
            style={[styles.choice, active && styles.choiceActive]}
          >
            <Text style={[styles.choiceText, active && styles.choiceTextActive]}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** Figma My Requests "Active | Past" switch. */
export function Segmented<T extends string>({ options, value, onChange, accessibilityLabel }: Props<T>) {
  return (
    <View style={styles.segment} accessibilityRole="tablist" accessibilityLabel={accessibilityLabel}>
      {options.map((o) => {
        const active = o.id === value;
        return (
          <Pressable
            key={o.id}
            onPress={() => onChange(o.id)}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            style={[styles.segItem, active && styles.segItemActive]}
          >
            <Text style={[styles.segText, active && styles.segTextActive]}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 10 },
  choice: {
    flex: 1,
    height: 44,
    borderRadius: radius.input,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  choiceActive: { borderColor: colors.primary, borderWidth: 1.5, backgroundColor: colors.lightBlue },
  choiceText: { fontFamily: fonts.semibold, fontSize: 12, color: colors.textMuted },
  choiceTextActive: { color: colors.primary },
  segment: { flexDirection: 'row', backgroundColor: colors.surface, borderRadius: 12, padding: 4, gap: 4 },
  segItem: { flex: 1, height: 36, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  segItemActive: { backgroundColor: colors.lightBlue },
  segText: { fontFamily: fonts.semibold, fontSize: 12, color: colors.textMuted },
  segTextActive: { color: colors.primary },
});
