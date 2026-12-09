import React from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Bell, CheckCheck } from 'lucide-react-native';
import { DriverHeader } from '@/components/DriverHeader';
import { useDriverDuty } from '@/context/DriverDutyContext';
import { colors, fonts, fontSizes, radius, spacing } from '@/theme/tokens';

/** Screen 13: Real-time Notifications from `public.notifications` RLS & WebSocket/Realtime sync. */
export default function DriverNotificationsScreen() {
  const { notifications, unreadNotificationsCount, syncing, refreshDuty, markAllNotificationsRead } =
    useDriverDuty();

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={<RefreshControl refreshing={syncing} onRefresh={() => void refreshDuty()} />}
      >
        <DriverHeader title="Notifications" subtitle="Dispatch Alerts & Status Updates" />

        {unreadNotificationsCount > 0 ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => void markAllNotificationsRead()}
            style={styles.markAllBtn}
          >
            <CheckCheck size={16} color={colors.primary} />
            <Text style={styles.markAllText}>Mark all read ({unreadNotificationsCount})</Text>
          </Pressable>
        ) : null}

        {notifications.length === 0 ? (
          <View style={styles.emptyCard}>
            <Bell size={28} color={colors.textMuted} />
            <Text style={styles.emptyTitle}>No Notifications Yet</Text>
            <Text style={styles.emptyBody}>
              Emergency alerts, assignment updates, and application review notices appear here in real time.
            </Text>
          </View>
        ) : (
          <View style={styles.list}>
            {notifications.map((n) => (
              <View key={n.id} style={[styles.card, !n.read_at && styles.unreadCard]}>
                <View style={styles.topRow}>
                  <Text style={styles.title}>{n.title}</Text>
                  {!n.read_at ? <View style={styles.dot} /> : null}
                </View>
                <Text style={styles.body}>{n.body}</Text>
                <Text style={styles.time}>{new Date(n.created_at).toLocaleString()}</Text>
              </View>
            ))}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  scroll: { padding: spacing.xl, gap: spacing.md },
  markAllBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-end',
    gap: 6,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    backgroundColor: colors.lightBlue,
    borderRadius: radius.pill,
  },
  markAllText: { fontFamily: fonts.semibold, fontSize: fontSizes.label, color: colors.primary },
  emptyCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.xxl,
    alignItems: 'center',
    gap: spacing.sm,
  },
  emptyTitle: { fontFamily: fonts.bold, fontSize: fontSizes.cardTitle, color: colors.navy },
  emptyBody: { fontFamily: fonts.regular, fontSize: fontSizes.body, color: colors.textMuted, textAlign: 'center' },
  list: { gap: spacing.sm },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: 4,
  },
  unreadCard: { borderColor: colors.primary, backgroundColor: '#F6FAFF' },
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  title: { fontFamily: fonts.bold, fontSize: fontSizes.body, color: colors.navy, flex: 1 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.emergency },
  body: { fontFamily: fonts.regular, fontSize: fontSizes.body, color: colors.text },
  time: { fontFamily: fonts.regular, fontSize: fontSizes.caption, color: colors.textMuted, marginTop: 2 },
});
