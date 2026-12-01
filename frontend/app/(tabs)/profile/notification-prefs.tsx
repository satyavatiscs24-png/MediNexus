import React, { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Switch, Text, View } from 'react-native';
import { Bell } from 'lucide-react-native';
import { Button, Screen } from '@/components/ui';
import { AppBar } from '@/components/home/AppBar';
import { useToast } from '@/context/ToastContext';
import { useProfile } from '@/hooks/useProfile';
import {
  AccountExtrasError,
  fetchNotificationPrefs,
  saveNotificationPrefs,
} from '@/services/accountExtras';
import { colors, fonts, radius, sizes } from '@/theme';
import { DEFAULT_NOTIFICATION_PREFS, type NotificationPrefs } from '@/utils/accountExtras';

/**
 * Notification preferences (reached from Profile > Notification preferences).
 * Reads and persists alert flags in Supabase public.notification_preferences.
 */
export default function NotificationPreferences() {
  const toast = useToast();
  const { userId } = useProfile();
  const [prefs, setPrefs] = useState<NotificationPrefs>(DEFAULT_NOTIFICATION_PREFS);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!userId) {
      setLoading(false);
      return;
    }
    fetchNotificationPrefs(userId)
      .then((res) => setPrefs(res))
      .finally(() => setLoading(false));
  }, [userId]);

  const toggle = (key: keyof NotificationPrefs) => setPrefs((p) => ({ ...p, [key]: !p[key] }));

  const save = async () => {
    if (!userId || saving) return;
    setSaving(true);
    try {
      await saveNotificationPrefs(userId, prefs);
      toast.show('Notification preferences saved.', 'success');
    } catch (e) {
      toast.show(e instanceof AccountExtrasError ? e.message : 'Could not save preferences.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Screen padded={false} background={colors.background}>
      <View style={styles.wrap}>
        <AppBar title="Notification preferences" backFallback="/profile" />
        <View style={styles.body}>
          {loading ? (
            <View style={styles.center}>
              <ActivityIndicator size="large" color={colors.primary} />
            </View>
          ) : (
            <>
              <View style={styles.card}>
                <View style={styles.head}>
                  <Bell size={18} color={colors.primary} />
                  <Text style={styles.cardTitle}>Alert Channels & Categories</Text>
                </View>

                <ToggleRow
                  title="Ambulance & trip updates"
                  subtitle="Assignment, en-route, pickup, and hospital arrival alerts."
                  value={prefs.trip_updates}
                  onChange={() => toggle('trip_updates')}
                />
                <ToggleRow
                  title="Emergency priority alerts"
                  subtitle="Hospital acknowledgements and urgent request notices."
                  value={prefs.emergency_alerts}
                  onChange={() => toggle('emergency_alerts')}
                />
                <ToggleRow
                  title="Preparedness & safety reminders"
                  subtitle="Tips and demonstration readiness reminders."
                  value={prefs.health_reminders}
                  onChange={() => toggle('health_reminders')}
                />
                <ToggleRow
                  title="SMS fallback flag"
                  subtitle="Saved preference only; real SMS needs an external SMS provider."
                  value={prefs.sms_fallback}
                  onChange={() => toggle('sms_fallback')}
                />
              </View>

              <Button title="Save Preferences" loading={saving} disabled={!userId} onPress={() => void save()} />
              <Text style={styles.note}>Stored in Supabase for your account (`notification_preferences`). In-app notifications only in this demo.</Text>
            </>
          )}
        </View>
      </View>
    </Screen>
  );
}

function ToggleRow({
  title,
  subtitle,
  value,
  onChange,
}: {
  title: string;
  subtitle: string;
  value: boolean;
  onChange: () => void;
}) {
  return (
    <View style={styles.row}>
      <View style={styles.rowText}>
        <Text style={styles.rowTitle}>{title}</Text>
        <Text style={styles.rowSub}>{subtitle}</Text>
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        trackColor={{ false: colors.border, true: colors.primary }}
        thumbColor={colors.surface}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1 },
  body: { width: '100%', maxWidth: 560, alignSelf: 'center', paddingHorizontal: sizes.screenPadding, paddingBottom: 28, gap: 14 },
  center: { paddingVertical: 60, alignItems: 'center' },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.sosCard,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 12,
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  cardTitle: { fontFamily: fonts.bold, fontSize: 14, color: colors.navy },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  rowText: { flex: 1, gap: 3 },
  rowTitle: { fontFamily: fonts.semibold, fontSize: 13, color: colors.navy },
  rowSub: { fontFamily: fonts.regular, fontSize: 11, lineHeight: 16, color: colors.textMuted },
  note: { fontFamily: fonts.regular, fontSize: 11, lineHeight: 16, color: colors.textMuted, textAlign: 'center' },
});
