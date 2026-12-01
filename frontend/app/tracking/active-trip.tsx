import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Ambulance, ClipboardList, Hospital, MapPinned, Navigation, TrafficCone } from 'lucide-react-native';
import { Button, Screen, StatusPill } from '@/components/ui';
import { AppBar } from '@/components/home/AppBar';
import { JourneyTracker } from '@/components/ops/parts';
import { LiveMap } from '@/components/tracking/LiveMap';
import { DemoNotice } from '@/components/emergency/DemoNotice';
import { useTripTracking } from '@/hooks/useTripTracking';
import { colors, fonts, radius } from '@/theme';
import { typeLabel } from '@/utils/emergency';
import { formatDistance } from '@/utils/tracking';
import { admissionLabel, tripLabel, tripTone } from '@/utils/trip';

/**
 * Figma 15 · Active trip (Phase 8).
 * Combines compact live route preview, assigned ambulance/driver summary,
 * hospital arrival info, green-corridor signal summary, and full 8-step journey tracker.
 */
export default function ActiveTrip() {
  const router = useRouter();
  const { requestId } = useLocalSearchParams<{ requestId?: string }>();
  const {
    loading,
    context,
    route,
    ambulanceCoordinate,
    bearingDeg,
    remainingMeters,
    etaMinutes,
    signals,
    reload,
  } = useTripTracking(requestId);

  const isDemo = context?.mode !== 'live_request';
  const trip = context?.trip ?? null;
  const preemptedCount = signals.filter((s) => s.state === 'preempted_green').length;

  return (
    <Screen padded={false} background={colors.background}>
      <View style={styles.wrap}>
        <AppBar
          title="Active Trip"
          backFallback="/home"
          right={
            <Pressable onPress={() => void reload()} accessibilityRole="button" hitSlop={8}>
              <Text style={styles.refresh}>Refresh</Text>
            </Pressable>
          }
        />

        <View style={styles.body}>
          <View style={styles.topRow}>
            <StatusPill
              label={
                isDemo
                  ? 'DEMO ACTIVE TRIP'
                  : trip
                    ? tripLabel(trip.status).toUpperCase()
                    : 'WAITING FOR DRIVER'
              }
              tone={isDemo ? 'warning' : trip ? tripTone(trip.status) : 'info'}
            />
            <Text style={styles.eta}>{etaMinutes} min · {formatDistance(remainingMeters)}</Text>
          </View>

          {loading ? (
            <View style={styles.loadingBox}>
              <ActivityIndicator size="large" color={colors.primary} />
            </View>
          ) : (
            <LiveMap
              pickup={context?.pickupCoordinate ?? route.points[0]}
              hospital={context?.hospitalCoordinate ?? route.points[route.points.length - 1]}
              ambulance={ambulanceCoordinate}
              bearingDeg={bearingDeg}
              routePoints={route.points}
              signals={signals}
              pickupLabel={context?.pickupAddress}
              hospitalLabel={context?.hospitalName}
              routeSource={route.source}
              height={200}
            />
          )}

          {/* Assigned ambulance & hospital summary */}
          <View style={styles.card}>
            <View style={styles.cardHead}>
              <Ambulance size={18} color={colors.primary} />
              <Text style={styles.cardTitle}>
                {trip ? `${trip.ambulance_registration} · ${trip.ambulance_type}` : 'KA-01-DEMO-108 · ALS (Demo)'}
              </Text>
            </View>

            <DetailRow
              icon={<Navigation size={15} color={colors.primary} />}
              label="Driver"
              value={trip ? trip.driver_first_name : 'Demo Driver · Simulation Mode'}
            />
            <DetailRow
              icon={<Hospital size={15} color={colors.primary} />}
              label="Hospital"
              value={context?.hospitalName ?? 'Demo City General Hospital'}
            />
            <DetailRow
              icon={<ClipboardList size={15} color={colors.primary} />}
              label="Emergency"
              value={context ? `${typeLabel(context.emergencyType)} · ${context.reference}` : 'Demo Emergency'}
            />
            <DetailRow
              icon={<TrafficCone size={15} color={colors.success} />}
              label="Signal priority"
              value={`${preemptedCount} preempted · ${signals.length} corridor signals (Demo)`}
            />
            {trip?.admission_status ? (
              <DetailRow
                icon={<Hospital size={15} color={colors.navy} />}
                label="Admission"
                value={admissionLabel(trip.admission_status)}
              />
            ) : null}
          </View>

          {/* Journey progress */}
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Trip Milestones</Text>
            <JourneyTracker
              status={trip?.status ?? 'en_route_hospital'}
              times={
                trip
                  ? {
                      assigned: trip.assigned_at,
                      accepted: trip.accepted_at,
                      en_route_pickup: trip.en_route_pickup_at,
                      arrived_pickup: trip.arrived_pickup_at,
                      patient_onboard: trip.patient_onboard_at,
                      en_route_hospital: trip.en_route_hospital_at,
                      arrived_hospital: trip.arrived_hospital_at,
                      completed: trip.completed_at,
                    }
                  : { en_route_hospital: new Date().toISOString() }
              }
            />
          </View>

          <DemoNotice />

          <View style={styles.actions}>
            <Button
              title="Open Full Live Map"
              icon={<MapPinned size={18} color={colors.surface} />}
              onPress={() =>
                router.push(
                  context?.requestId
                    ? { pathname: '/tracking/live', params: { requestId: context.requestId } }
                    : '/tracking/live',
                )
              }
            />
            {context?.requestId ? (
              <Button
                title="View Request Status"
                variant="secondary"
                onPress={() => router.push({ pathname: '/emergency/submitted', params: { id: context.requestId } })}
              />
            ) : (
              <Button
                title="Create Emergency Request"
                variant="secondary"
                onPress={() => router.push('/emergency/type')}
              />
            )}
          </View>
        </View>
      </View>
    </Screen>
  );
}

function DetailRow({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <View style={styles.detailRow}>
      <View style={styles.detailLeft}>
        {icon}
        <Text style={styles.detailLabel}>{label}</Text>
      </View>
      <Text style={styles.detailValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1 },
  body: { width: '100%', maxWidth: 560, alignSelf: 'center', paddingHorizontal: 20, paddingBottom: 28, gap: 14 },
  refresh: { fontFamily: fonts.semibold, fontSize: 13, color: colors.primary },
  topRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  eta: { fontFamily: fonts.bold, fontSize: 13, color: colors.navy },
  loadingBox: {
    height: 200,
    borderRadius: 20,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.sosCard,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 10,
  },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  cardTitle: { fontFamily: fonts.bold, fontSize: 14, color: colors.navy },
  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  detailLeft: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  detailLabel: { fontFamily: fonts.regular, fontSize: 12, color: colors.textMuted },
  detailValue: { flex: 1, textAlign: 'right', fontFamily: fonts.semibold, fontSize: 12, color: colors.navy },
  actions: { gap: 10 },
});
