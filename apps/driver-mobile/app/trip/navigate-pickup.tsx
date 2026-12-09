import React from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MapPin } from 'lucide-react-native';
import { MissingTripFallback, PatientContactPanel, openMapsDestination } from '@/components/ActiveTripGuardCard';
import { DriverHeader } from '@/components/DriverHeader';
import { PrimaryButton } from '@/components/PrimaryButton';
import { SimulationBanner } from '@/components/SimulationBanner';
import { TripTelemetryCard } from '@/components/TripTelemetryCard';
import { useDriverDuty } from '@/context/DriverDutyContext';
import { DRIVER_ROUTES, routeForTripStatus } from '@/navigation/routes';
import { colors, fonts, fontSizes, radius, spacing } from '@/theme/tokens';

/** Screen 6: Navigate to Patient (`EN_ROUTE_TO_PATIENT` -> `ARRIVED_AT_PICKUP` -> `PATIENT_ONBOARD`). */
export default function TripNavigatePickupScreen() {
  const router = useRouter();
  const { activeTrip, advancingTrip, dutyError, locationMode, advanceTripStatus } = useDriverDuty();

  const onNextStep = async () => {
    if (!activeTrip) return;
    if (activeTrip.driver_status === 'EN_ROUTE_TO_PATIENT') {
      await advanceTripStatus('ARRIVED_AT_PICKUP');
      return;
    }
    if (activeTrip.driver_status === 'ARRIVED_AT_PICKUP') {
      const ok = await advanceTripStatus('PATIENT_ONBOARD');
      if (ok) router.replace(DRIVER_ROUTES.tripPatientPickedUp);
      return;
    }
    router.replace(routeForTripStatus(activeTrip.driver_status));
  };

  const onReassign = () => {
    Alert.alert(
      'Cancel & Reassign Trip?',
      'Only pre-pickup trips can be returned to the reassignment pool.',
      [
        { text: 'Keep Trip', style: 'cancel' },
        {
          text: 'Reassign',
          style: 'destructive',
          onPress: async () => {
            const ok = await advanceTripStatus('CANCELLED', { reason: 'Unable to complete pickup' });
            if (ok) router.replace(DRIVER_ROUTES.home);
          },
        },
      ],
    );
  };

  const isArrived = activeTrip?.driver_status === 'ARRIVED_AT_PICKUP';

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <DriverHeader title="Navigate to Patient" subtitle={isArrived ? 'Arrived at Pickup' : 'En Route to Patient'} />
        <SimulationBanner mode={locationMode === 'gps' ? 'gps' : 'demo'} />

        {!activeTrip ? (
          <MissingTripFallback />
        ) : (
          <>
            {dutyError ? <Text style={styles.errorText}>{dutyError}</Text> : null}

            <View style={styles.stepBar}>
              <Text style={[styles.stepItem, styles.stepDone]}>1. To Patient</Text>
              <Text style={styles.stepArrow}>→</Text>
              <Text style={[styles.stepItem, isArrived && styles.stepActive]}>2. Picked Up</Text>
              <Text style={styles.stepArrow}>→</Text>
              <Text style={styles.stepItem}>3. To Hospital</Text>
            </View>

            <View style={styles.pickupCard}>
              <View style={styles.pickupHead}>
                <MapPin size={20} color={colors.emergency} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.pickupLabel}>Pickup Destination</Text>
                  <Text style={styles.pickupAddr}>{activeTrip.pickup_address}</Text>
                </View>
              </View>
              <PrimaryButton
                label="Open External Maps Navigation"
                variant="outline"
                onPress={() => openMapsDestination(activeTrip.latitude, activeTrip.longitude, activeTrip.pickup_address)}
              />
            </View>

            <PatientContactPanel trip={activeTrip} />
            <TripTelemetryCard />

            <PrimaryButton
              label={isArrived ? 'Confirm Patient Picked Up' : 'Mark Arrived at Pickup'}
              variant="emergency"
              loading={advancingTrip}
              onPress={() => void onNextStep()}
            />

            <PrimaryButton
              label="Cancel & Return to Reassignment Pool"
              variant="outline"
              disabled={advancingTrip}
              onPress={onReassign}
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
  stepBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.surface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
  },
  stepItem: { fontFamily: fonts.semibold, fontSize: fontSizes.caption, color: colors.textMuted },
  stepDone: { color: colors.primary },
  stepActive: { color: colors.emergency, fontFamily: fonts.bold },
  stepArrow: { fontFamily: fonts.regular, fontSize: fontSizes.caption, color: colors.textMuted },
  pickupCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.md,
  },
  pickupHead: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  pickupLabel: { fontFamily: fonts.regular, fontSize: fontSizes.caption, color: colors.textMuted },
  pickupAddr: { fontFamily: fonts.bold, fontSize: fontSizes.body, color: colors.text, marginTop: 2 },
});
