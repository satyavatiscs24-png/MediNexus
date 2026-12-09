import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Bell, CheckCircle2, Radio, ShieldCheck, TriangleAlert } from 'lucide-react-native';
import { DriverHeader } from '@/components/DriverHeader';
import { PrimaryButton } from '@/components/PrimaryButton';
import { TripTelemetryCard } from '@/components/TripTelemetryCard';
import { useDriverAuth } from '@/context/DriverAuthContext';
import { useDriverDuty } from '@/context/DriverDutyContext';
import { DRIVER_ROUTES } from '@/navigation/routes';
import { driverConfig } from '@/services/config';
import {
  fetchDriverNotificationPreferences,
  mapDriverDutyError,
  saveDriverNotificationPreferences,
} from '@/services/driverDuty';
import { colors, fonts, fontSizes, radius, spacing } from '@/theme/tokens';

/** Screen 14: Driver Settings (honest GPS mode controls, Supabase notification prefs & session controls). */
export default function DriverSettingsScreen() {
  const router = useRouter();
  const { user, snapshot, signOut } = useDriverAuth();
  const { locationMode, lastFix } = useDriverDuty();

  const [tripUpdates, setTripUpdates] = useState(true);
  const [emergencyAlerts, setEmergencyAlerts] = useState(true);
  const [loadingPrefs, setLoadingPrefs] = useState(true);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    if (!user) {
      setLoadingPrefs(false);
      return;
    }
    fetchDriverNotificationPreferences(user.id)
      .then((prefs) => {
        if (!active) return;
        setTripUpdates(prefs.trip_updates);
        setEmergencyAlerts(prefs.emergency_alerts);
      })
      .catch((err) => {
        if (!active) return;
        setErrorMsg(mapDriverDutyError(err).message);
      })
      .finally(() => {
        if (active) setLoadingPrefs(false);
      });
    return () => {
      active = false;
    };
  }, [user]);

  const onSavePrefs = async () => {
    if (!user) return;
    setErrorMsg(null);
    setSavedMsg(null);
    setSavingPrefs(true);
    try {
      await saveDriverNotificationPreferences(user.id, {
        trip_updates: tripUpdates,
        emergency_alerts: emergencyAlerts,
      });
      setSavedMsg('Notification preferences saved to Supabase.');
    } catch (err) {
      setErrorMsg(mapDriverDutyError(err).message);
    } finally {
      setSavingPrefs(false);
    }
  };

  const onLogout = async () => {
    await signOut();
    router.replace(DRIVER_ROUTES.login);
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <DriverHeader title="Settings" subtitle="GPS Telemetry, Alerts & Session" />

        <View style={styles.card}>
          <View style={styles.headRow}>
            <Radio size={18} color={colors.navy} />
            <Text style={styles.sectionTitle}>GPS &amp; Telemetry Information</Text>
          </View>
          <Text style={styles.infoText}>
            Current mode: {locationMode === 'gps' ? 'Real Device GPS (foreground only)' : locationMode === 'demo' ? 'Demo Simulation Mode (clearly labelled)' : 'Paused'}.
          </Text>
          <Text style={styles.infoText}>
            Demo simulation enabled in env: {driverConfig.allowSimulatedGps ? 'Yes (`EXPO_PUBLIC_ALLOW_SIMULATED_GPS=true`)' : 'No'}.
          </Text>
          {lastFix ? (
            <Text style={styles.infoText}>
              Last fix ({lastFix.source.toUpperCase()}): {lastFix.latitude.toFixed(5)}, {lastFix.longitude.toFixed(5)}
            </Text>
          ) : null}
          {snapshot?.isEligibleToGoOnline ? (
            <TripTelemetryCard />
          ) : (
            <Text style={styles.noteText}>
              Telemetry sharing unlocks after your driver account passes verification.
            </Text>
          )}
        </View>

        <View style={styles.card}>
          <View style={styles.headRow}>
            <Bell size={18} color={colors.navy} />
            <Text style={styles.sectionTitle}>Alert Preferences</Text>
          </View>
          <Text style={styles.noteText}>
            Stored in `public.notification_preferences` via Supabase RLS. Foreground in-app alerts work in Expo Go; OS background push notifications are not yet enabled in this build.
          </Text>

          {loadingPrefs ? (
            <ActivityIndicator color={colors.primary} />
          ) : (
            <>
              <View style={styles.switchRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.switchTitle}>Incoming Emergency Alerts</Text>
                  <Text style={styles.switchSub}>Show emergency offers and dispatch alerts</Text>
                </View>
                <Switch
                  accessibilityLabel="Incoming Emergency Alerts"
                  value={emergencyAlerts}
                  onValueChange={(v) => {
                    setEmergencyAlerts(v);
                    setSavedMsg(null);
                  }}
                  trackColor={{ false: '#CBD5E1', true: colors.success }}
                  thumbColor={colors.surface}
                />
              </View>

              <View style={styles.switchRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.switchTitle}>Trip &amp; Hospital Updates</Text>
                  <Text style={styles.switchSub}>Receive hospital acknowledgement and cancellation alerts</Text>
                </View>
                <Switch
                  accessibilityLabel="Trip and Hospital Updates"
                  value={tripUpdates}
                  onValueChange={(v) => {
                    setTripUpdates(v);
                    setSavedMsg(null);
                  }}
                  trackColor={{ false: '#CBD5E1', true: colors.success }}
                  thumbColor={colors.surface}
                />
              </View>

              {errorMsg ? (
                <View style={styles.errorBox}>
                  <TriangleAlert size={16} color={colors.emergency} />
                  <Text style={styles.errorText}>{errorMsg}</Text>
                </View>
              ) : null}

              {savedMsg ? (
                <View style={styles.successBox}>
                  <CheckCircle2 size={16} color={colors.success} />
                  <Text style={styles.successText}>{savedMsg}</Text>
                </View>
              ) : null}

              <PrimaryButton
                label="Save Alert Preferences"
                variant="primary"
                loading={savingPrefs}
                disabled={!user}
                onPress={() => void onSavePrefs()}
              />
            </>
          )}
        </View>

        <View style={styles.card}>
          <View style={styles.headRow}>
            <ShieldCheck size={18} color={colors.navy} />
            <Text style={styles.sectionTitle}>Session Information</Text>
          </View>
          <Text style={styles.infoText}>Account: {user?.email ?? user?.phone ?? 'Not signed in'}</Text>
          <Text style={styles.infoText}>Verification Gate: {(snapshot?.eligibility ?? 'unknown').toUpperCase()}</Text>
          <Text style={styles.infoText}>FastAPI Endpoint: {driverConfig.apiUrl}</Text>
          <PrimaryButton label="Sign Out" variant="emergency" onPress={() => void onLogout()} />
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
    padding: spacing.lg,
    gap: spacing.md,
  },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  sectionTitle: { fontFamily: fonts.bold, fontSize: fontSizes.cardTitle, color: colors.navy },
  infoText: { fontFamily: fonts.semibold, fontSize: fontSizes.label, color: colors.text },
  noteText: { fontFamily: fonts.regular, fontSize: fontSizes.caption, color: colors.textMuted, lineHeight: 18 },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.xs,
    borderBottomWidth: 1,
    borderBottomColor: colors.background,
  },
  switchTitle: { fontFamily: fonts.semibold, fontSize: fontSizes.body, color: colors.navy },
  switchSub: { fontFamily: fonts.regular, fontSize: fontSizes.caption, color: colors.textMuted, marginTop: 2 },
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
});
