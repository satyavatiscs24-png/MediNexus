import React from 'react';
import { StyleSheet, Text } from 'react-native';
import { useRouter } from 'expo-router';
import { History } from 'lucide-react-native';
import { LoadState, OpsPage, RequestSummary, SectionTitle } from '@/components/ops';
import { useLoad } from '@/hooks/useLoad';
import { listMyTrips, type DriverTrip } from '@/services/driver';
import { formatRequestTime } from '@/utils/emergency';
import { isOpenTrip } from '@/utils/trip';
import { colors, fonts } from '@/theme';

/** Trip history: active, completed, and cancelled or rejected assignments, each with its timestamps. */
export default function DriverHistory() {
  const router = useRouter();
  const { data, status, error, reload } = useLoad(listMyTrips);
  const trips = data ?? [];
  const groups: { title: string; items: DriverTrip[]; when: (t: DriverTrip) => string | null }[] = [
    { title: 'Active', items: trips.filter((t) => isOpenTrip(t.status)), when: (t) => t.accepted_at ?? t.assigned_at },
    { title: 'Completed', items: trips.filter((t) => t.status === 'completed'), when: (t) => t.completed_at },
    { title: 'Cancelled or rejected', items: trips.filter((t) => t.status === 'cancelled' || t.status === 'rejected'), when: (t) => t.cancelled_at ?? t.rejected_at },
  ];
  return (
    <OpsPage title="Trip history" back="/driver">
      <LoadState status={status} error={error} onRetry={reload} empty={trips.length === 0} emptyIcon={<History size={40} color={colors.primary} />}
        emptyTitle="No trips yet" emptyMessage="Trips you accept, complete, reject or that get cancelled appear here.">
        {groups.filter((g) => g.items.length).map((g) => (
          <React.Fragment key={g.title}>
            <SectionTitle>{`${g.title} (${g.items.length})`}</SectionTitle>
            {g.items.map((t) => (
              <RequestSummary key={t.trip_id} reference={t.reference} type={t.emergency_type} priority={t.priority} address={t.pickup_address} at={t.requested_at} status={t.status}
                onPress={() => router.push({ pathname: '/driver/trip/[id]', params: { id: t.trip_id } })}>
                <Text style={styles.muted}>{g.when(t) ? `Ended / updated ${formatRequestTime(g.when(t) as string)}` : 'In progress'}{t.hospital_name ? ` · ${t.hospital_name}` : ''}</Text>
              </RequestSummary>
            ))}
          </React.Fragment>
        ))}
      </LoadState>
    </OpsPage>
  );
}

const styles = StyleSheet.create({ muted: { fontFamily: fonts.regular, fontSize: 11, color: colors.textMuted } });
