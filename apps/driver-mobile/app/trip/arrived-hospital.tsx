import React from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CheckCircle2 } from 'lucide-react-native';
import { MissingTripFallback, PatientContactPanel } from '@/components/ActiveTripGuardCard';
import { DriverHeader } from '@/components/DriverHeader';
import { PrimaryButton } from '@/components/PrimaryButton';
import { useDriverDuty } from '@/context/DriverDutyContext';
import { DRIVER_ROUTES } from '@/navigation/routes';
import { colors, fonts, fontSizes, radius, spacing } from '@/theme/tokens';

/** Screen 9: Reached Hospital! Completes emergency trip (`ARRIVED_AT_HOSPITAL` -> `COMPLETED`). */
export default function TripArrivedHospitalScreen() {
  const router = useRouter();
  const { activeTrip, advancingTrip, dutyError, advanceTripStatus } = useDriverDuty();

  const onEndTrip = () => {
    Alert.alert(
      'End Trip & Confirm Handover?',
      'This marks the emergency completed in Supabase and returns you to Driver standby.',
      [
        { text: 'Not Yet', style: 'cancel' },
        {
          text: 'End Trip',
          style: 'default',
          onPress: async () => {
            const ok = await advanceTripStatus('COMPLETED');
            if (ok) {
              router.replace(DRIVER_ROUTES.tripCompleted);
            }
          },
        },
      ],
    );
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <DriverHeader title="Reached Hospital!" subtitle="Complete Emergency Handoff" />

        {!activeTrip ? (
          <MissingTripFallback />
        ) : (
          <>
            {dutyError ? <Text style={styles.errorText}>{dutyError}</Text> : null}

            <View style={styles.hero}>
              <CheckCircle2 size={44} color={colors.success} />
              <Text style={styles.title}>Reached Hospital!</Text>
              <Text style={styles.sub}>
                {activeTrip.hospital_name ?? 'Emergency Department'} has been notified of arrival. Complete handover to finish the trip.
              </Text>
            </View>

            <PatientContactPanel trip={activeTrip} />

            <PrimaryButton
              label="End Trip"
              variant="emergency"
              loading={advancingTrip}
              onPress={onEndTrip}
            />
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  scroll: { padding: spacing.xl, gap: spacing.lg },
  errorText: {
    fontFamily: fonts.semibold,
    fontSize: fontSizes.label,
    color: colors.emergency,
    backgroundColor: colors.emergencyTint,
    padding: spacing.md,
    borderRadius: radius.input,
  },
  hero: {
    backgroundColor: colors.surface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.xxl,
    alignItems: 'center',
    gap: spacing.sm,
  },
  title: { fontFamily: fonts.bold, fontSize: fontSizes.title, color: colors.navy },
  sub: { fontFamily: fonts.regular, fontSize: fontSizes.body, color: colors.textMuted, textAlign: 'center', lineHeight: 20 },
});
