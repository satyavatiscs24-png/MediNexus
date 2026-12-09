import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Building2, CheckCircle2, Phone, Siren, TriangleAlert, UserRound } from 'lucide-react-native';
import { Button, ChoiceRow, Input, Screen, StatusPill } from '@/components/ui';
import { AppBar } from '@/components/home/AppBar';
import { DemoNotice } from '@/components/emergency/DemoNotice';
import { MapPlaceholder } from '@/components/emergency/MapPlaceholder';
import { useEmergencyDraft } from '@/context/EmergencyDraftContext';
import { useProfile } from '@/hooks/useProfile';
import { config } from '@/services/config';
import { createRequest, EmergencyError, listMyRequests } from '@/services/emergency';
import { fetchNearbySuitableHospitals } from '@/services/hospital';
import { colors, fonts, sizes } from '@/theme';
import { buildPayload, isActive, normalizePhone, sourceLabel, typeLabel, type DraftErrors } from '@/utils/emergency';
import { formatDistanceMeters, type HospitalWithDistance, type NearbyHospitalTierResult } from '@/utils/hospitals';
import { maskedPhone } from '@/utils/profile';

/**
 * Figma 12 · Request ambulance (step 2: details).
 * Creates a real row in Supabase `emergency_requests`. It is a DEMO record: nothing is dispatched.
 */
