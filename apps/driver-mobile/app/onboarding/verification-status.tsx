import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CheckCircle2, Clock, LogOut, ShieldAlert, XCircle } from 'lucide-react-native';
import { DriverHeader } from '@/components/DriverHeader';
import { FormInput } from '@/components/FormInput';
import { PrimaryButton } from '@/components/PrimaryButton';
import { StatusBadge } from '@/components/StatusBadge';
import { useDriverAuth } from '@/context/DriverAuthContext';
import { DRIVER_ROUTES } from '@/navigation/routes';
import {
  appealVerificationRecord,
  retrySubmitVerification,
} from '@/services/driverRegistration';
import { colors, fonts, fontSizes, radius, spacing } from '@/theme/tokens';

export default function DriverVerificationStatusScreen() {
  const router = useRouter();
  const { warn } = useLocalSearchParams<{ warn?: string }>();
  const { user, snapshot, statusLoading, statusError, refreshDriverStatus, signOut } = useDriverAuth();

  const [appealNote, setAppealNote] = useState('');
  const [submittingAppeal, setSubmittingAppeal] = useState(false);
  const [retryingSync, setRetryingSync] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(warn ?? null);

  const eligibility = snapshot?.eligibility ?? 'pending';
  const appRow = snapshot?.latestApplication ?? null;
  const verRow = snapshot?.latestVerification ?? null;

  const onRefresh = async () => {
    setFeedback(null);
    await refreshDriverStatus();
  };

  const onRetryVerificationSync = async () => {
    if (!user || !appRow) return;
    setRetryingSync(true);
    setFeedback(null);
    try {
      await retrySubmitVerification(user.id, appRow, {
        full_name: appRow.full_name,
        mobile: appRow.mobile,
        licence_number: appRow.licence_number,
        ambulance_registration: appRow.ambulance_registration,
        ambulance_type: appRow.ambulance_type,
        documents_uploaded: true,
      });
      await refreshDriverStatus();
      setFeedback('Verification record synced for admin review.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Unable to sync verification record.');
    } finally {
      setRetryingSync(false);
    }
  };

  const onAppeal = async () => {
    if (!verRow) return;
    setSubmittingAppeal(true);
    setFeedback(null);
    try {
      await appealVerificationRecord(verRow.id, appealNote);
      setAppealNote('');
      await refreshDriverStatus();
      setFeedback('Appeal submitted. Your verification status moved back to pending review.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Could not submit appeal.');
    } finally {
      setSubmittingAppeal(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <DriverHeader title="Verification Status" subtitle="Driver Eligibility Gate" />

        <View style={styles.card}>
          <StatusBadge state={eligibility} />

          <View style={styles.heroRow}>
            {eligibility === 'approved' ? (
              <CheckCircle2 size={32} color={colors.success} />
            ) : eligibility === 'rejected' ? (
              <XCircle size={32} color={colors.emergency} />
            ) : eligibility === 'suspended' ? (
              <ShieldAlert size={32} color={colors.emergencyDark} />
            ) : (
              <Clock size={32} color={colors.warning} />
            )}
            <Text style={styles.title}>
              {eligibility === 'approved'
                ? 'Approved for Emergency Duty'
                : eligibility === 'rejected'
                  ? 'Verification Rejected'
                  : eligibility === 'suspended'
                    ? 'Account Suspended'
                    : eligibility === 'needs_application'
                      ? 'Registration Needed'
                      : 'Awaiting Admin Review'}
            </Text>
          </View>

          <Text style={styles.body}>
            {snapshot?.reason ?? 'Checking your driver verification status...'}
          </Text>

          {appRow ? (
            <View style={styles.metaBox}>
              <Text style={styles.metaLine}>Applicant: {appRow.full_name}</Text>
              <Text style={styles.metaLine}>
                Ambulance: {appRow.ambulance_registration ?? '—'} ({appRow.ambulance_type ?? '—'})
              </Text>
              <Text style={styles.metaLine}>Application status: {appRow.status.toUpperCase()}</Text>
              <Text style={styles.metaLine}>
                Verification outcome: {verRow ? verRow.outcome.toUpperCase() : 'NOT SYNCED YET'}
              </Text>
            </View>
          ) : null}

          {statusError ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{statusError}</Text>
            </View>
          ) : null}

          {feedback ? (
            <View style={styles.infoBox}>
              <Text style={styles.infoText}>{feedback}</Text>
            </View>
          ) : null}

          {appRow && !verRow && eligibility === 'pending' ? (
            <PrimaryButton
              label="Sync Verification Documents to Review Queue"
              variant="primary"
              loading={retryingSync}
              onPress={onRetryVerificationSync}
            />
          ) : null}

          {eligibility === 'rejected' && verRow?.outcome === 'failed' ? (
            <View style={styles.appealBlock}>
              <FormInput
                label="Submit Verification Appeal"
                value={appealNote}
                onChangeText={setAppealNote}
                placeholder="Explain corrections or updated licence/fitness certificate details..."
                multiline
              />
              <PrimaryButton
                label="Submit Appeal for Re-Review"
                variant="emergency"
                loading={submittingAppeal}
                disabled={appealNote.trim().length < 5}
                onPress={onAppeal}
              />
            </View>
          ) : null}

          {eligibility === 'rejected' && (!verRow || appRow?.status === 'rejected') ? (
            <PrimaryButton
              label="Submit Revised Driver Application"
              variant="emergency"
              onPress={() => router.replace(DRIVER_ROUTES.onboardingApply)}
            />
          ) : null}

          {eligibility === 'needs_application' ? (
            <PrimaryButton
              label="Complete Driver Registration"
              variant="emergency"
              onPress={() => router.replace(DRIVER_ROUTES.onboardingApply)}
            />
          ) : null}

          {eligibility === 'approved' ? (
            <PrimaryButton
              label="Enter Driver Home Dashboard"
              variant="navy"
              onPress={() => router.replace(DRIVER_ROUTES.home)}
            />
          ) : null}

          <View style={styles.secondaryActions}>
            <PrimaryButton
              label={statusLoading ? 'Refreshing...' : 'Refresh Verification Status'}
              variant="outline"
              loading={statusLoading}
              onPress={onRefresh}
            />
          </View>
        </View>

        <Pressable
          onPress={async () => {
            await signOut();
            router.replace(DRIVER_ROUTES.login);
          }}
          style={styles.logoutRow}
        >
          <LogOut size={15} color={colors.textMuted} />
          <Text style={styles.logoutText}>Sign Out</Text>
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  scroll: { padding: spacing.xl, gap: spacing.lg },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.xl,
    gap: spacing.md,
  },
  heroRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  title: { flex: 1, fontFamily: fonts.bold, fontSize: fontSizes.title, color: colors.navy },
  body: { fontFamily: fonts.regular, fontSize: fontSizes.body, color: colors.textMuted, lineHeight: 20 },
  metaBox: {
    backgroundColor: colors.background,
    borderRadius: radius.input,
    padding: spacing.md,
    gap: 4,
  },
  metaLine: { fontFamily: fonts.semibold, fontSize: fontSizes.label, color: colors.text },
  appealBlock: { gap: spacing.sm, marginTop: spacing.xs },
  secondaryActions: { marginTop: spacing.xs },
  errorBox: {
    backgroundColor: colors.emergencyTint,
    borderWidth: 1,
    borderColor: colors.emergencyBorder,
    borderRadius: radius.input,
    padding: spacing.md,
  },
  errorText: { fontFamily: fonts.semibold, fontSize: fontSizes.label, color: colors.emergency },
  infoBox: { backgroundColor: colors.lightBlue, borderRadius: radius.input, padding: spacing.md },
  infoText: { fontFamily: fonts.semibold, fontSize: fontSizes.label, color: colors.navy },
  logoutRow: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 6, paddingVertical: spacing.sm },
  logoutText: { fontFamily: fonts.semibold, fontSize: fontSizes.body, color: colors.textMuted },
});
