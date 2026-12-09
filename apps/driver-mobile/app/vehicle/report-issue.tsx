import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CheckCircle2, Lock, TriangleAlert, Wrench } from 'lucide-react-native';
import type {
  VehicleIssueCategory,
  VehicleIssueRecord,
  VehicleIssueSeverity,
} from '@lifesaver/shared-types';
import { DriverHeader } from '@/components/DriverHeader';
import { FormInput } from '@/components/FormInput';
import { PrimaryButton } from '@/components/PrimaryButton';
import { useDriverAuth } from '@/context/DriverAuthContext';
import {
  fetchRecentVehicleIssues,
  mapDriverDutyError,
  reportVehicleIssue,
} from '@/services/driverDuty';
import { colors, fonts, fontSizes, radius, spacing } from '@/theme/tokens';

const CATEGORIES: { key: VehicleIssueCategory; label: string }[] = [
  { key: 'engine', label: 'Engine' },
  { key: 'tires', label: 'Tires' },
  { key: 'oxygen_system', label: 'Oxygen System' },
  { key: 'electrical', label: 'Electrical' },
  { key: 'medical_gear', label: 'Medical Gear' },
  { key: 'other', label: 'Other' },
];

const SEVERITIES: { key: VehicleIssueSeverity; label: string }[] = [
  { key: 'low', label: 'Low' },
  { key: 'medium', label: 'Medium' },
  { key: 'high', label: 'High' },
  { key: 'critical', label: 'Critical' },
];

