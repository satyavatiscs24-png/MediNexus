import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Bell } from 'lucide-react-native';
import { LinkAction, LoadState, OpsPage } from '@/components/ops';
import { useLoad } from '@/hooks/useLoad';
import { listNotifications, markAllRead, markRead, type AppNotification } from '@/services/notifications';
import { formatRequestTime } from '@/utils/emergency';
import { colors, fonts } from '@/theme';

/**
 * Figma 21 · Notifications. Real, in-app notifications created by the database (assignment accepted, trip updates,
 * incoming patient, hospital acknowledged, application approved). There are no push notifications, SMS or email.
 */
export default function Notifications() {
  const router = useRouter();
  const { data, status, error, reload } = useLoad(listNotifications, { intervalMs: 15000 });
  const items = data ?? [];
  const unread = items.filter((n) => !n.read_at).length;

  const open = async (n: AppNotification) => {
    if (!n.read_at) await markRead(n.id).catch(() => undefined);
    if (n.request_id && ['assignment_accepted', 'trip_update', 'hospital_acknowledged', 'patient_admitted'].includes(n.kind)) {
      router.push({ pathname: '/emergency/submitted', params: { id: n.request_id } });
    }
    void reload();
  };

  return (
    <OpsPage title="Notifications" right={unread > 0 ? <LinkAction label="Mark all read" onPress={() => void markAllRead().then(reload)} /> : undefined}>
      <LoadState status={status} error={error} onRetry={reload} empty={items.length === 0} emptyIcon={<Bell size={40} color={colors.primary} />}
        emptyTitle="No notifications yet" emptyMessage="Updates about your requests, assignments and approvals appear here.">
        {items.map((n) => (
          <Pressable key={n.id} onPress={() => void open(n)} accessibilityRole="button" accessibilityLabel={`${n.title}. ${n.body}. ${n.read_at ? 'Read' : 'Unread'}`}
            style={({ pressed }) => [styles.card, !n.read_at && styles.unread, pressed && { opacity: 0.9 }]}>
            <View style={styles.top}>
              <Text style={styles.title}>{n.title}</Text>
              {!n.read_at ? <View style={styles.dot} /> : null}
            </View>
            {n.body ? <Text style={styles.body}>{n.body}</Text> : null}
            <Text style={styles.time}>{formatRequestTime(n.created_at)}</Text>
          </Pressable>
        ))}
      </LoadState>
      <Text style={styles.note}>In-app notifications only. This demo does not send push notifications, SMS or email.</Text>
    </OpsPage>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.surface, borderRadius: 16, padding: 14, gap: 4 },
  unread: { borderLeftWidth: 4, borderLeftColor: colors.primary },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { flex: 1, fontFamily: fonts.bold, fontSize: 13, color: colors.navy },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.primary },
  body: { fontFamily: fonts.regular, fontSize: 12, lineHeight: 17, color: colors.text },
  time: { fontFamily: fonts.regular, fontSize: 10, color: colors.textMuted },
  note: { fontFamily: fonts.regular, fontSize: 10, lineHeight: 15, color: colors.textMuted, textAlign: 'center' },
});
