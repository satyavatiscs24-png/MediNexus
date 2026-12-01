import React, { useState } from 'react';
import { Alert, StyleSheet, Switch, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Ambulance, History, Inbox } from 'lucide-react-native';
import { Button, StatusPill } from '@/components/ui';
import {
  ActionRow, ErrorBanner, LinkAction, LoadState, LocationCard, OpsPage, Panel, RequestSummary, SectionTitle, Stat,
} from '@/components/ops';
import { useToast } from '@/context/ToastContext';
import { useLoad } from '@/hooks/useLoad';
import { useLocationSharing } from '@/hooks/useLocationSharing';
import { useProfile } from '@/hooks/useProfile';
import {
  claimRequest, fetchMyDriver, listMyTrips, listOpenRequests, respondToAssignment, setOnline,
  type DriverRow, type DriverTrip, type OpenRequest,
} from '@/services/driver';
import { mapOpsError } from '@/services/opsErrors';
import { isOpenTrip, tripLabel } from '@/utils/trip';
import { colors, fonts } from '@/theme';

interface Snapshot { driver: DriverRow | null; trips: DriverTrip[]; open: OpenRequest[] }

async function loadAll(userId: string): Promise<Snapshot> {
  const driver = await fetchMyDriver(userId);
  if (!driver) return { driver: null, trips: [], open: [] };
  const [trips, open] = await Promise.all([listMyTrips(), driver.is_online ? listOpenRequests() : Promise.resolve([] as OpenRequest[])]);
  return { driver, trips, open };
}

const sameDay = (iso: string | null) => {
  if (!iso) return false;
  const d = new Date(iso); const n = new Date();
  return d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
};

