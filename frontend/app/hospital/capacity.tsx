import React, { useEffect, useState } from 'react';
import { StyleSheet, Switch, Text, View } from 'react-native';
import { Button, Input, StatusPill } from '@/components/ui';
import { ErrorBanner, LoadState, OpsPage, Panel, SectionTitle } from '@/components/ops';
import { useToast } from '@/context/ToastContext';
import { useLoad } from '@/hooks/useLoad';
import { useProfile } from '@/hooks/useProfile';
import { fetchCapacity, fetchMyStaff, updateCapacity } from '@/services/hospital';
import { mapOpsError } from '@/services/opsErrors';
import { formatRequestTime } from '@/utils/emergency';
import { capacitySourceLabel, validateCapacity, type CapacityInput } from '@/utils/trip';
import { colors, fonts } from '@/theme';

const GROUPS = [
  { key: 'general', title: 'General beds' },
  { key: 'emergency', title: 'Emergency beds' },
  { key: 'icu', title: 'ICU beds' },
] as const;

/** Staff enter bed numbers by hand. They are stored with a timestamp and always labelled as manual demonstration data. */
export default function HospitalCapacity() {
  const toast = useToast();
  const { userId } = useProfile();
  const { data, status, error, reload } = useLoad(async () => {
    const staff = await fetchMyStaff(userId as string);
    return staff ? { staff, capacity: await fetchCapacity(staff.hospital_id) } : null;
  }, { enabled: Boolean(userId) });
  const [form, setForm] = useState<CapacityInput | null>(null);
  const [trauma, setTrauma] = useState(false);
  const [notes, setNotes] = useState('');
  const [errors, setErrors] = useState<Partial<Record<keyof CapacityInput, string>>>({});
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const cap = data?.capacity ?? null;

  useEffect(() => {
    if (cap && !form) {
      setForm({
        general_total: String(cap.general_total), general_available: String(cap.general_available),
        emergency_total: String(cap.emergency_total), emergency_available: String(cap.emergency_available),
        icu_total: String(cap.icu_total), icu_available: String(cap.icu_available),
      });
      setTrauma(cap.trauma_available);
      setNotes(cap.trauma_notes ?? '');
    }
  }, [cap, form]);

  const save = async () => {
    if (!form || !data?.staff) return;
    setFailure('');
    const v = validateCapacity(form);
    if (!v.ok) { setErrors(v.errors); return; }
    setErrors({});
    setBusy(true);
    try {
      await updateCapacity(data.staff.hospital_id, { ...v.values, trauma_available: trauma, trauma_notes: notes.trim() || null });
      toast.show('Capacity saved with the current time.', 'success');
      await reload();
    } catch (e) {
      setFailure(mapOpsError(e).message);
    } finally {
      setBusy(false);
    }
  };

  const src = cap ? capacitySourceLabel(cap.data_source, cap.updated_at) : null;
  return (
    <OpsPage title="Hospital capacity" back="/hospital">
      <LoadState status={status} error={error} onRetry={reload} empty={!data || !cap} emptyTitle="No capacity record" emptyMessage="Only approved hospital staff can manage capacity.">
        {form ? (
          <>
            {failure ? <ErrorBanner message={failure} /> : null}
            <Panel tone="warn">
              <Text style={styles.body}>These numbers are typed in by staff. They are demonstration data, not a verified hospital system, and nothing is shown as available until you enter it.</Text>
            </Panel>
            {src ? <StatusPill label={src.text} tone={src.tone} /> : null}
            <Text style={styles.muted}>{cap?.updated_at ? `Last updated ${formatRequestTime(cap.updated_at)}` : 'Never updated'}</Text>
            {GROUPS.map((g) => {
              const t = `${g.key}_total` as const; const a = `${g.key}_available` as const;
              return (
                <View key={g.key} style={{ gap: 8 }}>
                  <SectionTitle>{g.title}</SectionTitle>
                  <View style={styles.row}>
                    <View style={{ flex: 1 }}><Input label="Total" value={form[t]} onChangeText={(v) => setForm({ ...form, [t]: v })} keyboardType="number-pad" error={errors[t]} /></View>
                    <View style={{ flex: 1 }}><Input label="Available now" value={form[a]} onChangeText={(v) => setForm({ ...form, [a]: v })} keyboardType="number-pad" error={errors[a]} /></View>
                  </View>
                </View>
              );
            })}
            <SectionTitle>Trauma facilities</SectionTitle>
            <Panel>
              <View style={styles.row}>
                <Text style={[styles.body, { flex: 1 }]}>Trauma care available</Text>
                <Switch value={trauma} onValueChange={setTrauma} trackColor={{ true: colors.success, false: colors.border }} accessibilityLabel="Trauma facilities available" />
              </View>
              <Input label="Notes (optional)" value={notes} onChangeText={setNotes} maxLength={300} placeholder="e.g. Level 2 trauma, CT on site" />
            </Panel>
            <Button title="Save capacity" onPress={save} loading={busy} />
          </>
        ) : null}
      </LoadState>
    </OpsPage>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  body: { fontFamily: fonts.regular, fontSize: 12, lineHeight: 17, color: colors.text },
  muted: { fontFamily: fonts.regular, fontSize: 11, color: colors.textMuted },
});
