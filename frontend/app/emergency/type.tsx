import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Baby, Flame, HeartPulse, Stethoscope, TriangleAlert } from 'lucide-react-native';
import { Button, Screen } from '@/components/ui';
import { AppBar } from '@/components/home/AppBar';
import { DemoNotice } from '@/components/emergency/DemoNotice';
import { useEmergencyDraft } from '@/context/EmergencyDraftContext';
import { colors, fonts, sizes } from '@/theme';
import { EMERGENCY_TYPES, type EmergencyType as EmergencyTypeId } from '@/utils/emergency';

const ICONS: Record<EmergencyTypeId, React.ComponentType<{ size?: number; color?: string }>> = {
  accident_injury: TriangleAlert,
  heart_breathing: HeartPulse,
  pregnancy: Baby,
  burns_fire: Flame,
  other_medical: Stethoscope,
};

/**
 * Step 1 of the emergency request: choose the closest category.
 * Not a numbered Figma screen; built from the LifeSaver design system (cards like the Pinterest-style discovery cards).
 * The category is the person's own description, not a medical assessment.
 */
export default function EmergencyType() {
  const router = useRouter();
  const { draft, update } = useEmergencyDraft();

  return (
    <Screen padded={false} background={colors.background}>
      <View style={styles.wrap}>
        <AppBar title="Request Ambulance" backFallback="/home" />
        <View style={styles.body}>
          <View style={styles.heading}>
            <Text style={styles.step}>STEP 1 OF 2</Text>
            <Text style={styles.title} accessibilityRole="header">
              What is the emergency?
            </Text>
            <Text style={styles.sub}>Choose the closest match. This is your description, not a medical assessment.</Text>
          </View>

          <View style={styles.grid}>
            {EMERGENCY_TYPES.map((t) => {
              const Icon = ICONS[t.id];
              const active = draft.type === t.id;
              return (
                <Pressable
                  key={t.id}
                  onPress={() => update({ type: t.id })}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: active, checked: active }}
                  accessibilityLabel={`${t.label}. ${t.hint}`}
                  style={[styles.card, active && styles.cardActive]}
                >
                  <View style={[styles.tile, active && styles.tileActive]}>
                    <Icon size={22} color={active ? colors.surface : colors.primary} />
                  </View>
                  <Text style={styles.cardTitle}>{t.label}</Text>
                  <Text style={styles.cardHint}>{t.hint}</Text>
                </Pressable>
              );
            })}
          </View>

          <DemoNotice />
          <Button
            title="Continue"
            disabled={!draft.type}
            onPress={() => router.push('/emergency/request')}
            accessibilityHint="Goes to the request details"
          />
        </View>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  wrap: { width: '100%', maxWidth: 560, alignSelf: 'center' },
  body: { paddingHorizontal: sizes.screenPadding, paddingTop: 4, paddingBottom: 24, gap: 18 },
  heading: { gap: 6 },
  step: { fontFamily: fonts.bold, fontSize: 11, letterSpacing: 1.3, color: colors.primary },
  title: { fontFamily: fonts.bold, fontSize: 22, letterSpacing: -0.6, color: colors.navy },
  sub: { fontFamily: fonts.regular, fontSize: 12, lineHeight: 18, color: colors.textMuted },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  card: {
    width: '47.5%',
    flexGrow: 1,
    backgroundColor: colors.surface,
    borderRadius: 20,
    borderWidth: 1.5,
    borderColor: 'transparent',
    padding: 14,
    gap: 6,
  },
  cardActive: { borderColor: colors.primary, backgroundColor: colors.lightBlue },
  tile: { width: 42, height: 42, borderRadius: 14, backgroundColor: colors.lightBlue, alignItems: 'center', justifyContent: 'center', marginBottom: 4 },
  tileActive: { backgroundColor: colors.primary },
  cardTitle: { fontFamily: fonts.bold, fontSize: 13, color: colors.navy },
  cardHint: { fontFamily: fonts.regular, fontSize: 10, lineHeight: 14, color: colors.textMuted },
});
