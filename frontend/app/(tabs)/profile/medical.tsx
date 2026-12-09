import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { HeartPulse, TriangleAlert } from 'lucide-react-native';
import { Button, Input, Screen, StatusPill } from '@/components/ui';
import { AppBar } from '@/components/home/AppBar';
import { useToast } from '@/context/ToastContext';
import { useProfile } from '@/hooks/useProfile';
import { AccountExtrasError, fetchMedicalProfile, saveMedicalProfile } from '@/services/accountExtras';
import { colors, fonts, radius, sizes } from '@/theme';
import { BLOOD_GROUPS, validateMedicalProfile, type MedicalProfileErrors } from '@/utils/accountExtras';

/**
 * Optional Medical Profile Foundation (Profile > Medical profile).
 * Kept completely separate from emergency ambulance dispatch. Resting heart rate is explicitly manual self-report only.
 */
export default function MedicalProfileScreen() {
  const router = useRouter();
  const toast = useToast();
  const { userId } = useProfile();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [bloodGroup, setBloodGroup] = useState('');
  const [heightCm, setHeightCm] = useState('');
  const [weightKg, setWeightKg] = useState('');
  const [restingHeartRate, setRestingHeartRate] = useState('');
  const [allergies, setAllergies] = useState('');
  const [chronicConditions, setChronicConditions] = useState('');
  const [medicalNotes, setMedicalNotes] = useState('');
  const [errors, setErrors] = useState<MedicalProfileErrors>({});

  useEffect(() => {
    if (!userId) {
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    fetchMedicalProfile(userId)
      .then((m) => {
        if (!active) return;
        setBloodGroup(m.blood_group ?? '');
        setHeightCm(m.height_cm != null ? String(m.height_cm) : '');
        setWeightKg(m.weight_kg != null ? String(m.weight_kg) : '');
        setRestingHeartRate(m.resting_heart_rate != null ? String(m.resting_heart_rate) : '');
        setAllergies(m.allergies ?? '');
        setChronicConditions(m.chronic_conditions ?? '');
        setMedicalNotes(m.medical_notes ?? '');
      })
      .catch((e) => {
        if (!active) return;
        toast.show(e instanceof AccountExtrasError ? e.message : 'Could not load medical profile.', 'error');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [userId, toast]);

  const handleSave = async () => {
    if (!userId || saving) return;
    const check = validateMedicalProfile({
      bloodGroup,
      heightCm,
      weightKg,
      restingHeartRate,
      allergies,
      chronicConditions,
      medicalNotes,
    });
    if (!check.ok) {
      setErrors(check.errors);
      return;
    }
    setErrors({});
    setSaving(true);
    try {
      await saveMedicalProfile(userId, check.value);
      toast.show('Medical profile saved.', 'success');
      router.back();
    } catch (e) {
      toast.show(e instanceof AccountExtrasError ? e.message : 'Could not save medical profile.', 'error');
      setSaving(false);
    }
  };

  return (
    <Screen padded={false} background={colors.background}>
      <View style={styles.wrap}>
        <AppBar title="Medical profile" backFallback="/profile" />
        <View style={styles.body}>
          <View style={styles.banner}>
            <TriangleAlert size={16} color={colors.primary} />
            <Text style={styles.bannerText}>
              Optional personal reference kept separate from emergency dispatch. All vitals here are self-reported, not live device telemetry.
            </Text>
          </View>

          {loading ? (
            <View style={styles.center}>
              <ActivityIndicator size="large" color={colors.primary} />
            </View>
          ) : (
            <View style={styles.card}>
              <View style={styles.section}>
                <Text style={styles.label}>Blood group (optional)</Text>
                <View style={styles.chips}>
                  {BLOOD_GROUPS.map((bg) => {
                    const selected = bloodGroup.toUpperCase() === bg;
                    return (
                      <Pressable
                        key={bg}
                        onPress={() => setBloodGroup(selected ? '' : bg)}
                        style={[styles.chip, selected && styles.chipSelected]}
                      >
                        <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{bg}</Text>
                      </Pressable>
                    );
                  })}
                </View>
                {errors.blood_group ? <Text style={styles.errorText}>{errors.blood_group}</Text> : null}
              </View>

              <Input
                label="Height (cm) · Optional"
                value={heightCm}
                onChangeText={setHeightCm}
                error={errors.height_cm}
                keyboardType="decimal-pad"
                placeholder="e.g. 170"
              />
              <Input
                label="Weight (kg) · Optional"
                value={weightKg}
                onChangeText={setWeightKg}
                error={errors.weight_kg}
                keyboardType="decimal-pad"
                placeholder="e.g. 68.5"
              />

              <View style={styles.hrBox}>
                <StatusPill label="MANUAL SELF-REPORT (NOT LIVE SENSOR)" tone="neutral" />
                <Input
                  label="Resting heart rate (bpm) · Manual entry"
                  value={restingHeartRate}
                  onChangeText={(v) => setRestingHeartRate(v.replace(/\D/g, '').slice(0, 3))}
                  error={errors.resting_heart_rate}
                  keyboardType="number-pad"
                  placeholder="e.g. 72"
                  leftIcon={<HeartPulse size={sizes.inputIcon} color={colors.placeholder} />}
                />
              </View>

              <Input
                label="Allergies · Optional"
                value={allergies}
                onChangeText={setAllergies}
                error={errors.allergies}
                placeholder="e.g. Penicillin, Peanuts"
                multiline
                maxLength={300}
              />
              <Input
                label="Existing medical conditions · Optional"
                value={chronicConditions}
                onChangeText={setChronicConditions}
                error={errors.chronic_conditions}
                placeholder="e.g. Asthma, Type 2 diabetes"
                multiline
                maxLength={300}
              />
              <Input
                label="Other important medical information · Optional"
                value={medicalNotes}
                onChangeText={setMedicalNotes}
                error={errors.medical_notes}
                placeholder="Current medications, pacemaker, pregnancy notes, etc."
                multiline
                maxLength={600}
              />

              <Button title="Save medical profile" loading={saving} disabled={!userId} onPress={() => void handleSave()} />
            </View>
          )}
        </View>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  wrap: { width: '100%', maxWidth: 560, alignSelf: 'center' },
  body: { paddingHorizontal: sizes.screenPadding, paddingTop: 8, paddingBottom: 28, gap: 14 },
  banner: {
    flexDirection: 'row',
    gap: 10,
    alignItems: 'center',
    backgroundColor: '#EEF4FF',
    borderRadius: radius.card,
    padding: 12,
  },
  bannerText: { flex: 1, fontFamily: fonts.regular, fontSize: 11.5, lineHeight: 17, color: colors.navy },
  center: { paddingVertical: 40, alignItems: 'center' },
  card: { backgroundColor: colors.surface, borderRadius: 20, padding: 18, gap: 14 },
  section: { gap: 8 },
  label: { fontFamily: fonts.semibold, fontSize: 12, color: colors.navy },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background },
  chipSelected: { borderColor: colors.primary, backgroundColor: '#EEF4FF' },
  chipText: { fontFamily: fonts.semibold, fontSize: 12, color: colors.textMuted },
  chipTextSelected: { color: colors.primary },
  hrBox: { gap: 8, padding: 10, borderRadius: 14, backgroundColor: colors.background },
  errorText: { fontFamily: fonts.regular, fontSize: 11, color: colors.emergency },
});
