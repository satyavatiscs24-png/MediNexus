import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { BrainCircuit, Server, ShieldAlert } from 'lucide-react-native';
import { Screen, StatusPill } from '@/components/ui';
import { AppBar } from '@/components/home/AppBar';
import { fetchDemandAnalytics, type AnalyticsSnapshot } from '@/services/backendApi';
import { colors, fonts, radius, sizes } from '@/theme';
import { typeLabel } from '@/utils/emergency';

const SAMPLE_HOURS = [8, 13, 18, 22] as const;

/**
 * Phase 10 + 13 · Explainable AI Emergency Demand Prediction & FastAPI Analytics view.
 * Connects to backend FastAPI when reachable and runs an identical deterministic fallback on-device.
 */
export default function AnalyticsInsights() {
  const [hour, setHour] = useState<number>(18);
  const [weekend, setWeekend] = useState(false);
  const [data, setData] = useState<AnalyticsSnapshot | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setData(await fetchDemandAnalytics(hour, weekend));
    setLoading(false);
  }, [hour, weekend]);

  useEffect(() => {
    void load();
  }, [load]);

  const toneFor = (lvl: string) =>
    lvl === 'SURGE' ? 'emergency' : lvl === 'HIGH' ? 'warning' : lvl === 'MODERATE' ? 'info' : 'neutral';

  return (
    <Screen padded={false} background={colors.background}>
      <View style={styles.wrap}>
        <AppBar title="AI Demand & Insights" backFallback="/profile" />
        <View style={styles.body}>
          <View style={styles.rowBetween}>
            <StatusPill
              label={data?.source === 'fastapi' ? 'LIVE FASTAPI + AI ENGINE' : 'ON-DEVICE DEMO ENGINE'}
              tone={data?.source === 'fastapi' ? 'success' : 'warning'}
            />
            {data ? <Text style={styles.mae}>MAE {data.modelMae.toFixed(3)}</Text> : null}
          </View>

          <View style={styles.card}>
            <View style={styles.head}>
              <BrainCircuit size={18} color={colors.primary} />
              <Text style={styles.cardTitle}>Forecast Hour & Day</Text>
            </View>
            <View style={styles.chips}>
              {SAMPLE_HOURS.map((h) => {
                const active = h === hour;
                return (
                  <Pressable
                    key={h}
                    onPress={() => setHour(h)}
                    style={[styles.chip, active && styles.chipActive]}
                    accessibilityRole="button"
                  >
                    <Text style={[styles.chipText, active && styles.chipTextActive]}>{`${String(h).padStart(2, '0')}:00`}</Text>
                  </Pressable>
                );
              })}
            </View>
            <View style={styles.switchRow}>
              <Text style={styles.muted}>Weekend surge factor (+15%)</Text>
              <Switch value={weekend} onValueChange={setWeekend} trackColor={{ false: colors.border, true: colors.primary }} />
            </View>
          </View>

          {loading || !data ? (
            <View style={styles.center}>
              <ActivityIndicator size="large" color={colors.primary} />
            </View>
          ) : (
            data.zones.map((z) => (
              <View key={z.zone_id} style={styles.card}>
                <View style={styles.rowBetween}>
                  <Text style={styles.zoneTitle}>{z.zone_name}</Text>
                  <StatusPill label={z.demand_level} tone={toneFor(z.demand_level)} />
                </View>
                <Text style={styles.meta}>
                  {z.expected_requests.toFixed(2)} est. req/hr · Standby: {z.recommended_standby_ambulances} unit(s) · Top:{' '}
                  {typeLabel(z.top_category)}
                </Text>
                {z.explainability.map((reason) => (
                  <Text key={reason} style={styles.factor}>
                    • {reason}
                  </Text>
                ))}
              </View>
            ))
          )}

          <View style={styles.notice}>
            <ShieldAlert size={15} color={colors.warning} />
            <Text style={styles.noticeText}>
              Illustrative Phase 10 demand prediction & Phase 13 FastAPI insights demo. Not trained on real clinical dispatch logs.
            </Text>
          </View>
          <View style={styles.backendMeta}>
            <Server size={14} color={colors.textMuted} />
            <Text style={styles.muted}>Start local FastAPI with `uvicorn app.main:app --reload` inside `backend/`.</Text>
          </View>
        </View>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1 },
  body: { width: '100%', maxWidth: 560, alignSelf: 'center', paddingHorizontal: sizes.screenPadding, paddingBottom: 28, gap: 12 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  mae: { fontFamily: fonts.bold, fontSize: 12, color: colors.navy },
  card: { backgroundColor: colors.surface, borderRadius: radius.sosCard, padding: 16, borderWidth: 1, borderColor: colors.border, gap: 8 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  cardTitle: { fontFamily: fonts.bold, fontSize: 14, color: colors.navy },
  chips: { flexDirection: 'row', gap: 8 },
  chip: { flex: 1, paddingVertical: 8, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.border, alignItems: 'center' },
  chipActive: { backgroundColor: colors.navy, borderColor: colors.navy },
  chipText: { fontFamily: fonts.semibold, fontSize: 12, color: colors.navy },
  chipTextActive: { color: colors.surface },
  switchRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 },
  center: { paddingVertical: 40, alignItems: 'center' },
  zoneTitle: { fontFamily: fonts.bold, fontSize: 14, color: colors.navy },
  meta: { fontFamily: fonts.semibold, fontSize: 12, color: colors.primary },
  factor: { fontFamily: fonts.regular, fontSize: 11, lineHeight: 16, color: colors.textMuted },
  muted: { fontFamily: fonts.regular, fontSize: 12, color: colors.textMuted },
  notice: { flexDirection: 'row', gap: 8, backgroundColor: colors.warningTint, borderRadius: radius.card, padding: 12 },
  noticeText: { flex: 1, fontFamily: fonts.regular, fontSize: 11, lineHeight: 16, color: colors.warning },
  backendMeta: { flexDirection: 'row', alignItems: 'center', gap: 6, justifyContent: 'center' },
});
