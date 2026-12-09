import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Award } from 'lucide-react-native';
import { DriverHeader } from '@/components/DriverHeader';
import { PrimaryButton } from '@/components/PrimaryButton';
import { useDriverDuty } from '@/context/DriverDutyContext';
import { DRIVER_ROUTES } from '@/navigation/routes';
import { colors, fonts, fontSizes, radius, spacing } from '@/theme/tokens';

/** Screen 10: Trip Completed! No back navigation into closed active trip. */
export default function TripCompletedScreen() {
  const router = useRouter();
  const { lastCompletedTrip, usage } = useDriverDuty();

  let durationLabel = 'Completed';
  if (lastCompletedTrip?.accepted_at && lastCompletedTrip.completed_at) {
    const mins = Math.max(
      1,
      Math.round(
        (new Date(lastCompletedTrip.completed_at).getTime() - new Date(lastCompletedTrip.accepted_at).getTime()) /
          60000,
      ),
    );
    durationLabel = `${mins} min`;
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <DriverHeader title="Trip Completed" showBack={false} />

        <View style={styles.heroCard}>
          <View style={styles.trophyWrap}>
            <Award size={44} color={colors.warning} />
          </View>
          <Text style={styles.title}>Trip Completed!</Text>
          <Text style={styles.subtitle}>
            You&apos;ve successfully completed emergency {lastCompletedTrip?.reference ?? ''}.
          </Text>
          {lastCompletedTrip?.hospital_name ? (
            <Text style={styles.hospitalText}>Delivered to: {lastCompletedTrip.hospital_name}</Text>
          ) : null}

          <View style={styles.statsRow}>
            <View style={styles.statBox}>
              <Text style={styles.statLabel}>Trip Duration</Text>
              <Text style={styles.statVal}>{durationLabel}</Text>
            </View>
            <View style={styles.statBox}>
              <Text style={styles.statLabel}>Completed Today</Text>
              <Text style={styles.statVal}>{usage.completed_trips}</Text>
            </View>
            <View style={styles.statBox}>
              <Text style={styles.statLabel}>Earnings</Text>
              <Text style={styles.statVal}>{usage.earnings_display}</Text>
            </View>
          </View>
        </View>

        <PrimaryButton
          label="Done"
          variant="emergency"
          onPress={() => router.replace(DRIVER_ROUTES.home)}
        />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  scroll: { padding: spacing.xl, gap: spacing.lg },
  heroCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.xxl,
    alignItems: 'center',
    gap: spacing.md,
  },
  trophyWrap: {
    width: 78,
    height: 78,
    borderRadius: 39,
    backgroundColor: colors.warningTint,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { fontFamily: fonts.bold, fontSize: fontSizes.title, color: colors.navy },
  subtitle: { fontFamily: fonts.regular, fontSize: fontSizes.body, color: colors.textMuted, textAlign: 'center' },
  hospitalText: { fontFamily: fonts.semibold, fontSize: fontSizes.body, color: colors.primary },
  statsRow: { flexDirection: 'row', gap: spacing.sm, width: '100%', marginTop: spacing.sm },
  statBox: {
    flex: 1,
    backgroundColor: colors.background,
    borderRadius: radius.input,
    padding: spacing.md,
    alignItems: 'center',
  },
  statLabel: { fontFamily: fonts.regular, fontSize: fontSizes.caption, color: colors.textMuted },
  statVal: { fontFamily: fonts.bold, fontSize: fontSizes.cardTitle, color: colors.navy, marginTop: 4 },
});
