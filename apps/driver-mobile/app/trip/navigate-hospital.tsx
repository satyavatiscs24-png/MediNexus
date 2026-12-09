import React, { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Building2 } from 'lucide-react-native';
import type { HospitalChoiceItem } from '@lifesaver/shared-types';
import { MissingTripFallback, PatientContactPanel, openMapsDestination } from '@/components/ActiveTripGuardCard';
import { DriverHeader } from '@/components/DriverHeader';
import { PrimaryButton } from '@/components/PrimaryButton';
import { SimulationBanner } from '@/components/SimulationBanner';
import { TripTelemetryCard } from '@/components/TripTelemetryCard';
import { useDriverDuty } from '@/context/DriverDutyContext';
import { DRIVER_ROUTES, routeForTripStatus } from '@/navigation/routes';
import { fetchVerifiedHospitalChoices } from '@/services/driverDuty';
import { colors, fonts, fontSizes, radius, spacing } from '@/theme/tokens';

/** Screen 8: En Route to Hospital (`EN_ROUTE_TO_HOSPITAL` -> `ARRIVED_AT_HOSPITAL`). */
export default function TripNavigateHospitalScreen() {
  const router = useRouter();
  const { activeTrip, advancingTrip, dutyError, locationMode, advanceTripStatus } = useDriverDuty();
  const [matchedHospital, setMatchedHospital] = useState<HospitalChoiceItem | null>(null);

  useEffect(() => {
    let active = true;
    const hid = activeTrip?.hospital_id;
    if (!hid || (activeTrip?.hospital_latitude != null && activeTrip?.hospital_longitude != null)) {
      setMatchedHospital(null);
      return;
    }
    fetchVerifiedHospitalChoices()
      .then((list) => {
        if (!active) return;
        setMatchedHospital(list.find((h) => h.hospital_id === hid) ?? null);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [activeTrip?.hospital_id, activeTrip?.hospital_latitude, activeTrip?.hospital_longitude]);

  const hospLat = activeTrip?.hospital_latitude ?? matchedHospital?.latitude ?? null;
  const hospLon = activeTrip?.hospital_longitude ?? matchedHospital?.longitude ?? null;
  const hospName = activeTrip?.hospital_name ?? matchedHospital?.name ?? 'Assigned Destination Hospital';
  const hospQueryText = activeTrip?.hospital_address ?? matchedHospital?.address ?? hospName;
  const hasExactCoords = hospLat !== null && hospLon !== null;

  const onReachedHospital = async () => {
    if (!activeTrip) return;
    if (activeTrip.driver_status !== 'EN_ROUTE_TO_HOSPITAL') {
      router.replace(routeForTripStatus(activeTrip.driver_status));
      return;
    }
    const ok = await advanceTripStatus('ARRIVED_AT_HOSPITAL');
    if (ok) {
      router.replace(DRIVER_ROUTES.tripArrivedHospital);
    }
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <DriverHeader title="En Route to Hospital" subtitle="Transporting Patient to Emergency Dept" />
        <SimulationBanner mode={locationMode === 'gps' ? 'gps' : 'demo'} />

        {!activeTrip ? (
          <MissingTripFallback />
        ) : (
          <>
            {dutyError ? <Text style={styles.errorText}>{dutyError}</Text> : null}

            <View style={styles.hospCard}>
              <View style={styles.hospRow}>
                <Building2 size={22} color={colors.primary} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.hospLabel}>Receiving Hospital</Text>
                  <Text style={styles.hospName}>{hospName}</Text>
                  {activeTrip.hospital_address ?? matchedHospital?.address ? (
                    <Text style={styles.hospAddr}>
                      {activeTrip.hospital_address ?? matchedHospital?.address}
                    </Text>
                  ) : null}
                  <Text style={styles.admText}>
                    Hospital Admission: {(activeTrip.admission_status ?? 'incoming').toUpperCase()}
                    {activeTrip.eta_minutes ? ` · ETA ${activeTrip.eta_minutes} min` : ''}
                  </Text>
                  <Text style={styles.coordNote}>
                    {hasExactCoords
                      ? `Coordinates: ${hospLat.toFixed(5)}, ${hospLon.toFixed(5)}`
                      : 'Exact hospital coordinates unavailable in database — Maps will search by hospital address/name.'}
                  </Text>
                </View>
              </View>
              <PrimaryButton
                label={hasExactCoords ? 'Open Hospital in Maps (GPS)' : 'Search Hospital in Maps'}
                variant="outline"
                onPress={() => openMapsDestination(hospLat, hospLon, hospQueryText)}
              />
            </View>

            <PatientContactPanel trip={activeTrip} />
            <TripTelemetryCard />

            <PrimaryButton
              label="Reached Hospital"
              variant="primary"
              loading={advancingTrip}
              onPress={() => void onReachedHospital()}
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
  hospCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.md,
  },
  hospRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md },
  hospLabel: { fontFamily: fonts.regular, fontSize: fontSizes.caption, color: colors.textMuted },
  hospName: { fontFamily: fonts.bold, fontSize: fontSizes.cardTitle, color: colors.navy, marginTop: 2 },
  hospAddr: { fontFamily: fonts.regular, fontSize: fontSizes.label, color: colors.text, marginTop: 2 },
  admText: { fontFamily: fonts.semibold, fontSize: fontSizes.label, color: colors.primary, marginTop: 4 },
  coordNote: { fontFamily: fonts.regular, fontSize: fontSizes.caption, color: colors.textMuted, marginTop: 4 },
});
