import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Ambulance, BedDouble, MapPin, Navigation, Phone, SearchX, ShieldCheck } from 'lucide-react-native';
import { Button, EmptyState, Screen, StatusPill } from '@/components/ui';
import { AppBar } from '@/components/home/AppBar';
import { HospitalPinMap } from '@/components/hospitals/HospitalPinMap';
import { DemoNotice } from '@/components/emergency/DemoNotice';
import { getHospitalDirectoryItem, subscribeToHospitalDirectoryUpdates } from '@/services/hospital';
import { colors, fonts, radius } from '@/theme';
import { hospitalAvailabilityInfo, type HospitalDirectoryItem } from '@/utils/hospitals';

/**
 * Figma 17 · Hospital detail (Phase 9).
 * Shows real hospital coordinates, bed availability breakdown (ER / ICU / General),
 * trauma notes, call & maps directions links, and ambulance request CTA.
 */
export default function HospitalDetail() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const [hospital, setHospital] = useState<HospitalDirectoryItem | null>(null);
  const [source, setSource] = useState<'supabase' | 'demo_fallback'>('supabase');
  const [loading, setLoading] = useState(true);

  const load = useCallback(
    async (silent = false) => {
      if (!id) {
        setLoading(false);
        return;
      }
      if (!silent) setLoading(true);
      const res = await getHospitalDirectoryItem(String(id));
      setHospital(res.item);
      setSource(res.source);
      if (!silent) setLoading(false);
    },
    [id],
  );

  useEffect(() => {
    void load(false);
    const unsub = subscribeToHospitalDirectoryUpdates(() => {
      void load(true);
    });
    const poll = setInterval(() => void load(true), 15000);
    return () => {
      unsub();
      clearInterval(poll);
    };
  }, [load]);

  if (loading) {
    return (
      <Screen padded={false} background={colors.background}>
        <AppBar title="Hospital Details" backFallback="/explore/hospitals" />
        <View style={styles.center}>
          <ActivityIndicator size="large" color={colors.primary} />
          <Text style={styles.muted}>Loading hospital details…</Text>
        </View>
      </Screen>
    );
  }

  if (!hospital) {
    return (
      <Screen padded={false} background={colors.background}>
        <AppBar title="Hospital Details" backFallback="/explore/hospitals" />
        <View style={styles.body}>
          <EmptyState
            icon={<SearchX size={40} color={colors.textMuted} />}
            title="Hospital not found"
            message="This hospital entry is missing or has not been seeded yet."
            actionLabel="Back to Nearby Hospitals"
            onAction={() => router.replace('/explore/hospitals')}
          />
        </View>
      </Screen>
    );
  }

  const avail = hospitalAvailabilityInfo(hospital);
  const openMaps = () => {
    if (hospital.latitude != null && hospital.longitude != null) {
      void Linking.openURL(`https://maps.google.com/?q=${hospital.latitude},${hospital.longitude}`);
    } else {
      void Linking.openURL(`https://maps.google.com/?q=${encodeURIComponent(hospital.address)}`);
    }
  };

  return (
    <Screen padded={false} background={colors.background}>
      <View style={styles.wrap}>
        <AppBar
          title="Hospital Details"
          backFallback="/explore/hospitals"
          right={
            <Pressable onPress={() => void load()} accessibilityRole="button" hitSlop={8}>
              <Text style={styles.refresh}>Refresh</Text>
            </Pressable>
          }
        />

        <View style={styles.body}>
          <View style={styles.heroCard}>
            <View style={styles.pillRow}>
              <StatusPill label={avail.label} tone={avail.tone} />
              <StatusPill label={source === 'supabase' ? 'SUPABASE' : 'DEMO PREVIEW'} tone={source === 'supabase' ? 'info' : 'warning'} />
            </View>
            <Text style={styles.title} accessibilityRole="header">
              {hospital.name}
            </Text>
            <View style={styles.addrRow}>
              <MapPin size={14} color={colors.textMuted} />
              <Text style={styles.addr}>{hospital.address}</Text>
            </View>
            {hospital.traumaLevel ? (
              <View style={styles.traumaRow}>
                <ShieldCheck size={15} color={hospital.traumaAvailable ? colors.success : colors.textMuted} />
                <Text style={styles.traumaText}>
                  {hospital.traumaLevel} {hospital.traumaAvailable ? '· Trauma bay active' : '· Routine stabilization'}
                </Text>
              </View>
            ) : null}
          </View>

          <HospitalPinMap hospitals={[{ ...hospital, distanceMeters: null }]} height={200} />

          {/* Emergency Readiness & Last Updated */}
          <View style={styles.card}>
            <View style={styles.cardHead}>
              <ShieldCheck size={18} color={hospital.isAcceptingEmergencies ? colors.success : colors.warning} />
              <Text style={styles.cardTitle}>
                {hospital.isAcceptingEmergencies
                  ? 'Accepting Emergencies'
                  : hospital.isReadinessConfirmed
                    ? `Readiness: ${(hospital.acceptanceStatus ?? 'unconfirmed').toUpperCase()}`
                    : 'Emergency Readiness Unconfirmed'}
              </Text>
            </View>
            <Text style={styles.muted}>
              Doctors on Duty: {hospital.doctorsAvailable ?? 0} · Nurses: {hospital.nursesAvailable ?? 0} ·{' '}
              ICU: {hospital.icuReady ? 'Ready' : 'Unconfirmed'} · Oxygen: {hospital.oxygenReady ? 'Ready' : 'Unconfirmed'}
            </Text>
            <Text style={styles.muted}>
              {hospital.updatedAt
                ? `Last updated: ${new Date(hospital.updatedAt).toLocaleString()}`
                : 'Last updated: Not updated by hospital staff yet'}
            </Text>
          </View>

          {/* Bed capacity breakdown */}
          <View style={styles.card}>
            <View style={styles.cardHead}>
              <BedDouble size={18} color={colors.primary} />
              <Text style={styles.cardTitle}>Live Bed Availability ({hospital.dataSource})</Text>
            </View>
            <BedRow label="Emergency Beds" available={hospital.emergencyAvailable} total={hospital.emergencyTotal} />
            <BedRow label="ICU Beds" available={hospital.icuAvailable} total={hospital.icuTotal} />
            <BedRow label="General Beds" available={hospital.generalAvailable} total={hospital.generalTotal} />
            {(hospital.isolationTotal ?? 0) > 0 ? (
              <BedRow label="Isolation Beds" available={hospital.isolationAvailable ?? 0} total={hospital.isolationTotal ?? 0} />
            ) : null}
            {(hospital.pediatricTotal ?? 0) > 0 ? (
              <BedRow label="Pediatric Beds" available={hospital.pediatricAvailable ?? 0} total={hospital.pediatricTotal ?? 0} />
            ) : null}
            {hospital.traumaNotes ? <Text style={styles.notes}>{hospital.traumaNotes}</Text> : null}
          </View>

          {/* Medical Equipment & Quantities */}
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Available Equipment &amp; Quantities</Text>
            {hospital.equipment && hospital.equipment.length > 0 ? (
              <View style={{ gap: 6 }}>
                {hospital.equipment.map((eq) => (
                  <View key={eq.id} style={styles.bedTop}>
                    <Text style={styles.bedLabel}>{eq.name}</Text>
                    <Text style={styles.bedVal}>
                      {eq.available_qty} / {eq.total_qty} ({eq.status.replace(/_/g, ' ')})
                    </Text>
                  </View>
                ))}
              </View>
            ) : (
              <Text style={styles.muted}>No active hospital equipment inventory published yet.</Text>
            )}
          </View>

          {/* Doctor & Specialist Availability */}
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Specialist Availability</Text>
            {hospital.specialists && hospital.specialists.length > 0 ? (
              <View style={{ gap: 8 }}>
                {hospital.specialists.map((sp) => (
                  <View key={sp.id} style={styles.bedTop}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.bedLabel}>{sp.specialization}</Text>
                      <Text style={styles.muted}>
                        {sp.doctor_name}
                        {sp.availability_date ? ` · ${sp.availability_date}` : ''}
                      </Text>
                    </View>
                    <StatusPill label={sp.is_present ? 'PRESENT' : 'ABSENT'} tone={sp.is_present ? 'success' : 'neutral'} />
                  </View>
                ))}
              </View>
            ) : (
              <Text style={styles.muted}>No specialist attendance schedule published yet.</Text>
            )}
          </View>

          {hospital.specialties.length > 0 ? (
            <View style={styles.card}>
              <Text style={styles.cardTitle}>Care & Departments</Text>
              <View style={styles.tags}>
                {hospital.specialties.map((s) => (
                  <View key={s} style={styles.tag}>
                    <Text style={styles.tagText}>{s}</Text>
                  </View>
                ))}
              </View>
            </View>
          ) : null}

          <DemoNotice />

          <View style={styles.actions}>
            <View style={styles.twoCol}>
              {hospital.phone ? (
                <Button
                  title="Call Hospital"
                  variant="secondary"
                  icon={<Phone size={17} color={colors.primary} />}
                  onPress={() => void Linking.openURL(`tel:${hospital.phone}`)}
                  style={{ flex: 1 }}
                />
              ) : null}
              <Button
                title="Directions"
                variant="secondary"
                icon={<Navigation size={17} color={colors.primary} />}
                onPress={openMaps}
                style={{ flex: 1 }}
              />
            </View>
            <Button
              title="Request Ambulance"
              variant="emergency"
              icon={<Ambulance size={19} color={colors.surface} />}
              onPress={() => router.push('/emergency/type')}
            />
          </View>
        </View>
      </View>
    </Screen>
  );
}

