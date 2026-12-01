import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ambulance, Clock } from 'lucide-react-native';
import { StatusPill } from '@/components/ui';
import { PriorityPill, clock } from './parts';
import type { Incoming } from '@/services/hospital';
import { typeLabel } from '@/utils/emergency';
import { admissionLabel, admissionTone, formatEta, tripLabel } from '@/utils/trip';
import { colors, fonts } from '@/theme';

export function PatientCard({ p, onPress }: { p: Incoming; onPress: () => void }) {
  const cancelled = p.trip_status === 'cancelled';
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${p.reference}, ${typeLabel(p.emergency_type)}, ${admissionLabel(p.admission_status)}`}
      style={({ pressed }) => [styles.card, pressed && { opacity: 0.9 }]}>
      <View style={styles.top}>
        <Text style={styles.ref}>{p.reference}</Text>
        <View style={styles.pills}>
          <PriorityPill priority={p.priority} />
          {cancelled ? <StatusPill label="CANCELLED" tone="neutral" /> : <StatusPill label={admissionLabel(p.admission_status).toUpperCase()} tone={admissionTone(p.admission_status)} />}
        </View>
      </View>
      <Text style={styles.type}>{typeLabel(p.emergency_type)}</Text>
      <Text style={styles.muted}>{p.patient_name}{p.patient_age !== null ? `, ${p.patient_age}` : ''}</Text>
      <View style={styles.row}><Ambulance size={15} color={colors.primary} /><Text style={styles.line}>{p.ambulance_registration} · {p.ambulance_type} · {p.driver_name}</Text></View>
      <View style={styles.row}><Clock size={15} color={colors.primary} />
        <Text style={styles.line}>{p.arrived_hospital_at ? `Arrived ${clock(p.arrived_hospital_at)}` : `${formatEta(p.eta_minutes)} · ${tripLabel(p.trip_status)}`}</Text></View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.surface, borderRadius: 20, padding: 16, gap: 6 },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  pills: { flexDirection: 'row', gap: 6, flexShrink: 1, flexWrap: 'wrap', justifyContent: 'flex-end' },
  ref: { fontFamily: fonts.bold, fontSize: 13, color: colors.navy },
  type: { fontFamily: fonts.bold, fontSize: 15, color: colors.text },
  muted: { fontFamily: fonts.regular, fontSize: 12, color: colors.textMuted },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  line: { flex: 1, fontFamily: fonts.semibold, fontSize: 12, color: colors.text },
});
