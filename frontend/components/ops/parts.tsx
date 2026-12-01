import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Check } from 'lucide-react-native';
import { StatusPill } from '@/components/ui';
import { colors, fonts, radius } from '@/theme';
import { journeySteps, priorityInfo, type Priority, type TripStatus } from '@/utils/trip';

export function SectionTitle({ children }: { children: React.ReactNode }) {
  return <Text style={styles.section} accessibilityRole="header">{children}</Text>;
}

export function Panel({ children, tone = 'default' }: { children: React.ReactNode; tone?: 'default' | 'warn' | 'info' }) {
  return <View style={[styles.panel, tone === 'warn' && styles.warn, tone === 'info' && styles.info]}>{children}</View>;
}

export function KeyValue({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <View style={styles.kv} accessible accessibilityLabel={`${label}: ${value || 'not provided'}`}>
      <Text style={styles.k}>{label}</Text>
      <Text style={styles.v}>{value || '—'}</Text>
    </View>
  );
}

export function PriorityPill({ priority }: { priority: Priority }) {
  const p = priorityInfo(priority);
  return <StatusPill label={p.label} tone={p.tone} />;
}

export function Stat({ value, label }: { value: string | number; label: string }) {
  return (
    <View style={styles.stat} accessible accessibilityLabel={`${label}: ${value}`}>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

/** Vertical journey tracker: Assigned -> ... -> Trip completed, with the time each step happened. */
export function JourneyTracker({ status, times }: { status: TripStatus; times: Partial<Record<TripStatus, string | null>> }) {
  const steps = journeySteps(status);
  return (
    <View style={{ gap: 0 }}>
      {steps.map((s, i) => (
        <View key={s.status} style={styles.stepRow} accessible accessibilityLabel={`${s.label}, ${s.state}`}>
          <View style={styles.rail}>
            <View style={[styles.dot, s.state === 'done' && styles.dotDone, s.state === 'current' && styles.dotCurrent]}>
              {s.state === 'done' ? <Check size={11} color={colors.surface} /> : null}
            </View>
            {i < steps.length - 1 ? <View style={[styles.line, s.state === 'done' && styles.lineDone]} /> : null}
          </View>
          <View style={styles.stepText}>
            <Text style={[styles.stepLabel, s.state === 'upcoming' && { color: colors.textMuted }, s.state === 'current' && { color: colors.primary }]}>{s.label}</Text>
            {times[s.status] ? <Text style={styles.stepTime}>{clock(times[s.status] as string)}</Text> : null}
          </View>
        </View>
      ))}
    </View>
  );
}

export function clock(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const h = d.getHours();
  return `${h % 12 === 0 ? 12 : h % 12}:${String(d.getMinutes()).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

const styles = StyleSheet.create({
  section: { fontFamily: fonts.bold, fontSize: 14, color: colors.navy, marginTop: 6 },
  panel: { backgroundColor: colors.surface, borderRadius: 20, padding: 16, gap: 10 },
  warn: { backgroundColor: colors.warningTint },
  info: { backgroundColor: colors.lightBlue },
  kv: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  k: { fontFamily: fonts.regular, fontSize: 12, color: colors.textMuted },
  v: { flex: 1, textAlign: 'right', fontFamily: fonts.semibold, fontSize: 12, color: colors.text },
  stat: { flex: 1, backgroundColor: colors.surface, borderRadius: radius.card, padding: 12, alignItems: 'center', gap: 2 },
  statValue: { fontFamily: fonts.bold, fontSize: 20, color: colors.navy },
  statLabel: { fontFamily: fonts.regular, fontSize: 10, color: colors.textMuted, textAlign: 'center' },
  stepRow: { flexDirection: 'row', gap: 12, minHeight: 38 },
  rail: { alignItems: 'center', width: 18 },
  dot: { width: 18, height: 18, borderRadius: 9, borderWidth: 2, borderColor: colors.border, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  dotDone: { backgroundColor: colors.success, borderColor: colors.success },
  dotCurrent: { borderColor: colors.primary, backgroundColor: colors.lightBlue },
  line: { flex: 1, width: 2, backgroundColor: colors.border },
  lineDone: { backgroundColor: colors.success },
  stepText: { flex: 1, paddingBottom: 10, flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  stepLabel: { fontFamily: fonts.semibold, fontSize: 13, color: colors.text },
  stepTime: { fontFamily: fonts.regular, fontSize: 11, color: colors.textMuted },
});