function BedRow({ label, available, total }: { label: string; available: number; total: number }) {
  const ratio = total > 0 ? Math.min(1, Math.max(0, available / total)) : 0;
  return (
    <View style={styles.bedRow}>
      <View style={styles.bedTop}>
        <Text style={styles.bedLabel}>{label}</Text>
        <Text style={styles.bedVal}>{total > 0 ? `${available} / ${total} available` : 'Not entered yet'}</Text>
      </View>
      <View style={styles.track}>
        <View style={[styles.fill, { width: `${Math.round(ratio * 100)}%` }]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1 },
  body: { width: '100%', maxWidth: 560, alignSelf: 'center', paddingHorizontal: 20, paddingBottom: 28, gap: 14 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingTop: 80, gap: 10 },
  muted: { fontFamily: fonts.regular, fontSize: 12, color: colors.textMuted },
  refresh: { fontFamily: fonts.semibold, fontSize: 13, color: colors.primary },
  heroCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.sosCard,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 8,
  },
  pillRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  title: { fontFamily: fonts.bold, fontSize: 19, color: colors.navy },
  addrRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 6 },
  addr: { flex: 1, fontFamily: fonts.regular, fontSize: 12, lineHeight: 18, color: colors.textMuted },
  traumaRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 },
  traumaText: { fontFamily: fonts.semibold, fontSize: 12, color: colors.navy },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.sosCard,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 12,
  },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  cardTitle: { fontFamily: fonts.bold, fontSize: 14, color: colors.navy },
  bedRow: { gap: 6 },
  bedTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  bedLabel: { fontFamily: fonts.semibold, fontSize: 12, color: colors.text },
  bedVal: { fontFamily: fonts.bold, fontSize: 12, color: colors.primary },
  track: { height: 7, borderRadius: 4, backgroundColor: colors.background, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 4, backgroundColor: colors.success },
  notes: { fontFamily: fonts.regular, fontSize: 11, lineHeight: 16, color: colors.textMuted },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tag: { backgroundColor: colors.lightBlue, paddingHorizontal: 10, paddingVertical: 5, borderRadius: radius.pill },
  tagText: { fontFamily: fonts.semibold, fontSize: 11, color: colors.primary },
  actions: { gap: 10 },
  twoCol: { flexDirection: 'row', gap: 10 },
});
