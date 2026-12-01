import React, { useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { ChevronDown } from 'lucide-react-native';
import { colors, fonts, radius } from '@/theme';
import { COUNTRIES, type Country } from '@/utils/validation';

/**
 * The "+1 v |" country-code selector inside the Figma mobile field.
 * Figma shows only the closed state; the picker list is a simple sheet in the same style.
 */
export function CountryPrefix({ value, onChange }: { value: Country; onChange: (c: Country) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable
        onPress={() => setOpen(true)}
        style={styles.prefix}
        accessibilityRole="button"
        accessibilityLabel={`Country code ${value.dial}. Tap to change.`}
      >
        <Text style={styles.dial}>{value.dial}</Text>
        <ChevronDown size={14} color={colors.textMuted} />
        <View style={styles.separator} />
      </Pressable>

      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <Pressable style={styles.backdrop} onPress={() => setOpen(false)} accessibilityLabel="Close country list">
          <View style={styles.sheet}>
            <Text style={styles.sheetTitle}>Country code</Text>
            {COUNTRIES.map((c) => (
              <Pressable
                key={c.dial}
                onPress={() => {
                  onChange(c);
                  setOpen(false);
                }}
                style={styles.option}
                accessibilityRole="button"
                accessibilityState={{ selected: c.dial === value.dial }}
              >
                <Text style={[styles.optionText, c.dial === value.dial && { color: colors.primary }]}>
                  {c.name}
                </Text>
                <Text style={[styles.optionText, c.dial === value.dial && { color: colors.primary }]}>{c.dial}</Text>
              </Pressable>
            ))}
          </View>
        </Pressable>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  prefix: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  dial: { fontFamily: fonts.regular, fontSize: 13, color: colors.text },
  separator: { width: 1, height: 22, backgroundColor: colors.border, marginLeft: 5 },
  backdrop: { flex: 1, backgroundColor: 'rgba(16,42,67,0.45)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    paddingBottom: 32,
    gap: 4,
  },
  sheetTitle: { fontFamily: fonts.bold, fontSize: 16, color: colors.navy, marginBottom: 8 },
  option: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 14,
    paddingHorizontal: 4,
    borderRadius: radius.input,
  },
  optionText: { fontFamily: fonts.semibold, fontSize: 14, color: colors.text },
});
