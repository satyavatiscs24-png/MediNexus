import React, { useState } from 'react';
import { StyleSheet, Text, View, View as RNView } from 'react-native';
import { useRouter } from 'expo-router';
import { Radio } from 'lucide-react-native';
import { Button, Segmented } from '@/components/ui';
import { ErrorBanner, LinkAction, LoadState, OpsPage, Panel, RequestSummary, Stat } from '@/components/ops';
import { useLoad } from '@/hooks/useLoad';
import { listAllRequests, listAllTrips, listRoster } from '@/services/dispatch';
import { statusInfo } from '@/utils/emergency';
import { isOpenTrip, locationLabel, tripLabel } from '@/utils/trip';
import { colors, fonts } from '@/theme';

type Tab = 'waiting' | 'progress' | 'closed';

/** Dispatcher console: requests waiting for a driver, requests in progress, and the driver roster. Uses the same records as every other role. */
export default function DispatchHome() {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>('waiting');
  const { data, status, error, reload } = useLoad(async () => {
    const [requests, trips, roster] = await Promise.all([listAllRequests(), listAllTrips(), listRoster()]);
    return { requests, trips, roster };
  }, { intervalMs: 8000 });
  const requests = data?.requests ?? [];
  const trips = data?.trips ?? [];
  const roster = data?.roster ?? [];
  const liveTrip = (reqId: string) => trips.find((t) => t.request_id === reqId && t.status !== 'rejected' && t.status !== 'cancelled');
  const driverName = (id: string) => roster.find((d) => d.user_id === id);

  const waiting = requests.filter((r) => r.status === 'submitted');
  const progress = requests.filter((r) => ['assigned', 'en_route', 'arrived'].includes(r.status));
  const closed = requests.filter((r) => r.status === 'completed' || r.status === 'cancelled');
  const list = tab === 'waiting' ? waiting : tab === 'progress' ? progress : closed;
  const online = roster.filter((d) => d.is_online);
  const busyIds = new Set(trips.filter((t) => isOpenTrip(t.status)).map((t) => t.driver_id));

  return (
    <OpsPage title="Dispatcher console" right={<LinkAction label="Citizen app" onPress={() => router.replace('/home')} />}>
      <LoadState status={status} error={error} onRetry={reload} empty={false}>
        {error ? <ErrorBanner message="Could not refresh. Showing the last data." onRetry={reload} /> : null}
        <View style={styles.stats}>
          <Stat value={waiting.length} label="Waiting for driver" />
          <Stat value={progress.length} label="In progress" />
          <Stat value={`${online.filter((d) => !busyIds.has(d.user_id)).length}/${roster.length}`} label="Drivers free / total" />
        </View>
        <Segmented accessibilityLabel="Request filter" value={tab} onChange={setTab}
          options={[{ id: 'waiting', label: `Waiting (${waiting.length})` }, { id: 'progress', label: `Active (${progress.length})` }, { id: 'closed', label: 'Closed' }]} />
        {list.length === 0 ? (
          <Panel>
            <View style={styles.empty}><Radio size={22} color={colors.primary} /><Text style={styles.muted}>{tab === 'waiting' ? 'No requests are waiting. New citizen requests appear here automatically.' : tab === 'progress' ? 'Nothing is in progress.' : 'No closed requests yet.'}</Text></View>
          </Panel>
        ) : list.map((r) => {
          const t = liveTrip(r.id);
          const d = t ? driverName(t.driver_id) : undefined;
          return (
            <RequestSummary key={r.id} reference={r.reference} type={r.emergency_type} priority={r.priority} address={r.pickup_address} at={r.created_at} status={t?.status}>
              <Text style={styles.muted}>{r.patient_name}{r.patient_age !== null ? `, ${r.patient_age}` : ''} · request {statusInfo(r.status).label.toLowerCase()}</Text>
              {t && d ? (
                <RNView style={{ gap: 2 }}>
                  <Text style={styles.line}>{d.full_name} · {d.ambulance_registration} ({d.ambulance_type})</Text>
                  <Text style={styles.muted}>{tripLabel(t.status)}{t.eta_minutes ? ` · ETA ${t.eta_minutes} min (driver estimate)` : ''}</Text>
                  {isOpenTrip(t.status) && t.status !== 'assigned' ? <Text style={styles.muted}>{locationLabel(d.location_source, d.location_updated_at).text}</Text> : null}
                </RNView>
              ) : null}
              {r.status === 'submitted' && !t ? <Button title="Assign a driver" onPress={() => router.push({ pathname: '/dispatch/assign/[id]', params: { id: r.id } })} /> : null}
              {t?.status === 'assigned' ? <Text style={styles.muted}>Offered to the driver. Waiting for them to accept or reject.</Text> : null}
            </RequestSummary>
          );
        })}
        <Text style={styles.note}>College demonstration. Assignments are demo records; no real ambulance is dispatched.</Text>
      </LoadState>
    </OpsPage>
  );
}

const styles = StyleSheet.create({
  stats: { flexDirection: 'row', gap: 10 },
  empty: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  muted: { flex: 1, fontFamily: fonts.regular, fontSize: 11, lineHeight: 16, color: colors.textMuted },
  line: { fontFamily: fonts.semibold, fontSize: 12, color: colors.text },
  note: { fontFamily: fonts.regular, fontSize: 10, lineHeight: 15, color: colors.textMuted, textAlign: 'center' },
});