/** Driver dashboard: availability, offered assignments, open requests, current trip and today's totals. */
export default function DriverHome() {
  const router = useRouter();
  const toast = useToast();
  const { userId, email } = useProfile();
  const { data, status, error, reload } = useLoad(() => loadAll(userId as string), { intervalMs: 8000, enabled: Boolean(userId) });
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState('');
  const driver = data?.driver ?? null;
  const trips = data?.trips ?? [];
  const open = data?.open ?? [];
  const current = trips.find((t) => isOpenTrip(t.status) && t.status !== 'assigned');
  const offered = trips.filter((t) => t.status === 'assigned');
  const completedToday = trips.filter((t) => t.status === 'completed' && sameDay(t.completed_at)).length;
  const sharing = useLocationSharing(Boolean(current));

  const act = async (key: string, fn: () => Promise<unknown>, okMsg?: string) => {
    setFailure('');
    setBusy(key);
    try {
      await fn();
      if (okMsg) toast.show(okMsg, 'success');
    } catch (e) {
      setFailure(mapOpsError(e).message);
    } finally {
      setBusy(null);
      await reload();
    }
  };

  const toggle = (v: boolean) => act('online', () => setOnline(v), v ? 'You are online and can receive requests.' : 'You are offline.');
  const accept = (t: DriverTrip) => act(t.trip_id, async () => {
    await respondToAssignment(t.trip_id, true);
    router.push({ pathname: '/driver/trip/[id]', params: { id: t.trip_id } });
  }, 'Assignment accepted. The citizen and dispatcher have been notified.');
  const reject = (t: DriverTrip) =>
    Alert.alert('Reject this assignment?', 'The dispatcher will be told so they can assign another driver.', [
      { text: 'Keep', style: 'cancel' },
      { text: 'Reject', style: 'destructive', onPress: () => void act(t.trip_id, () => respondToAssignment(t.trip_id, false), 'Assignment rejected.') },
    ]);
  const take = async (r: OpenRequest) => {
    setFailure('');
    setBusy(r.id);
    try {
      const trip = await claimRequest(r.id);
      toast.show('Request accepted. The citizen and dispatcher have been notified.', 'success');
      router.push({ pathname: '/driver/trip/[id]', params: { id: trip.id } });
    } catch (e) {
      setFailure(mapOpsError(e).message);
    } finally {
      setBusy(null);
      await reload();
    }
  };

  return (
    <OpsPage title="Driver dashboard" right={<LinkAction label="Citizen app" onPress={() => router.replace('/home')} />}>
      <LoadState status={status} error={error} onRetry={reload} loadingText="Loading your dashboard…"
        empty={!driver} emptyIcon={<Ambulance size={40} color={colors.primary} />} emptyTitle="No approved driver record"
        emptyMessage="Your driver role exists but the driver record is missing. Ask an administrator, or apply from Profile > Driver & hospital access.">
        {driver ? (
          <>
            {failure ? <ErrorBanner message={failure} /> : error ? <ErrorBanner message="Could not refresh. Showing the last data." onRetry={reload} /> : null}

            <Panel>
              <View style={styles.spread}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.name}>{driver.full_name}</Text>
                  <Text style={styles.muted}>{email || driver.mobile}</Text>
                </View>
                <StatusPill label="APPROVED" tone="success" />
              </View>
              <View style={styles.spread}>
                <Text style={styles.muted}>Ambulance {driver.ambulance_registration}</Text>
                <StatusPill label={`${driver.ambulance_type} ambulance`} tone="info" />
              </View>
              <View style={[styles.spread, styles.toggleRow]}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.name}>{driver.is_online ? 'Online · available' : 'Offline'}</Text>
                  <Text style={styles.muted}>{current ? 'On a trip. Finish it before going offline.' : driver.is_online ? 'You can see and accept requests.' : 'Go online to see requests.'}</Text>
                </View>
                <Switch value={driver.is_online} onValueChange={toggle} disabled={busy === 'online' || Boolean(current)}
                  trackColor={{ true: colors.success, false: colors.border }} accessibilityLabel="Online availability" />
              </View>
            </Panel>

            <View style={styles.stats}>
              <Stat value={offered.length + (current ? 1 : 0)} label="Pending / active" />
              <Stat value={completedToday} label="Completed today" />
              <Stat value={trips.filter((t) => t.status === 'completed').length} label="All completed" />
            </View>

            {current ? (
              <>
                <SectionTitle>Current trip</SectionTitle>
                <RequestSummary reference={current.reference} type={current.emergency_type} priority={current.priority} address={current.pickup_address}
                  at={current.requested_at} status={current.status}>
                  <Text style={styles.muted}>{tripLabel(current.status)}</Text>
                  <Button title="Open trip" onPress={() => router.push({ pathname: '/driver/trip/[id]', params: { id: current.trip_id } })} />
                </RequestSummary>
              </>
            ) : null}

            {offered.length > 0 ? <SectionTitle>Assigned to you</SectionTitle> : null}
            {offered.map((t) => (
              <RequestSummary key={t.trip_id} reference={t.reference} type={t.emergency_type} priority={t.priority} address={t.pickup_address} at={t.requested_at} status={t.status}>
                <Text style={styles.muted}>Patient details are shown after you accept.</Text>
                <ActionRow>
                  <Button title="Reject" variant="secondary" onPress={() => reject(t)} disabled={busy !== null} style={{ flex: 1 }} />
                  <Button title="Accept" onPress={() => accept(t)} loading={busy === t.trip_id} disabled={busy !== null && busy !== t.trip_id} style={{ flex: 1 }} />
                </ActionRow>
              </RequestSummary>
            ))}

            {!current && offered.length === 0 ? (
              <>
                <SectionTitle>Open requests</SectionTitle>
                {!driver.is_online ? (
                  <Panel><Text style={styles.muted}>You are offline. Go online to see requests waiting for an ambulance.</Text></Panel>
                ) : open.length === 0 ? (
                  <Panel>
                    <View style={styles.spread}><Inbox size={22} color={colors.primary} /><Text style={[styles.muted, { flex: 1, marginLeft: 10 }]}>No open requests right now. This list refreshes every few seconds.</Text></View>
                  </Panel>
                ) : (
                  open.map((r) => (
                    <RequestSummary key={r.id} reference={r.reference} type={r.emergency_type} priority={r.priority} address={r.pickup_address} at={r.created_at}>
                      <Text style={styles.muted}>Patient details are shown after you accept. First driver to accept gets it.</Text>
                      <Button title="Accept request" onPress={() => take(r)} loading={busy === r.id} disabled={busy !== null && busy !== r.id} />
                    </RequestSummary>
                  ))
                )}
              </>
            ) : null}

            <LocationCard sharing={sharing} saved={{ source: driver.location_source, at: driver.location_updated_at }} />

            <Button title="Trip history" variant="secondary" icon={<History size={18} color={colors.primary} />} onPress={() => router.push('/driver/history')} />
            <Button title="Driver profile" variant="secondary" onPress={() => router.push('/driver/profile')} />
            <Text style={styles.note}>College demonstration. Requests are demo records; no real ambulance or emergency service is involved.</Text>
          </>
        ) : null}
      </LoadState>
    </OpsPage>
  );
}

const styles = StyleSheet.create({
  spread: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  toggleRow: { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 12 },
  name: { fontFamily: fonts.bold, fontSize: 15, color: colors.navy },
  muted: { fontFamily: fonts.regular, fontSize: 11, lineHeight: 16, color: colors.textMuted },
  stats: { flexDirection: 'row', gap: 10 },
  note: { fontFamily: fonts.regular, fontSize: 10, lineHeight: 15, color: colors.textMuted, textAlign: 'center' },
});
