import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CheckCircle2, ClipboardCheck, Lock, TriangleAlert } from 'lucide-react-native';
import type { EquipmentChecklistPayload, EquipmentChecklistRecord } from '@lifesaver/shared-types';
import { DriverHeader } from '@/components/DriverHeader';
import { FormInput } from '@/components/FormInput';
import { PrimaryButton } from '@/components/PrimaryButton';
import { useDriverAuth } from '@/context/DriverAuthContext';
import {
  fetchRecentEquipmentChecks,
  mapDriverDutyError,
  submitEquipmentCheck,
} from '@/services/driverDuty';
import { colors, fonts, fontSizes, radius, spacing } from '@/theme/tokens';

const CHECKLIST_ITEMS: {
  key: keyof Omit<EquipmentChecklistPayload, 'notes'>;
  label: string;
  detail: string;
}[] = [
  { key: 'oxygen_ready', label: 'Oxygen Supply & Regulator', detail: 'Main cylinder pressure & flowmeter checked' },
  { key: 'defibrillator_ready', label: 'AED / Defibrillator', detail: 'Battery charged & pads sealed/in date' },
  { key: 'stretcher_ready', label: 'Stretcher & Restraints', detail: 'Locking mechanism & safety straps secure' },
  { key: 'first_aid_ready', label: 'First Aid & Trauma Kit', detail: 'Bandages, splints, airway & bleeding supplies stocked' },
  { key: 'suction_ready', label: 'Suction Unit', detail: 'Portable vacuum & sterile tubing operational' },
  { key: 'monitor_ready', label: 'Cardiac & Vitals Monitor', detail: 'ECG, SpO2 & BP cuffs powered and calibrated' },
];

export default function VehicleEquipmentChecklistScreen() {
  const { user, snapshot } = useDriverAuth();
  const eligible = Boolean(snapshot?.isEligibleToGoOnline);

  const [state, setState] = useState<Omit<EquipmentChecklistPayload, 'notes'>>({
    oxygen_ready: true,
    defibrillator_ready: true,
    stretcher_ready: true,
    first_aid_ready: true,
    suction_ready: true,
    monitor_ready: true,
  });
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [recentChecks, setRecentChecks] = useState<EquipmentChecklistRecord[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const loadHistory = useCallback(async () => {
    if (!user) {
      setLoadingHistory(false);
      return;
    }
    try {
      const list = await fetchRecentEquipmentChecks(user.id);
      setRecentChecks(list);
    } catch {
      // History read is non-blocking; form submission surfaces explicit errors
    } finally {
      setLoadingHistory(false);
    }
  }, [user]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  const readyCount = CHECKLIST_ITEMS.filter((i) => state[i.key]).length;

  const onSubmit = async () => {
    if (!user) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    setSubmitting(true);
    try {
      const saved = await submitEquipmentCheck(
        user.id,
        { ...state, notes: notes.trim() || null },
        snapshot?.ambulance?.id ?? null,
      );
      setRecentChecks((prev) => [saved, ...prev.slice(0, 4)]);
      setNotes('');
      setSuccessMsg(
        `Checklist saved (${readyCount}/${CHECKLIST_ITEMS.length} ready) at ${new Date(saved.checked_at).toLocaleTimeString()}.`,
      );
    } catch (err) {
      setErrorMsg(mapDriverDutyError(err).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <DriverHeader title="Equipment Checklist" subtitle="Pre-shift ambulance readiness" />

        {!eligible ? (
          <View style={styles.lockCard}>
            <Lock size={18} color={colors.emergency} />
            <Text style={styles.lockText}>
              Checklist submission requires an approved, active driver profile in Supabase.
            </Text>
          </View>
        ) : null}

        <View style={styles.summaryCard}>
          <View style={styles.summaryHead}>
            <ClipboardCheck size={20} color={colors.primary} />
            <Text style={styles.summaryTitle}>Inspection Readiness</Text>
          </View>
          <Text style={styles.summaryValue}>
            {readyCount} of {CHECKLIST_ITEMS.length} items ready
          </Text>
        </View>

        <View style={styles.card}>
          {CHECKLIST_ITEMS.map((item) => {
            const val = state[item.key];
            return (
              <View key={item.key} style={styles.itemRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.itemLabel}>{item.label}</Text>
                  <Text style={styles.itemDetail}>{item.detail}</Text>
                </View>
                <Switch
                  accessibilityLabel={item.label}
                  value={val}
                  onValueChange={(next) => {
                    setState((prev) => ({ ...prev, [item.key]: next }));
                    setSuccessMsg(null);
                    setErrorMsg(null);
                  }}
                  trackColor={{ false: '#CBD5E1', true: colors.success }}
                  thumbColor={colors.surface}
                />
              </View>
            );
          })}

          <FormInput
            label="Inspection Notes (Optional)"
            value={notes}
            onChangeText={setNotes}
            placeholder="Cylinder pressure, missing consumables, or handover remarks..."
            multiline
            maxLength={300}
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
            label="Submit Pre-Shift Checklist"
            variant="navy"
            loading={submitting}
            disabled={!eligible || !user}
            onPress={() => void onSubmit()}
          />
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Recent Inspections</Text>
          {loadingHistory ? (
            <ActivityIndicator color={colors.primary} />
          ) : recentChecks.length === 0 ? (
            <Text style={styles.emptyText}>No saved equipment inspections yet.</Text>
          ) : (
            recentChecks.map((rec) => {
              const count = CHECKLIST_ITEMS.filter((i) => rec[i.key]).length;
              return (
                <View key={rec.id} style={styles.historyRow}>
                  <View style={styles.historyTop}>
                    <Text style={styles.historyCount}>
                      {count}/{CHECKLIST_ITEMS.length} Ready
                    </Text>
                    <Text style={styles.historyDate}>{new Date(rec.checked_at).toLocaleString()}</Text>
                  </View>
                  {rec.notes ? <Text style={styles.historyNotes}>{rec.notes}</Text> : null}
                </View>
              );
            })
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
  summaryCard: {
    backgroundColor: colors.navy,
    borderRadius: radius.card,
    padding: spacing.lg,
    gap: 6,
  },
  summaryHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  summaryTitle: { fontFamily: fonts.semibold, fontSize: fontSizes.label, color: '#BFD8FF' },
  summaryValue: { fontFamily: fonts.bold, fontSize: fontSizes.title, color: colors.surface },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.md,
  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.xs,
    borderBottomWidth: 1,
    borderBottomColor: colors.background,
  },
  itemLabel: { fontFamily: fonts.semibold, fontSize: fontSizes.body, color: colors.navy },
  itemDetail: { fontFamily: fonts.regular, fontSize: fontSizes.caption, color: colors.textMuted, marginTop: 2 },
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
  sectionTitle: { fontFamily: fonts.bold, fontSize: fontSizes.cardTitle, color: colors.navy },
  emptyText: { fontFamily: fonts.regular, fontSize: fontSizes.body, color: colors.textMuted },
  historyRow: {
    backgroundColor: colors.background,
    borderRadius: radius.input,
    padding: spacing.md,
    gap: 4,
  },
  historyTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  historyCount: { fontFamily: fonts.bold, fontSize: fontSizes.label, color: colors.navy },
  historyDate: { fontFamily: fonts.regular, fontSize: fontSizes.caption, color: colors.textMuted },
  historyNotes: { fontFamily: fonts.regular, fontSize: fontSizes.label, color: colors.text },
});
