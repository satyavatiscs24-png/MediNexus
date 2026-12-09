import React from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CheckCircle2, MapPin, ShieldCheck } from 'lucide-react-native';
import { MissingTripFallback, PatientContactPanel } from '@/components/ActiveTripGuardCard';
import { DriverHeader } from '@/components/DriverHeader';
import { PrimaryButton } from '@/components/PrimaryButton';
import { TripTelemetryCard } from '@/components/TripTelemetryCard';
import { useDriverDuty } from '@/context/DriverDutyContext';
import { DRIVER_ROUTES, routeForTripStatus } from '@/navigation/routes';
import { colors, fonts, fontSizes, radius, spacing } from '@/theme/tokens';

/** Screen 5: Request Accepted! Syncs `EN_ROUTE_TO_PATIENT` or safe reassignment cancellation. */
export default function TripAcceptedScreen() {
  const router = useRouter();
  const { activeTrip, advancingTrip, dutyError, advanceTripStatus } = useDriverDuty();

  const onStartRoute = async () => {
    if (!activeTrip) return;
    if (activeTrip.driver_status !== 'ACCEPTED') {
      router.replace(routeForTripStatus(activeTrip.driver_status));
      return;
    }
    const ok = await advanceTripStatus('EN_ROUTE_TO_PATIENT');
    if (ok) {
      router.replace(DRIVER_ROUTES.tripNavigatePickup);
    }
  };

  const onCancelReassign = () => {
    Alert.alert(
      'Release Emergency to Reassignment Pool?',
      'Your cancellation is audited and the emergency immediately re-opens for another ambulance.',
      [
        { text: 'Keep Trip', style: 'cancel' },
        {
          text: 'Release Trip',
          style: 'destructive',
          onPress: async () => {
            const ok = await advanceTripStatus('CANCELLED', { reason: 'Driver unavailable prior to pickup' });
            if (ok) router.replace(DRIVER_ROUTES.home);
          },
        },
      ],
    );
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <DriverHeader title="Request Accepted!" subtitle="Citizen & Dispatcher Synced" />

        {!activeTrip ? (
          <MissingTripFallback />
        ) : (
          <>
            {dutyError ? <Text style={styles.errorText}>{dutyError}</Text> : null}

            <View style={styles.heroCard}>
              <CheckCircle2 size={36} color={colors.success} />
              <Text style={styles.heroTitle}>Request Accepted!</Text>
              <Text style={styles.heroSub}>
                Authorized pickup details unlocked. Proceed to patient pickup location.
              </Text>
              <View style={styles.etaBox}>
                <MapPin size={16} color={colors.emergency} />
                <Text style={styles.etaAddr} numberOfLines={2}>
                  {activeTrip.pickup_address}
                </Text>
              </View>
              <View style={styles.syncPill}>
                <ShieldCheck size={14} color={colors.success} />
                <Text style={styles.syncText}>
                  Citizen App sees: ACCEPTED{activeTrip.eta_minutes ? ` · ~${activeTrip.eta_minutes} min ETA` : ''}
                </Text>
              </View>
            </View>

            <PatientContactPanel trip={activeTrip} />
            <TripTelemetryCard />

            <PrimaryButton
              label={activeTrip.driver_status === 'ACCEPTED' ? 'Start Route to Patient' : 'Resume Current Step'}
              variant="navy"
              loading={advancingTrip}
              onPress={() => void onStartRoute()}
            />

            <Pressable accessibilityRole="button" onPress={onCancelReassign} style={styles.cancelLink}>
              <Text style={styles.cancelText}>Unable to reach? Release for safe reassignment</Text>
            </Pressable>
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
  heroCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.xl,
    alignItems: 'center',
    gap: spacing.sm,
  },
  heroTitle: { fontFamily: fonts.bold, fontSize: fontSizes.title, color: colors.navy },
  heroSub: { fontFamily: fonts.regular, fontSize: fontSizes.body, color: colors.textMuted, textAlign: 'center' },
  etaBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.background,
    borderRadius: radius.input,
    padding: spacing.md,
    width: '100%',
    marginTop: 4,
  },
  etaAddr: { flex: 1, fontFamily: fonts.semibold, fontSize: fontSizes.body, color: colors.text },
  syncPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.successTint,
    paddingHorizontal: spacing.md,
    paddingVertical: 5,
    borderRadius: radius.pill,
    marginTop: 4,
  },
  syncText: { fontFamily: fonts.bold, fontSize: fontSizes.caption, color: colors.success },
  cancelLink: { alignItems: 'center', paddingVertical: spacing.sm },
  cancelText: { fontFamily: fonts.semibold, fontSize: fontSizes.label, color: colors.emergency },
});
