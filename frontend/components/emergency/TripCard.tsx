import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Ambulance, Hourglass, MapPinned } from 'lucide-react-native';
import { Button, StatusPill } from '@/components/ui';
import { JourneyTracker } from '@/components/ops/parts';
import { useLoad } from '@/hooks/useLoad';
import { getTripForRequest } from '@/services/tripView';
import type { RequestStatus } from '@/utils/emergency';
import { admissionLabel, formatEta, locationLabel, tripLabel, tripTone } from '@/utils/trip';
import { colors, fonts } from '@/theme';

/**
 * What the citizen sees of the trip for their own request: ambulance, driver first name, journey, hospital, ETA and
 * the driver's last shared position, labelled by where it came from. A demonstration position is never shown as live tracking.
 */
export function TripCard({ requestId, requestStatus }: { requestId: string; requestStatus: RequestStatus }) {
  const router = useRouter();
  const finished = requestStatus === 'completed';
  const { data: trip, status, error } = useLoad(() => getTripForRequest(requestId), { intervalMs: finished ? undefined : 10000 });

  if (status === 'loading') return null;
  if (status === 'error' && !trip) {
    return (
      <View style={styles.card} accessibilityRole="alert">
        <Text style={styles.muted}>{error?.message ?? 'Could not load the ambulance details.'}</Text>
      </View>
    );
  }
  if (!trip) {
    return (
      <View style={styles.card}>
        <View style={styles.row}><Hourglass size={18} color={colors.primary} /><Text style={styles.title}>Waiting for an ambulance</Text></View>
        <Text style={styles.muted}>No driver has accepted yet. This updates by itself.</Text>
      </View>
    );
  }
  const loc = locationLabel(trip.location_source, trip.location_updated_at);
  return (
    <View style={styles.card}>
      <View style={styles.row}><Ambulance size={18} color={colors.primary} /><Text style={styles.title}>Your ambulance</Text></View>
      <StatusPill label={tripLabel(trip.status).toUpperCase()} tone={tripTone(trip.status)} />
      <Line k="Driver" v={trip.driver_first_name} />
      <Line k="Ambulance" v={`${trip.ambulance_registration} · ${trip.ambulance_type}`} />
      <Line k="Hospital" v={trip.hospital_name ?? 'Not chosen yet'} />
      {trip.hospital_name ? <Line k="Hospital ETA" v={formatEta(trip.eta_minutes)} /> : null}
      {trip.admission_status ? <Line k="Hospital status" v={admissionLabel(trip.admission_status)} /> : null}
      {trip.location_source ? (
        <View style={{ gap: 4 }}>
          <StatusPill label={loc.text} tone={loc.tone} />
          {trip.location_source === 'gps' ? (
            <Text style={styles.muted}>Last shared position: {trip.driver_latitude?.toFixed(4)}, {trip.driver_longitude?.toFixed(4)}. This is a position report, not a live map.</Text>
          ) : null}
        </View>
      ) : null}
      <JourneyTracker status={trip.status} times={{
        assigned: trip.assigned_at, accepted: trip.accepted_at, en_route_pickup: trip.en_route_pickup_at, arrived_pickup: trip.arrived_pickup_at,
        patient_onboard: trip.patient_onboard_at, en_route_hospital: trip.en_route_hospital_at, arrived_hospital: trip.arrived_hospital_at, completed: trip.completed_at,
      }} />
      <Button
        title="Track Live on Map"
        variant="secondary"
        icon={<MapPinned size={18} color={colors.primary} />}
        onPress={() => router.push({ pathname: '/tracking/live', params: { requestId } })}
      />
    </View>
  );
}

function Line({ k, v }: { k: string; v: string }) {
  return (
    <View style={styles.line}>
      <Text style={styles.k}>{k}</Text>
      <Text style={styles.v}>{v}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.background, borderRadius: 20, padding: 16, gap: 10 },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  title: { fontFamily: fonts.bold, fontSize: 14, color: colors.navy },
  muted: { fontFamily: fonts.regular, fontSize: 11, lineHeight: 16, color: colors.textMuted },
  line: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  k: { fontFamily: fonts.regular, fontSize: 12, color: colors.textMuted },
  v: { flex: 1, textAlign: 'right', fontFamily: fonts.semibold, fontSize: 12, color: colors.text },
});
