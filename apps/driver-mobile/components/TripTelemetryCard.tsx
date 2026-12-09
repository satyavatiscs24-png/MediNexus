import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Navigation, Radio, Square } from 'lucide-react-native';
import { useDriverDuty } from '@/context/DriverDutyContext';
import { driverConfig } from '@/services/config';
import { colors, fonts, fontSizes, radius, spacing } from '@/theme/tokens';

/**
 * Explicit GPS vs Demo Simulation telemetry card.
 * Never presents simulated coordinates (`source: 'demo'`) as real vehicle GPS.
 */
export function TripTelemetryCard() {
  const {
    locationMode,
    locationError,
    lastFix,
    startRealGps,
    startDemoSimulation,
    stopLocationSharing,
  } = useDriverDuty();

  const isDemo = locationMode === 'demo';
  const isGps = locationMode === 'gps';

  return (
    <View style={[styles.card, isDemo && styles.demoCard]}>
      <View style={styles.topRow}>
        <View style={styles.titleWrap}>
          <Radio size={16} color={isDemo ? colors.warning : isGps ? colors.success : colors.navy} />
          <Text style={styles.title}>
            {isDemo
              ? 'Simulated Ambulance GPS (Demo Mode)'
              : isGps
                ? 'Live Device GPS Active'
                : 'Location Telemetry Off'}
          </Text>
        </View>
        <Text style={[styles.badge, isDemo ? styles.badgeDemo : isGps ? styles.badgeGps : styles.badgeOff]}>
          {isDemo ? 'DEMO SOURCE' : isGps ? 'REAL GPS' : 'PAUSED'}
        </Text>
      </View>

      {lastFix ? (
        <Text style={styles.coordText}>
          Last synced ({lastFix.source.toUpperCase()}): {lastFix.latitude.toFixed(5)}, {lastFix.longitude.toFixed(5)}
        </Text>
      ) : (
        <Text style={styles.coordText}>
          Choose Real Device GPS or clearly labelled Demo Simulation to sync Citizen App tracking.
        </Text>
      )}

      {locationError ? <Text style={styles.errText}>{locationError}</Text> : null}

      <View style={styles.btnRow}>
        <Pressable
          accessibilityRole="button"
          onPress={() => void startRealGps()}
          style={[styles.modeBtn, isGps && styles.modeBtnActiveGps]}
        >
          <Navigation size={14} color={isGps ? colors.surface : colors.success} />
          <Text style={[styles.modeBtnText, isGps && styles.modeBtnTextActive]}>Use Real GPS</Text>
        </Pressable>

        {driverConfig.allowSimulatedGps ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => void startDemoSimulation()}
            style={[styles.modeBtn, isDemo && styles.modeBtnActiveDemo]}
          >
            <Radio size={14} color={isDemo ? colors.surface : colors.warning} />
            <Text style={[styles.modeBtnText, isDemo && styles.modeBtnTextActive]}>Demo GPS</Text>
          </Pressable>
        ) : null}

        {locationMode !== 'off' ? (
          <Pressable accessibilityRole="button" onPress={stopLocationSharing} style={styles.stopBtn}>
            <Square size={13} color={colors.textMuted} />
            <Text style={styles.stopText}>Stop</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  demoCard: {
    backgroundColor: colors.simulationBg,
    borderColor: colors.simulationBorder,
  },
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  titleWrap: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flex: 1 },
  title: { fontFamily: fonts.bold, fontSize: fontSizes.body, color: colors.text },
  badge: {
    fontFamily: fonts.bold,
    fontSize: fontSizes.caption,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
    borderRadius: radius.pill,
    overflow: 'hidden',
  },
  badgeDemo: { backgroundColor: colors.warningTint, color: colors.warning },
  badgeGps: { backgroundColor: colors.successTint, color: colors.success },
  badgeOff: { backgroundColor: colors.background, color: colors.textMuted },
  coordText: { fontFamily: fonts.regular, fontSize: fontSizes.label, color: colors.textMuted },
  errText: { fontFamily: fonts.semibold, fontSize: fontSizes.label, color: colors.emergency },
  btnRow: { flexDirection: 'row', gap: spacing.sm, marginTop: 2, flexWrap: 'wrap' },
  modeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
  },
  modeBtnActiveGps: { backgroundColor: colors.success, borderColor: colors.success },
  modeBtnActiveDemo: { backgroundColor: colors.warning, borderColor: colors.warning },
  modeBtnText: { fontFamily: fonts.semibold, fontSize: fontSizes.label, color: colors.text },
  modeBtnTextActive: { color: colors.surface },
  stopBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    backgroundColor: colors.surface,
  },
  stopText: { fontFamily: fonts.semibold, fontSize: fontSizes.label, color: colors.textMuted },
});