export default function RequestAmbulance() {
  const router = useRouter();
  const { draft, update, reset } = useEmergencyDraft();
  const { fullName, phone, status: profileStatus } = useProfile();
  const [errors, setErrors] = useState<DraftErrors>({});
  const [submitting, setSubmitting] = useState(false);
  const [failure, setFailure] = useState<EmergencyError | null>(null);
  const [nearbyLoading, setNearbyLoading] = useState(false);
  const [nearbyResult, setNearbyResult] = useState<NearbyHospitalTierResult | null>(null);
  const [useGeneralFallback, setUseGeneralFallback] = useState(false);

  // Set once the request is saved, so clearing the draft does not send the person back to step 1.
  const finished = useRef(false);
  const prefilled = useRef(false);

  // Nobody should land here without a type (for example after the app restarted). Send them to step 1.
  useEffect(() => {
    if (!draft.type && !finished.current) router.replace('/emergency/type');
  }, [draft.type, router]);

  // Prefill the contact number from the profile once, if the person has not typed one.
  useEffect(() => {
    if (prefilled.current || !phone) return;
    prefilled.current = true;
    if (!draft.contactPhone) update({ contactPhone: phone });
  }, [phone, draft.contactPhone, update]);

  // Search nearby suitable verified hospitals strictly within 500 m -> 1 km -> 2 km whenever GPS pickup or type changes.
  const locLat = draft.location?.source === 'gps' ? draft.location.latitude : undefined;
  const locLon = draft.location?.source === 'gps' ? draft.location.longitude : undefined;
  useEffect(() => {
    let active = true;
    if (locLat == null || locLon == null || !draft.type) {
      setNearbyResult(null);
      setNearbyLoading(false);
      if (draft.receivingHospitalId) {
        update({ receivingHospitalId: null, receivingHospitalName: null });
      }
      return;
    }
    setNearbyLoading(true);
    setUseGeneralFallback(false);
    fetchNearbySuitableHospitals({ latitude: locLat, longitude: locLon }, draft.type)
      .then((res) => {
        if (!active) return;
        setNearbyResult(res);
        if (res.hospitals.length > 0) {
          const stillValid = res.hospitals.find((h) => h.id === draft.receivingHospitalId);
          const picked = stillValid ?? res.hospitals[0];
          if (picked.id !== draft.receivingHospitalId || picked.name !== draft.receivingHospitalName) {
            update({ receivingHospitalId: picked.id, receivingHospitalName: picked.name });
          }
        } else if (draft.receivingHospitalId) {
          update({ receivingHospitalId: null, receivingHospitalName: null });
        }
      })
      .finally(() => {
        if (active) setNearbyLoading(false);
      });
    return () => {
      active = false;
    };
  }, [locLat, locLon, draft.type]);

  const contactPreview = draft.contactPhone.trim() ? maskedPhone(normalizePhone(draft.contactPhone, config.defaultDialCode)) : '—';
  const patientLabel = draft.forSelf ? fullName || 'You' : draft.patientName.trim() || 'Someone else';

  const submit = async () => {
    if (submitting) return;
    setFailure(null);
    const result = buildPayload(draft, fullName, config.defaultDialCode);
    if (!result.ok) {
      setErrors(result.errors);
      return;
    }
    setErrors({});
    setSubmitting(true);
    try {
      const created = await createRequest(result.payload);
      finished.current = true;
      const pickedHospName = created.receiving_hospital_name ?? draft.receivingHospitalName ?? '';
      reset();
      router.replace({
        pathname: '/emergency/submitted',
        params: { id: created.id, fresh: '1', ...(pickedHospName ? { hospitalName: pickedHospName } : {}) },
      });
    } catch (e) {
      setFailure(e instanceof EmergencyError ? e : new EmergencyError('unknown', 'Something went wrong. Please try again.'));
      setSubmitting(false);
    }
  };

  const openActive = async () => {
    try {
      const active = (await listMyRequests()).find((r) => isActive(r.status));
      if (active) router.replace({ pathname: '/emergency/submitted', params: { id: active.id } });
      else router.replace('/requests');
    } catch {
      router.replace('/requests');
    }
  };

  return (
    <Screen padded={false} background={colors.background}>
      <View style={styles.wrap}>
        <AppBar title="Request Ambulance" backFallback="/emergency/type" />
        <View style={styles.body}>
          <View style={styles.badgeRow}>
            <StatusPill label="EMERGENCY REQUEST" tone="emergency" />
            <Pressable onPress={() => router.push('/emergency/type')} accessibilityRole="button" accessibilityLabel="Change emergency type" hitSlop={8}>
              <Text style={styles.link}>{draft.type ? `${typeLabel(draft.type)} · Change` : 'Choose type'}</Text>
            </Pressable>
          </View>
          {errors.type ? <Text style={styles.fieldError}>{errors.type}</Text> : null}

          <DemoNotice />

          {/* Pickup location */}
          <View style={styles.pickup}>
            <MapPlaceholder height={120} />
            <View style={styles.pickupInfo}>
              <View style={styles.pickupHead}>
                <Text style={styles.eyebrow}>PICKUP LOCATION</Text>
                <Pressable onPress={() => router.push('/emergency/location')} accessibilityRole="button" accessibilityLabel={draft.location ? 'Edit pickup location' : 'Choose pickup location'} hitSlop={8}>
                  <Text style={styles.link}>{draft.location ? 'Edit' : 'Choose'}</Text>
                </Pressable>
              </View>
              {draft.location ? (
                <>
                  <Text style={styles.address}>{draft.location.address}</Text>
                  <Text style={styles.muted}>{sourceLabel(draft.location.source)} · Confirm this is where help is needed</Text>
                </>
              ) : (
                <Text style={styles.muted}>No location chosen yet. Use your phone’s location or type an address.</Text>
              )}
              {errors.location ? <Text style={styles.fieldError}>{errors.location}</Text> : null}
            </View>
          </View>

          {/* Nearby Suitable Hospitals (500 m -> 1 km -> 2 km) */}
          <View style={styles.hospSection}>
            <View style={styles.hospHead}>
              <Text style={styles.section}>Receiving hospital (within 2 km)</Text>
              {nearbyResult ? (
                <StatusPill
                  label={nearbyResult.hospitals.length > 0 ? `WITHIN ${nearbyResult.radiusLabel.toUpperCase()}` : 'NONE IN 2 KM'}
                  tone={nearbyResult.hospitals.length > 0 ? 'info' : 'warning'}
                />
              ) : null}
            </View>
            {locLat == null || locLon == null ? (
              <View style={styles.hospNotice}>
                <TriangleAlert size={16} color={colors.warning} />
                <Text style={styles.muted}>
                  Use GPS location above to view suitable hospitals within 500 m, 1 km, or 2 km. Without GPS coordinates, responders will use general dispatch.
                </Text>
              </View>
            ) : nearbyLoading ? (
              <View style={styles.hospLoading}>
                <ActivityIndicator size="small" color={colors.primary} />
                <Text style={styles.muted}>Searching verified hospitals (500 m → 1 km → 2 km)…</Text>
              </View>
            ) : nearbyResult && nearbyResult.hospitals.length > 0 ? (
              <View style={styles.hospList}>
                {nearbyResult.expanded ? (
                  <Text style={styles.muted}>No suitable hospital found within 500 m; showing nearest matches within {nearbyResult.radiusLabel}.</Text>
                ) : null}
                {nearbyResult.hospitals.map((h: HospitalWithDistance) => {
                  const selected = draft.receivingHospitalId === h.id;
                  const eqSummary =
                    h.equipment && h.equipment.length > 0
                      ? h.equipment
                          .filter((e) => e.status === 'available' && e.available_qty > 0)
                          .slice(0, 3)
                          .map((e) => e.name)
                          .join(' · ')
                      : [h.oxygenReady ? 'Oxygen' : null, h.equipmentReady ? 'Critical Equipment' : null, h.icuReady ? 'ICU Bay' : null]
                          .filter(Boolean)
                          .join(' · ') || 'Standard ED Facilities';
                  const bedsSummary = `${h.emergencyAvailable} ER · ${h.icuAvailable} ICU · ${h.generalAvailable} General open`;
                  const acceptLabel =
                    h.acceptanceStatus === 'limited' ? 'Limited Capacity' : h.isAcceptingEmergencies ? 'Accepting Emergencies' : 'Check Availability';
                  return (
                    <Pressable
                      key={h.id}
                      onPress={() => {
                        setUseGeneralFallback(false);
                        update({ receivingHospitalId: h.id, receivingHospitalName: h.name });
                      }}
                      accessibilityRole="button"
                      accessibilityLabel={`Select ${h.name}`}
                      style={[styles.hospCard, selected && styles.hospCardSelected]}
                    >
                      <View style={styles.hospCardTop}>
                        <View style={styles.hospTitleRow}>
                          <Building2 size={16} color={selected ? colors.primary : colors.navy} />
                          <Text style={styles.hospName} numberOfLines={1}>
                            {h.name}
                          </Text>
                        </View>
                        <Text style={styles.hospDist}>{formatDistanceMeters(h.distanceMeters)}</Text>
                      </View>
                      <Text style={styles.hospAccept}>{acceptLabel}</Text>
                      <Text style={styles.hospMeta}>Beds: {bedsSummary}</Text>
                      <Text style={styles.hospMeta} numberOfLines={1}>
                        Facilities: {eqSummary}
                      </Text>
                      {selected ? (
                        <View style={styles.selectedTag}>
                          <CheckCircle2 size={14} color={colors.primary} />
                          <Text style={styles.selectedTagText}>Selected receiving hospital</Text>
                        </View>
                      ) : null}
                    </Pressable>
                  );
                })}
              </View>
            ) : (
              <View style={styles.hospEmpty}>
                <View style={styles.hospTitleRow}>
                  <TriangleAlert size={16} color={colors.emergency} />
                  <Text style={styles.hospEmptyTitle}>No suitable hospitals within 2 km</Text>
                </View>
                <Text style={styles.muted}>
                  {nearbyResult?.message ?? 'No suitable hospitals with confirmed emergency capacity exist within 2 km.'}
                </Text>
                <View style={styles.fallbackBtns}>
                  <Button title="Call 112 Emergency" variant="emergency" onPress={() => void Linking.openURL('tel:112')} />
                  <Button
                    title={useGeneralFallback ? 'General dispatch selected ✓' : 'Use general dispatch fallback'}
                    variant="secondary"
                    onPress={() => {
                      setUseGeneralFallback(true);
                      update({ receivingHospitalId: null, receivingHospitalName: null });
                    }}
                  />
                </View>
              </View>
            )}
          </View>

          {/* Who */}
          <Text style={styles.section}>Who needs assistance?</Text>
          <ChoiceRow
            accessibilityLabel="Who needs assistance"
            value={draft.forSelf ? 'self' : 'other'}
            onChange={(id) => update({ forSelf: id === 'self' })}
            options={[
              { id: 'self', label: 'Myself' },
              { id: 'other', label: 'Someone else' },
            ]}
          />
          {draft.forSelf ? (
            <View style={styles.selfRow}>
              <UserRound size={16} color={colors.textMuted} />
              <Text style={styles.muted}>
                {profileStatus === 'loading' && !fullName ? 'Loading your name…' : fullName ? `Patient: ${fullName}` : 'Your name is missing from your profile.'}
              </Text>
            </View>
          ) : (
            <>
              <Input
                label="Patient name"
                value={draft.patientName}
                onChangeText={(v) => update({ patientName: v })}
                error={errors.patientName}
                autoCapitalize="words"
                placeholder="Full name"
                leftIcon={<UserRound size={sizes.inputIcon} color={colors.placeholder} />}
              />
              <Input
                label="Patient age (optional)"
                value={draft.patientAge}
                onChangeText={(v) => update({ patientAge: v.replace(/\D/g, '').slice(0, 3) })}
                error={errors.patientAge}
                keyboardType="number-pad"
                placeholder="For example 42"
              />
            </>
          )}
          {draft.forSelf && errors.patientName ? <Text style={styles.fieldError}>{errors.patientName}</Text> : null}
          {draft.forSelf && errors.patientAge ? <Text style={styles.fieldError}>{errors.patientAge}</Text> : null}

          <Input
            label="Contact number"
            value={draft.contactPhone}
            onChangeText={(v) => update({ contactPhone: v })}
            error={errors.contactPhone}
            keyboardType="phone-pad"
            autoComplete="tel"
            placeholder="+91 98765 43210"
            leftIcon={<Phone size={sizes.inputIcon} color={colors.placeholder} />}
          />

          <Input
            label="Helpful notes · Optional"
            value={draft.notes}
            onChangeText={(v) => update({ notes: v })}
            error={errors.notes}
            placeholder="Entrance, landmark or access notes"
            multiline
            maxLength={500}
          />

          {/* Summary */}
          <View style={styles.summary}>
            <Text style={styles.summaryTitle}>Request summary</Text>
            <SummaryRow k="Emergency" v={draft.type ? typeLabel(draft.type) : '—'} />
            <SummaryRow k="Patient" v={patientLabel} />
            <SummaryRow k="Pickup" v={draft.location?.address ?? '—'} />
            <SummaryRow
              k="Hospital"
              v={
                draft.receivingHospitalName
                  ? draft.receivingHospitalName
                  : useGeneralFallback
                    ? 'General emergency dispatch (no hospital within 2 km)'
                    : 'Not pre-selected'
              }
            />
            <SummaryRow k="Contact" v={contactPreview} />
          </View>

          <Text style={styles.safety}>If this is life-threatening, call 112 (India) or your local emergency number now.</Text>

          {failure ? (
            <View style={styles.failure} accessibilityLiveRegion="polite">
              <Text style={styles.failureText}>{failure.message}</Text>
              {failure.code === 'active_exists' ? (
                <Button title="View my active request" variant="secondary" onPress={openActive} />
              ) : null}
            </View>
          ) : null}

          <Button
            title={submitting ? 'Creating request…' : 'Confirm & Request Ambulance'}
            variant="emergency"
            loading={submitting}
            icon={submitting ? undefined : <Siren size={20} color={colors.surface} />}
            onPress={submit}
          />
          <Text style={styles.footnote}>This creates a demo request record only. No ambulance is dispatched.</Text>
        </View>
      </View>
    </Screen>
  );
}

