import React, { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Phone, Siren, UserRound } from 'lucide-react-native';
import { Button, ChoiceRow, Input, Screen, StatusPill } from '@/components/ui';
import { AppBar } from '@/components/home/AppBar';
import { DemoNotice } from '@/components/emergency/DemoNotice';
import { MapPlaceholder } from '@/components/emergency/MapPlaceholder';
import { useEmergencyDraft } from '@/context/EmergencyDraftContext';
import { useProfile } from '@/hooks/useProfile';
import { config } from '@/services/config';
import { createRequest, EmergencyError, listMyRequests } from '@/services/emergency';
import { colors, fonts, sizes } from '@/theme';
import { buildPayload, isActive, normalizePhone, sourceLabel, typeLabel, type DraftErrors } from '@/utils/emergency';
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
      reset();
      router.replace({ pathname: '/emergency/submitted', params: { id: created.id, fresh: '1' } });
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
  footnote: { fontFamily: fonts.regular, fontSize: 10, color: colors.textMuted, textAlign: 'center' },
});
