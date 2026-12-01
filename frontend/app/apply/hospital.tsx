import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Button, Input } from '@/components/ui';
import { ErrorBanner, LoadState, OpsPage } from '@/components/ops';
import { useToast } from '@/context/ToastContext';
import { useLoad } from '@/hooks/useLoad';
import { useProfile } from '@/hooks/useProfile';
import { submitApplication } from '@/services/applications';
import { config } from '@/services/config';
import { listHospitals } from '@/services/hospital';
import { mapOpsError } from '@/services/opsErrors';
import { validateStaffForm, type StaffForm } from '@/utils/applications';
import { colors, fonts } from '@/theme';

export default function ApplyHospital() {
  const router = useRouter();
  const toast = useToast();
  const { fullName, phone, email } = useProfile();
  const hospitals = useLoad(listHospitals);
  const [f, setF] = useState<StaffForm>({ fullName: '', mobile: '', designation: '', department: '', hospitalId: '' });
  const [errors, setErrors] = useState<Partial<Record<keyof StaffForm, string>>>({});
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const set = <K extends keyof StaffForm>(k: K, v: StaffForm[K]) => setF((p) => ({ ...p, [k]: v }));
  const val = { ...f, fullName: f.fullName || fullName, mobile: f.mobile || phone };

  const submit = async () => {
    setFailure('');
    const r = validateStaffForm(val, config.defaultDialCode);
    if (!r.ok) { setErrors(r.errors); return; }
    setErrors({});
    setBusy(true);
    try {
      await submitApplication(r.payload);
      toast.show('Application submitted. An administrator will review it.', 'success');
      router.replace('/apply');
    } catch (e) {
      setFailure(mapOpsError(e).message);
      setBusy(false);
    }
  };

  const list = hospitals.data ?? [];
  return (
    <OpsPage title="Apply as hospital staff" back="/apply">
      {failure ? <ErrorBanner message={failure} /> : null}
      <Input label="Full name" value={val.fullName} onChangeText={(v) => set('fullName', v)} error={errors.fullName} autoCapitalize="words" />
      <Input label="Mobile number" value={val.mobile} onChangeText={(v) => set('mobile', v)} error={errors.mobile} keyboardType="phone-pad" />
      <Input label="Email (from your account)" value={email} editable={false} />
      <Input label="Designation" value={f.designation} onChangeText={(v) => set('designation', v)} error={errors.designation} placeholder="Duty nurse" />
      <Input label="Department (optional)" value={f.department} onChangeText={(v) => set('department', v)} error={errors.department} placeholder="Emergency" />
      <Text style={styles.label}>Your hospital</Text>
      <LoadState status={hospitals.status} error={hospitals.error} onRetry={hospitals.reload} empty={list.length === 0}
        emptyTitle="No hospitals yet" emptyMessage="Hospitals are added by an administrator. Run migration 003 in Supabase.">
        <View style={{ gap: 8 }}>
          {list.map((h) => {
            const on = f.hospitalId === h.id;
            return (
              <Pressable key={h.id} onPress={() => set('hospitalId', h.id)} accessibilityRole="radio" accessibilityState={{ selected: on, checked: on }}
                style={[styles.hosp, on && styles.hospOn]}>
                <Text style={styles.hospName}>{h.name}</Text>
                <Text style={styles.hint}>{h.address}{h.is_demo ? ' · demonstration hospital' : ''}</Text>
              </Pressable>
            );
          })}
        </View>
      </LoadState>
      {errors.hospitalId ? <Text style={styles.err}>{errors.hospitalId}</Text> : null}
      <Button title="Submit application" onPress={submit} loading={busy} />
      <Text style={styles.hint}>Submitting does not give access. An administrator must approve it first.</Text>
    </OpsPage>
  );
}

const styles = StyleSheet.create({
  label: { fontFamily: fonts.semibold, fontSize: 12, color: colors.text },
  hint: { fontFamily: fonts.regular, fontSize: 10, lineHeight: 15, color: colors.textMuted },
  err: { fontFamily: fonts.regular, fontSize: 11, color: colors.emergency },
  hosp: { borderWidth: 1.5, borderColor: colors.border, borderRadius: 14, padding: 12, backgroundColor: colors.surface, gap: 2 },
  hospOn: { borderColor: colors.primary, backgroundColor: colors.lightBlue },
  hospName: { fontFamily: fonts.semibold, fontSize: 13, color: colors.navy },
});
