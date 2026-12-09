import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Building2, CheckCircle2, MapPin } from 'lucide-react-native';
import type { HospitalChoiceItem } from '@lifesaver/shared-types';
import { MissingTripFallback, openMapsDestination } from '@/components/ActiveTripGuardCard';
import { DriverHeader } from '@/components/DriverHeader';
import { PrimaryButton } from '@/components/PrimaryButton';
import { useDriverDuty } from '@/context/DriverDutyContext';
import { DRIVER_ROUTES, routeForTripStatus } from '@/navigation/routes';
import { fetchVerifiedHospitalChoices } from '@/services/driverDuty';
import { haversineDistanceKm } from '@/services/driverLocation';
import { colors, fonts, fontSizes, radius, spacing } from '@/theme/tokens';

/** Screen 7: Patient Picked Up! Confirms or selects receiving hospital before `EN_ROUTE_TO_HOSPITAL`. */
export default function TripPatientPickedUpScreen() {
  const router = useRouter();
  const { activeTrip, advancingTrip, dutyError, advanceTripStatus } = useDriverDuty();
  const [hospitals, setHospitals] = useState<HospitalChoiceItem[]>([]);
  const [loadingHosp, setLoadingHosp] = useState(true);
  const [hospError, setHospError] = useState<string | null>(null);
  const [selectedHospitalId, setSelectedHospitalId] = useState<string | null>(activeTrip?.hospital_id ?? null);

  useEffect(() => {
    if (activeTrip?.hospital_id) {
      setSelectedHospitalId(activeTrip.hospital_id);
    }
  }, [activeTrip?.hospital_id]);

  useEffect(() => {
    let active = true;
    fetchVerifiedHospitalChoices()
      .then((list) => {
        if (!active) return;
        setHospitals(list);
        setHospError(null);
        if (list.length > 0) {
          const ready = list.find((h) => h.is_accepting_emergencies && h.is_readiness_confirmed);
          setSelectedHospitalId((prev) => prev ?? (ready ?? list[0]).hospital_id);
        }
      })
      .catch((err) => {
        if (!active) return;
        setHospError(err instanceof Error ? err.message : 'Unable to load verified hospitals.');
      })
      .finally(() => {
        if (active) setLoadingHosp(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const sortedHospitals = useMemo(() => {
    const pLat = activeTrip?.latitude ?? null;
    const pLon = activeTrip?.longitude ?? null;
    return [...hospitals].sort((a, b) => {
      const da = pLat !== null && pLon !== null && a.latitude !== null && a.longitude !== null
        ? haversineDistanceKm(pLat, pLon, a.latitude, a.longitude)
        : 999;
      const db = pLat !== null && pLon !== null && b.latitude !== null && b.longitude !== null
        ? haversineDistanceKm(pLat, pLon, b.latitude, b.longitude)
        : 999;
      return da - db;
    });
  }, [activeTrip?.latitude, activeTrip?.longitude, hospitals]);

  const onContinueToHospital = async () => {
    if (!activeTrip) return;
    if (activeTrip.driver_status !== 'PATIENT_ONBOARD') {
      router.replace(routeForTripStatus(activeTrip.driver_status));
      return;
    }
    const targetHospId = selectedHospitalId ?? activeTrip.hospital_id;
    const ok = await advanceTripStatus('EN_ROUTE_TO_HOSPITAL', {
      hospitalId: targetHospId,
      etaMinutes: activeTrip.eta_minutes ?? 8,
    });
    if (ok) {
      router.replace(DRIVER_ROUTES.tripNavigateHospital);
    }
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <DriverHeader title="Patient Picked Up!" subtitle="Select or Confirm Receiving Hospital" />

        {!activeTrip ? (
          <MissingTripFallback />
        ) : (
          <>
            {dutyError ? <Text style={styles.errorText}>{dutyError}</Text> : null}

            <View style={styles.banner}>
              <CheckCircle2 size={32} color={colors.success} />
              <Text style={styles.bannerTitle}>Patient Safely Onboard</Text>
              <Text style={styles.bannerSub}>
                Confirm destination hospital before travelling (`ls_hospital_incoming` notifies ED staff).
              </Text>
            </View>

            <View style={styles.listCard}>
              <Text style={styles.sectionTitle}>Verified Hospitals</Text>
              {hospError ? <Text style={styles.errorText}>{hospError}</Text> : null}
              {loadingHosp ? (
                <ActivityIndicator color={colors.primary} />
              ) : sortedHospitals.length === 0 ? (
                <Text style={styles.emptyText}>No verified hospitals returned.</Text>
              ) : (
                sortedHospitals.map((h) => {
                  const chosen = selectedHospitalId === h.hospital_id;
                  const hasCoords = h.latitude !== null && h.longitude !== null;
                  const distKm =
                    hasCoords && activeTrip.latitude != null && activeTrip.longitude != null
                      ? haversineDistanceKm(activeTrip.latitude, activeTrip.longitude, h.latitude!, h.longitude!).toFixed(1)
                      : null;
                  const eqLabels =
                    h.available_equipment && h.available_equipment.length > 0
                      ? h.available_equipment
                          .filter((e) => e.status === 'available' && e.available_qty > 0)
                          .slice(0, 3)
                          .map((e) => `${e.name} (${e.available_qty})`)
                      : h.available_equipment_categories;
                  return (
                    <Pressable
                      key={h.hospital_id}
                      accessibilityRole="button"
                      onPress={() => setSelectedHospitalId(h.hospital_id)}
                      style={[styles.hospRow, chosen && styles.hospRowSelected]}
                    >
                      <Building2 size={18} color={chosen ? colors.primary : colors.textMuted} />
                      <View style={{ flex: 1, gap: 2 }}>
                        <Text style={styles.hospName}>
                          {h.name}
                          {distKm ? ` · ${distKm} km` : ''}
                        </Text>
                        {h.address ? (
                          <Text style={styles.hospMeta} numberOfLines={2}>
                            {h.address}
                          </Text>
                        ) : null}
                        <Text style={styles.hospMeta}>
                          {h.is_accepting_emergencies
                            ? 'ACCEPTING'
                            : h.is_readiness_confirmed
                              ? h.acceptance_status.toUpperCase()
                              : 'UNCONFIRMED READINESS'}
                          {typeof h.total_available_beds === 'number'
                            ? ` · Beds: ${h.total_available_beds} avail (ER ${h.emergency_available ?? 0}, ICU ${h.icu_available ?? 0})`
                            : ''}
                          {typeof h.doctors_available === 'number' && h.doctors_available > 0
                            ? ` · Doctors: ${h.doctors_available}`
                            : ''}
                        </Text>
                        <Text style={styles.hospMeta}>
                          {hasCoords
                            ? `GPS: ${h.latitude!.toFixed(4)}, ${h.longitude!.toFixed(4)}`
                            : 'Map GPS coordinates not added'}
                          {eqLabels.length > 0 ? ` · Equip: ${eqLabels.join(', ')}` : ''}
                        </Text>
                        <Pressable
                          onPress={() => openMapsDestination(h.latitude, h.longitude, `${h.name} ${h.address}`)}
                          hitSlop={6}
                          style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 }}
                        >
                          <MapPin size={12} color={colors.primary} />
                          <Text style={{ fontFamily: fonts.semibold, fontSize: fontSizes.caption, color: colors.primary }}>
                            {hasCoords ? 'Preview Location in Maps' : 'Locate by Address in Maps'}
                          </Text>
                        </Pressable>
                      </View>
                      {chosen ? <CheckCircle2 size={18} color={colors.primary} /> : null}
                    </Pressable>
                  );
                })
              )}
            </View>

            <PrimaryButton
              label="Continue (En Route to Hospital)"
              variant="emergency"
              loading={advancingTrip}
              disabled={!selectedHospitalId && !activeTrip.hospital_id}
              onPress={() => void onContinueToHospital()}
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
  banner: {
    backgroundColor: colors.surface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.xl,
    alignItems: 'center',
    gap: spacing.sm,
  },
  bannerTitle: { fontFamily: fonts.bold, fontSize: fontSizes.title, color: colors.navy },
  bannerSub: { fontFamily: fonts.regular, fontSize: fontSizes.body, color: colors.textMuted, textAlign: 'center' },
  listCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  sectionTitle: { fontFamily: fonts.bold, fontSize: fontSizes.cardTitle, color: colors.text },
  emptyText: { fontFamily: fonts.regular, fontSize: fontSizes.body, color: colors.textMuted },
  hospRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    borderRadius: radius.input,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
  },
  hospRowSelected: { borderColor: colors.primary, backgroundColor: colors.lightBlue },
  hospName: { fontFamily: fonts.bold, fontSize: fontSizes.body, color: colors.text },
  hospMeta: { fontFamily: fonts.regular, fontSize: fontSizes.caption, color: colors.textMuted, marginTop: 2 },
});
