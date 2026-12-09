import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { DriverHeader } from '@/components/DriverHeader';
import { PrimaryButton } from '@/components/PrimaryButton';
import { StatusBadge } from '@/components/StatusBadge';
import { useDriverAuth } from '@/context/DriverAuthContext';
import { DRIVER_ROUTES } from '@/navigation/routes';
import { colors, fonts, fontSizes, radius, spacing } from '@/theme/tokens';

/** Screen 12: Driver Profile, Live Verification Status, Vehicle Info & Secure Logout. */
export default function DriverProfileScreen() {
  const router = useRouter();
  const { user, snapshot, signOut } = useDriverAuth();
  const driver = snapshot?.driver ?? null;

  const onLogout = async () => {
    await signOut();
    router.replace(DRIVER_ROUTES.login);
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <DriverHeader title="Driver Profile" subtitle={user?.email ?? 'Authenticated Driver Session'} showBell />

        <View style={styles.card}>
          <Text style={styles.name}>{driver?.full_name ?? snapshot?.latestApplication?.full_name ?? 'Driver Applicant'}</Text>
          <StatusBadge state={snapshot?.eligibility ?? 'pending'} />

          <View style={styles.details}>
            <Text style={styles.detailLine}>
              Ambulance: {driver?.ambulance_registration ?? snapshot?.latestApplication?.ambulance_registration ?? '—'} (
              {driver?.ambulance_type ?? snapshot?.latestApplication?.ambulance_type ?? '—'})
            </Text>
            <Text style={styles.detailLine}>
              Licence: {driver?.licence_number ?? snapshot?.latestApplication?.licence_number ?? '—'}
            </Text>
            <Text style={styles.detailLine}>Mobile: {driver?.mobile ?? snapshot?.latestApplication?.mobile ?? '—'}</Text>
          </View>
        </View>

        <View style={styles.actions}>
          <PrimaryButton
            label="Documents & Verification Status"
            variant="primary"
            onPress={() => router.push(DRIVER_ROUTES.verificationStatus)}
          />
          <PrimaryButton
            label="Pre-Shift Equipment Checklist"
            variant="outline"
            onPress={() => router.push(DRIVER_ROUTES.vehicleChecklist)}
          />
          <PrimaryButton
            label="Report Vehicle Issue"
            variant="outline"
            onPress={() => router.push(DRIVER_ROUTES.vehicleReportIssue)}
          />
          <PrimaryButton
            label="Settings"
            variant="outline"
            onPress={() => router.push(DRIVER_ROUTES.settings)}
          />
          <PrimaryButton
            label="Help & Support (108 / 112)"
            variant="outline"
            onPress={() => router.push(DRIVER_ROUTES.support)}
          />
          <PrimaryButton label="Logout" variant="emergency" onPress={onLogout} />
        </View>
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
  name: { fontFamily: fonts.bold, fontSize: fontSizes.title, color: colors.navy },
  details: { backgroundColor: colors.background, borderRadius: radius.input, padding: spacing.md, gap: 4 },
  detailLine: { fontFamily: fonts.semibold, fontSize: fontSizes.label, color: colors.text },
  actions: { gap: spacing.sm },
});
