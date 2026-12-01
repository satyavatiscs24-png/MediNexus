import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Pause, Play, RotateCcw, Route, ShieldAlert, TrafficCone } from 'lucide-react-native';
import { Button, Screen, StatusPill } from '@/components/ui';
import { AppBar } from '@/components/home/AppBar';
import { LiveMap } from '@/components/tracking/LiveMap';
import { useTripTracking } from '@/hooks/useTripTracking';
import { colors, fonts, radius } from '@/theme';
import { typeLabel } from '@/utils/emergency';
import { formatDistance, signalStatusInfo } from '@/utils/tracking';
import { tripLabel, tripTone } from '@/utils/trip';

/**
 * Figma 14 · Live ambulance tracking (Phase 8).
 * Shows OpenStreetMap + OSRM corridor routing, live or simulated ambulance GPS playback,
 * ETA/distance telemetry, and simulated traffic-signal-priority corridor status.
 */
export default function LiveTracking() {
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
    playing,
    speedMultiplier,
    preemptionEnabled,
    signals,
    togglePlay,
    resetSimulation,
    toggleSpeed,
    togglePreemption,
  } = useTripTracking(requestId);

  const isDemo = context?.mode !== 'live_request';
  const preemptedCount = signals.filter((s) => s.state === 'preempted_green').length;

  return (
    <Screen padded={false} background={colors.background}>
      <View style={styles.wrap}>
        <AppBar
          title="Live Tracking"
          backFallback="/home"
          right={
            <Pressable
              onPress={() =>
                router.push(
                  context?.requestId
                    ? { pathname: '/tracking/active-trip', params: { requestId: context.requestId } }
                    : '/tracking/active-trip',
                )
              }
              accessibilityRole="button"
              accessibilityLabel="Open active trip details"
              hitSlop={8}
            >
              <Text style={styles.topLink}>Active Trip</Text>
            </Pressable>
          }
        />

        <View style={styles.body}>
          <View style={styles.statusRow}>
            <StatusPill
              label={
                isDemo
                  ? 'DEMO SIMULATION PREVIEW'
                  : context?.tripStatus
                    ? tripLabel(context.tripStatus).toUpperCase()
                    : 'REQUEST TRACKING'
              }
              tone={isDemo ? 'warning' : context?.tripStatus ? tripTone(context.tripStatus) : 'info'}
            />
            <Text style={styles.ref}>{context?.reference ?? 'DEMO-SIM'}</Text>
          </View>

          {loading ? (
            <View style={styles.loadingBox}>
              <ActivityIndicator size="large" color={colors.primary} />
              <Text style={styles.muted}>Loading route & corridor signals…</Text>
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
              height={280}
            />
          )}

          {/* Telemetry summary */}
          <View style={styles.metrics}>
            <Metric label="ETA (Est.)" value={`${etaMinutes} min`} />
            <Metric label="Distance" value={formatDistance(remainingMeters)} />
            <Metric label="Route" value={route.source === 'osrm' ? 'OSRM Road' : 'Corridor'} />
          </View>

          {/* Playback & simulation controls */}
          <View style={styles.card}>
            <View style={styles.cardHead}>
              <Text style={styles.cardTitle}>Ambulance Movement Simulation</Text>
              <Pressable onPress={toggleSpeed} style={styles.speedPill} accessibilityRole="button">
                <Text style={styles.speedText}>{speedMultiplier}x</Text>
              </Pressable>
            </View>
            <Text style={styles.muted}>
              {context ? `${typeLabel(context.emergencyType)} · ${context.pickupAddress} → ${context.hospitalName}` : 'Demo corridor'}
            </Text>
            <View style={styles.ctrlRow}>
              <Pressable onPress={togglePlay} style={[styles.ctrlBtn, styles.ctrlPrimary]} accessibilityRole="button">
                {playing ? <Pause size={16} color={colors.surface} /> : <Play size={16} color={colors.surface} />}
                <Text style={styles.ctrlPrimaryText}>{playing ? 'Pause GPS' : 'Simulate GPS'}</Text>
              </Pressable>
              <Pressable onPress={resetSimulation} style={[styles.ctrlBtn, styles.ctrlSecondary]} accessibilityRole="button">
                <RotateCcw size={16} color={colors.navy} />
                <Text style={styles.ctrlSecondaryText}>Restart</Text>
              </Pressable>
            </View>
          </View>

          {/* Simulated Dynamic Traffic Signal Priority */}
          <View style={styles.card}>
            <View style={styles.cardHead}>
              <View style={styles.signalTitleWrap}>
                <TrafficCone size={18} color={colors.primary} />
                <Text style={styles.cardTitle}>Traffic Signal Priority (Demo)</Text>
              </View>
              <Switch
                value={preemptionEnabled}
                onValueChange={togglePreemption}
                trackColor={{ false: colors.border, true: colors.success }}
                thumbColor={colors.surface}
                accessibilityLabel="Toggle simulated traffic signal priority"
              />
            </View>
            <Text style={styles.muted}>
              {preemptionEnabled
                ? `Green-wave simulation active (${preemptedCount} intersection preempted ahead). Does not control real traffic lights.`
                : 'Signal preemption paused. Intersections follow normal demo cycle.'}
            </Text>
            <View style={styles.signalList}>
              {signals.map((sig) => {
                const info = signalStatusInfo(sig.state);
                return (
                  <View key={sig.id} style={styles.signalRow}>
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={styles.signalName}>{sig.name}</Text>
                      <Text style={styles.signalSub}>
                        {sig.corridor} · {formatDistance(sig.distanceMeters)} ahead
                      </Text>
                    </View>
                    <StatusPill label={info.label} tone={info.tone} />
                  </View>
                );
              })}
            </View>
          </View>

          <View style={styles.notice}>
            <ShieldAlert size={16} color={colors.warning} />
            <Text style={styles.noticeText}>
              College demonstration: route coordinates use OpenStreetMap / OSRM, while GPS motion and traffic-signal priority are simulated.
            </Text>
          </View>

          <Button
            title="View Active Trip Timeline"
            icon={<Route size={18} color={colors.surface} />}
            onPress={() =>
              router.push(
                context?.requestId
                  ? { pathname: '/tracking/active-trip', params: { requestId: context.requestId } }
                  : '/tracking/active-trip',
              )
            }
          />
        </View>
      </View>
    </Screen>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.metric}>
      <Text style={styles.metricLabel}>{label}</Text>
      <Text style={styles.metricValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1 },
  body: { width: '100%', maxWidth: 560, alignSelf: 'center', paddingHorizontal: 20, paddingBottom: 28, gap: 14 },
  topLink: { fontFamily: fonts.semibold, fontSize: 13, color: colors.primary },
  statusRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  ref: { fontFamily: fonts.bold, fontSize: 12, color: colors.navy },
  loadingBox: {
    height: 280,
    borderRadius: 20,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  metrics: { flexDirection: 'row', gap: 10 },
  metric: {
    flex: 1,
    backgroundColor: colors.surface,
    borderRadius: radius.card,
    padding: 12,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 3,
  },
  metricLabel: { fontFamily: fonts.regular, fontSize: 11, color: colors.textMuted },
  metricValue: { fontFamily: fonts.bold, fontSize: 15, color: colors.navy },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.sosCard,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 10,
  },
  cardHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 },
  signalTitleWrap: { flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 },
  cardTitle: { fontFamily: fonts.bold, fontSize: 14, color: colors.navy },
  speedPill: {
    backgroundColor: colors.lightBlue,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  speedText: { fontFamily: fonts.bold, fontSize: 12, color: colors.primary },
  muted: { fontFamily: fonts.regular, fontSize: 12, lineHeight: 18, color: colors.textMuted },
  ctrlRow: { flexDirection: 'row', gap: 10, marginTop: 2 },
  ctrlBtn: {
    flex: 1,
    height: 44,
    borderRadius: radius.button,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  ctrlPrimary: { backgroundColor: colors.primary },
  ctrlPrimaryText: { fontFamily: fonts.bold, fontSize: 13, color: colors.surface },
  ctrlSecondary: { backgroundColor: colors.lightBlue },
  ctrlSecondaryText: { fontFamily: fonts.bold, fontSize: 13, color: colors.navy },
  signalList: { gap: 10, marginTop: 4 },
  signalRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  signalName: { fontFamily: fonts.semibold, fontSize: 12, color: colors.navy },
  signalSub: { fontFamily: fonts.regular, fontSize: 11, color: colors.textMuted },
  notice: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'flex-start',
    backgroundColor: colors.warningTint,
    borderRadius: radius.card,
    padding: 12,
  },
  noticeText: { flex: 1, fontFamily: fonts.regular, fontSize: 11, lineHeight: 16, color: colors.warning },
});
