import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Button, Input, Segmented } from '@/components/ui';
import { ErrorBanner, OpsPage } from '@/components/ops';
import { useToast } from '@/context/ToastContext';
import { useProfile } from '@/hooks/useProfile';
import { submitApplication } from '@/services/applications';
import { config } from '@/services/config';
import { mapOpsError } from '@/services/opsErrors';
import { validateDriverForm, type DriverForm } from '@/utils/applications';
import { colors, fonts } from '@/theme';

export default function ApplyDriver() {
  const router = useRouter();
  const toast = useToast();
  const { fullName, phone, email } = useProfile();
  const [f, setF] = useState<DriverForm>({ fullName: '', mobile: '', licence: '', registration: '', type: '' });
  const [errors, setErrors] = useState<Partial<Record<keyof DriverForm, string>>>({});
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const set = <K extends keyof DriverForm>(k: K, v: DriverForm[K]) => setF((p) => ({ ...p, [k]: v }));
  const val = { ...f, fullName: f.fullName || fullName, mobile: f.mobile || phone };

  const submit = async () => {
    setFailure('');
    const r = validateDriverForm(val, config.defaultDialCode);
    if (!r.ok) { setErrors(r.errors); return; }
    setErrors({});
    setBusy(true);
    try {
      await submitApplication(r.payload);
      toast.show('Application submitted. An administrator will review it.', 'success');
      router.replace('/apply');
    } catch (e) {
      const m = mapOpsError(e);
      setFailure(m.code === 'duplicate' ? 'You already have a pending driver application.' : m.code === 'already_has_role' ? m.message : m.message);
      setBusy(false);
    }
  };

  return (
    <OpsPage title="Apply as a driver" back="/apply">
      {failure ? <ErrorBanner message={failure} /> : null}
      <Input label="Full name" value={val.fullName} onChangeText={(v) => set('fullName', v)} error={errors.fullName} autoCapitalize="words" />
      <Input label="Mobile number" value={val.mobile} onChangeText={(v) => set('mobile', v)} error={errors.mobile} keyboardType="phone-pad" />
      <Input label="Email (from your account)" value={email} editable={false} />
      <Input label="Driving licence number" value={f.licence} onChangeText={(v) => set('licence', v)} error={errors.licence} autoCapitalize="characters" />
      <Input label="Ambulance registration" value={f.registration} onChangeText={(v) => set('registration', v)} error={errors.registration} autoCapitalize="characters" placeholder="KA01AB1234" />
      <View style={{ gap: 6 }}>
        <Text style={styles.label}>Ambulance type</Text>
        <Segmented accessibilityLabel="Ambulance type" value={(f.type || 'none') as 'ALS' | 'BLS' | 'none'} onChange={(v) => set('type', v === 'none' ? '' : v)}
          options={[{ id: 'ALS', label: 'ALS' }, { id: 'BLS', label: 'BLS' }]} />
        <Text style={styles.hint}>ALS = advanced life support (paramedic equipment). BLS = basic life support.</Text>
        {errors.type ? <Text style={styles.err}>{errors.type}</Text> : null}
      </View>
      <Button title="Submit application" onPress={submit} loading={busy} />
      <Text style={styles.hint}>Submitting does not make you a driver. An administrator must approve it first.</Text>
    </OpsPage>
  );
}

const styles = StyleSheet.create({
  label: { fontFamily: fonts.semibold, fontSize: 12, color: colors.text },
  hint: { fontFamily: fonts.regular, fontSize: 10, lineHeight: 15, color: colors.textMuted },
  err: { fontFamily: fonts.regular, fontSize: 11, color: colors.emergency },
});
