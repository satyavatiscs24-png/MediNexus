import React from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CheckCircle2, Clock, XCircle } from 'lucide-react-native';
import { DriverHeader } from '@/components/DriverHeader';
import { useDriverDuty } from '@/context/DriverDutyContext';
import { colors, fonts, fontSizes, radius, spacing } from '@/theme/tokens';

/** Screen 11: Real Trip History & Duty Statistics from `driver_trips()` (earnings strictly "—"). */
export default function DriverHistoryScreen() {
  const { trips, usage, syncing, refreshDuty } = useDriverDuty();

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={<RefreshControl refreshing={syncing} onRefresh={() => void refreshDuty()} />}
      >
        <DriverHeader title="Trip History" subtitle="Live Emergency Activity" showBack={false} showBell />

        <View style={styles.statsCard}>
          <View style={styles.statRow}>
            <View style={styles.statItem}>
              <Text style={styles.statLabel}>Completed</Text>
              <Text style={styles.statVal}>{usage.completed_trips}</Text>
            </View>
            <View style={styles.statItem}>
              <Text style={styles.statLabel}>Est. Distance</Text>
              <Text style={styles.statVal}>{usage.estimated_distance_km} km</Text>
            </View>
            <View style={styles.statItem}>
              <Text style={styles.statLabel}>Duty Time</Text>
              <Text style={styles.statVal}>{usage.duty_minutes} min</Text>
            </View>
            <View style={styles.statItem}>
              <Text style={styles.statLabel}>Earnings</Text>
              <Text style={styles.statVal}>{usage.earnings_display}</Text>
            </View>
          </View>
          <Text style={styles.note}>
            Acceptance rate: {usage.acceptance_rate_pct}% · Earnings display &quot;—&quot; (no payment module in database).
          </Text>
        </View>

        {trips.length === 0 ? (
          <View style={styles.emptyCard}>
            <Clock size={28} color={colors.textMuted} />
            <Text style={styles.emptyTitle}>No Trip Records Yet</Text>
            <Text style={styles.emptyBody}>
              Accepted, completed, and cancelled emergency dispatches will appear here.
            </Text>
          </View>
        ) : (
          <View style={styles.list}>
            {trips.map((t) => {
              const isCompleted = t.trip_status === 'completed';
              const isCancelled = t.trip_status === 'cancelled' || t.trip_status === 'rejected';
              return (
                <View key={t.trip_id} style={styles.tripCard}>
                  <View style={styles.tripHead}>
                    <View style={styles.tripStatusWrap}>
                      {isCompleted ? (
                        <CheckCircle2 size={16} color={colors.success} />
                      ) : isCancelled ? (
                        <XCircle size={16} color={colors.emergency} />
                      ) : (
                        <Clock size={16} color={colors.primary} />
                      )}
                      <Text style={styles.tripRef}>{t.reference}</Text>
                    </View>
                    <Text style={styles.tripStage}>{t.trip_status.replace(/_/g, ' ').toUpperCase()}</Text>
                  </View>
                  <Text style={styles.tripHospital}>{t.hospital_name ?? t.pickup_address}</Text>
                  <Text style={styles.tripDate}>
                    {new Date(t.completed_at ?? t.cancelled_at ?? t.assigned_at).toLocaleString()}
                  </Text>
                </View>
              );
            })}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  scroll: { padding: spacing.xl, gap: spacing.lg },
  statsCard: {
    backgroundColor: colors.navy,
    borderRadius: radius.card,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  statRow: { flexDirection: 'row', gap: spacing.xs },
  statItem: {
    flex: 1,
    backgroundColor: 'rgba(255,255,255,0.1)',
    borderRadius: radius.input,
    padding: spacing.sm,
    alignItems: 'center',
  },
  statLabel: { fontFamily: fonts.regular, fontSize: 10, color: '#BFD8FF' },
  statVal: { fontFamily: fonts.bold, fontSize: fontSizes.body, color: colors.surface, marginTop: 3 },
  note: { fontFamily: fonts.regular, fontSize: fontSizes.caption, color: '#BFD8FF' },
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
  tripCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: 4,
  },
  tripHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  tripStatusWrap: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  tripRef: { fontFamily: fonts.bold, fontSize: fontSizes.body, color: colors.navy },
  tripStage: { fontFamily: fonts.bold, fontSize: fontSizes.caption, color: colors.primary },
  tripHospital: { fontFamily: fonts.semibold, fontSize: fontSizes.body, color: colors.text },
  tripDate: { fontFamily: fonts.regular, fontSize: fontSizes.caption, color: colors.textMuted },
});