function SummaryRow({ k, v }: { k: string; v: string }) {
  return (
    <View style={styles.summaryRow}>
      <Text style={styles.summaryKey}>{k}</Text>
      <Text style={styles.summaryVal} numberOfLines={2}>
        {v}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { width: '100%', maxWidth: 560, alignSelf: 'center' },
  body: { paddingHorizontal: sizes.screenPadding, paddingTop: 4, paddingBottom: 28, gap: 16 },
  badgeRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  link: { fontFamily: fonts.semibold, fontSize: 11, color: colors.primary },
  pickup: { backgroundColor: colors.surface, borderRadius: 20, padding: 10, gap: 12 },
  pickupInfo: { paddingHorizontal: 6, paddingBottom: 6, gap: 5 },
  pickupHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  eyebrow: { fontFamily: fonts.regular, fontSize: 9, letterSpacing: 0.6, color: colors.textMuted },
  address: { fontFamily: fonts.bold, fontSize: 13, lineHeight: 18, color: colors.navy },
  muted: { fontFamily: fonts.regular, fontSize: 11, lineHeight: 16, color: colors.textMuted },
  section: { fontFamily: fonts.bold, fontSize: 13, color: colors.navy },
  selfRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  fieldError: { fontFamily: fonts.regular, fontSize: 11, color: colors.emergency },
  summary: { backgroundColor: colors.surface, borderRadius: 16, padding: 14, gap: 9 },
  summaryTitle: { fontFamily: fonts.bold, fontSize: 12, color: colors.navy },
  summaryRow: { flexDirection: 'row', gap: 12 },
  summaryKey: { width: 70, fontFamily: fonts.regular, fontSize: 11, color: colors.textMuted },
  summaryVal: { flex: 1, fontFamily: fonts.semibold, fontSize: 11, lineHeight: 16, color: colors.text },
  safety: { fontFamily: fonts.regular, fontSize: 10, lineHeight: 15, color: colors.textMuted, textAlign: 'center' },
  failure: { backgroundColor: colors.emergencyTint, borderColor: colors.emergencyBorder, borderWidth: 1, borderRadius: 14, padding: 12, gap: 10 },
  failureText: { fontFamily: fonts.regular, fontSize: 12, lineHeight: 17, color: colors.navy },
  hospSection: { gap: 10 },
  hospHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  hospNotice: { flexDirection: 'row', gap: 8, backgroundColor: colors.surface, borderRadius: 14, padding: 12, alignItems: 'center' },
  hospLoading: { flexDirection: 'row', gap: 10, backgroundColor: colors.surface, borderRadius: 14, padding: 14, alignItems: 'center' },
  hospList: { gap: 10 },
  hospCard: { backgroundColor: colors.surface, borderRadius: 16, padding: 14, borderWidth: 1.5, borderColor: colors.border, gap: 4 },
  hospCardSelected: { borderColor: colors.primary, backgroundColor: '#F3F7FF' },
  hospCardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  hospTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 },
  hospName: { fontFamily: fonts.bold, fontSize: 13, color: colors.navy, flex: 1 },
  hospDist: { fontFamily: fonts.bold, fontSize: 12, color: colors.primary },
  hospAccept: { fontFamily: fonts.semibold, fontSize: 11, color: colors.success },
  hospMeta: { fontFamily: fonts.regular, fontSize: 11, color: colors.textMuted },
  selectedTag: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 4 },
  selectedTagText: { fontFamily: fonts.semibold, fontSize: 11, color: colors.primary },
  hospEmpty: { backgroundColor: colors.emergencyTint, borderColor: colors.emergencyBorder, borderWidth: 1, borderRadius: 16, padding: 14, gap: 8 },
  hospEmptyTitle: { fontFamily: fonts.bold, fontSize: 13, color: colors.navy },
  fallbackBtns: { gap: 8, marginTop: 4 },
  footnote: { fontFamily: fonts.regular, fontSize: 10, color: colors.textMuted, textAlign: 'center' },
});