export default function VehicleReportIssueScreen() {
  const { user, snapshot } = useDriverAuth();
  const eligible = Boolean(snapshot?.isEligibleToGoOnline);

  const [category, setCategory] = useState<VehicleIssueCategory>('oxygen_system');
  const [severity, setSeverity] = useState<VehicleIssueSeverity>('medium');
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [recentIssues, setRecentIssues] = useState<VehicleIssueRecord[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const loadIssues = useCallback(async () => {
    if (!user) {
      setLoadingHistory(false);
      return;
    }
    try {
      const list = await fetchRecentVehicleIssues(user.id);
      setRecentIssues(list);
    } catch {
      // Non-blocking history load
    } finally {
      setLoadingHistory(false);
    }
  }, [user]);

  useEffect(() => {
    void loadIssues();
  }, [loadIssues]);

  const onSubmit = async () => {
    if (!user) return;
    setErrorMsg(null);
    setSuccessMsg(null);

    const trimmed = description.trim();
    if (trimmed.length < 5) {
      setErrorMsg('Describe the vehicle or medical equipment issue in at least 5 characters.');
      return;
    }

    setSubmitting(true);
    try {
      const saved = await reportVehicleIssue(
        user.id,
        { category, severity, description: trimmed },
        snapshot?.ambulance?.id ?? null,
      );
      setRecentIssues((prev) => [saved, ...prev.slice(0, 4)]);
      setDescription('');
      setSuccessMsg(`Issue #${saved.id.slice(0, 8)} logged (${saved.severity.toUpperCase()}).`);
    } catch (err) {
      setErrorMsg(mapDriverDutyError(err).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <DriverHeader title="Report Vehicle Issue" subtitle="Maintenance & safety reporting" />

        {!eligible ? (
          <View style={styles.lockCard}>
            <Lock size={18} color={colors.emergency} />
            <Text style={styles.lockText}>
              Reporting ambulance issues requires an approved, active driver profile in Supabase.
            </Text>
          </View>
        ) : null}

        <View style={styles.card}>
          <View style={styles.headRow}>
            <Wrench size={18} color={colors.navy} />
            <Text style={styles.sectionTitle}>Issue Category</Text>
          </View>
          <View style={styles.chipWrap}>
            {CATEGORIES.map((c) => {
              const active = category === c.key;
              return (
                <Pressable
                  key={c.key}
                  accessibilityRole="button"
                  onPress={() => {
                    setCategory(c.key);
                    setErrorMsg(null);
                    setSuccessMsg(null);
                  }}
                  style={[styles.chip, active && styles.chipActive]}
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>{c.label}</Text>
                </Pressable>
              );
            })}
          </View>

          <Text style={styles.sectionTitle}>Severity</Text>
          <View style={styles.chipWrap}>
            {SEVERITIES.map((s) => {
              const active = severity === s.key;
              const isUrgent = s.key === 'high' || s.key === 'critical';
              return (
                <Pressable
                  key={s.key}
                  accessibilityRole="button"
                  onPress={() => {
                    setSeverity(s.key);
                    setErrorMsg(null);
                    setSuccessMsg(null);
                  }}
                  style={[
                    styles.chip,
                    active && (isUrgent ? styles.chipDanger : styles.chipActive),
                  ]}
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>{s.label}</Text>
                </Pressable>
              );
            })}
          </View>

          <FormInput
            label="Issue Description"
            value={description}
            onChangeText={(v) => {
              setDescription(v);
              setErrorMsg(null);
            }}
            placeholder="Describe the fault, warning light, oxygen leak, or safety concern..."
            multiline
            maxLength={500}
            helper={`${description.trim().length}/500 characters (minimum 5)`}
          />

          {errorMsg ? (
            <View style={styles.errorBox}>
              <TriangleAlert size={16} color={colors.emergency} />
              <Text style={styles.errorText}>{errorMsg}</Text>
            </View>
          ) : null}

          {successMsg ? (
            <View style={styles.successBox}>
              <CheckCircle2 size={16} color={colors.success} />
              <Text style={styles.successText}>{successMsg}</Text>
            </View>
          ) : null}

          <PrimaryButton
            label="Submit Issue Report"
            variant="emergency"
            loading={submitting}
            disabled={!eligible || !user}
            onPress={() => void onSubmit()}
          />
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Recent Vehicle Reports</Text>
          {loadingHistory ? (
            <ActivityIndicator color={colors.primary} />
          ) : recentIssues.length === 0 ? (
            <Text style={styles.emptyText}>No vehicle defects reported yet.</Text>
          ) : (
            recentIssues.map((iss) => (
              <View key={iss.id} style={styles.issueRow}>
                <View style={styles.issueTop}>
                  <Text style={styles.issueCat}>
                    {iss.category.replace(/_/g, ' ').toUpperCase()} · {iss.severity.toUpperCase()}
                  </Text>
                  <Text style={styles.issueStatus}>{iss.status.toUpperCase()}</Text>
                </View>
                <Text style={styles.issueDesc}>{iss.description}</Text>
                <Text style={styles.issueDate}>{new Date(iss.created_at).toLocaleString()}</Text>
              </View>
            ))
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  scroll: { padding: spacing.xl, gap: spacing.lg },
  lockCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.emergencyTint,
    borderColor: colors.emergencyBorder,
    borderWidth: 1,
    borderRadius: radius.card,
    padding: spacing.md,
  },
  lockText: { flex: 1, fontFamily: fonts.semibold, fontSize: fontSizes.label, color: colors.emergency },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.md,
  },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  sectionTitle: { fontFamily: fonts.bold, fontSize: fontSizes.body, color: colors.navy },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  chip: {
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.background,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
  },
  chipActive: { backgroundColor: colors.navy, borderColor: colors.navy },
  chipDanger: { backgroundColor: colors.emergency, borderColor: colors.emergency },
  chipText: { fontFamily: fonts.semibold, fontSize: fontSizes.label, color: colors.text },
  chipTextActive: { color: colors.surface },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.emergencyTint,
    borderColor: colors.emergencyBorder,
    borderWidth: 1,
    borderRadius: radius.input,
    padding: spacing.md,
  },
  errorText: { flex: 1, fontFamily: fonts.semibold, fontSize: fontSizes.label, color: colors.emergency },
  successBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.successTint,
    borderRadius: radius.input,
    padding: spacing.md,
  },
  successText: { flex: 1, fontFamily: fonts.semibold, fontSize: fontSizes.label, color: colors.success },
  emptyText: { fontFamily: fonts.regular, fontSize: fontSizes.body, color: colors.textMuted },
  issueRow: {
    backgroundColor: colors.background,
    borderRadius: radius.input,
    padding: spacing.md,
    gap: 4,
  },
  issueTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  issueCat: { fontFamily: fonts.bold, fontSize: fontSizes.caption, color: colors.navy },
  issueStatus: { fontFamily: fonts.bold, fontSize: fontSizes.caption, color: colors.primary },
  issueDesc: { fontFamily: fonts.regular, fontSize: fontSizes.body, color: colors.text },
  issueDate: { fontFamily: fonts.regular, fontSize: fontSizes.caption, color: colors.textMuted },
});
