import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { Button, StatusPill } from '@/components/ui';
import { ErrorBanner, KeyValue, LoadState, OpsPage, Panel, PriorityPill, SectionTitle, clock } from '@/components/ops';
import { useToast } from '@/context/ToastContext';
import { useLoad } from '@/hooks/useLoad';
import { acknowledge, advanceAdmission, listIncoming } from '@/services/hospital';
import { mapOpsError } from '@/services/opsErrors';
import { typeLabel } from '@/utils/emergency';
import { ADMISSION_FLOW, admissionLabel, formatEta, nextAdmissionAction, tripLabel } from '@/utils/trip';
import { colors, fonts } from '@/theme';

/** One incoming patient: category, permitted patient details, ambulance, ETA, admission workflow with timestamps. */
export default function HospitalPatient() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const toast = useToast();
  const { data, status, error, reload } = useLoad(async () => (await listIncoming()).find((p) => p.trip_id === id) ?? null, { intervalMs: 8000 });
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const p = data;

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setFailure('');
    setBusy(true);
    try {
      await fn();
      toast.show(ok, 'success');
    } catch (e) {
      setFailure(mapOpsError(e).message);
    } finally {
      setBusy(false);
      await reload();
    }
  };

  const action = p ? nextAdmissionAction(p.admission_status, Boolean(p.hospital_ack_at), p.trip_status) : null;
  const times: Record<string, string | null> = p ? {
    incoming: p.hospital_notified_at, acknowledged: p.hospital_ack_at, ambulance_arrived: p.arrived_hospital_at, admitted: p.admitted_at, completed: p.admission_completed_at,
  } : {};
  const idx = p ? ADMISSION_FLOW.indexOf(p.admission_status) : -1;

  return (
    <OpsPage title={p ? p.reference : 'Patient'} back="/hospital">
      <LoadState status={status} error={error} onRetry={reload} empty={!p} emptyTitle="Patient not found" emptyMessage="This patient is not (or is no longer) assigned to your hospital.">
        {p ? (
          <>
            {failure ? <ErrorBanner message={failure} /> : null}
            <Panel>
              <View style={styles.spread}><Text style={styles.title}>{typeLabel(p.emergency_type)}</Text><PriorityPill priority={p.priority} /></View>
              {p.trip_status === 'cancelled' ? <StatusPill label="CANCELLED BY THE CITIZEN" tone="neutral" /> : <StatusPill label={admissionLabel(p.admission_status).toUpperCase()} tone="info" />}
              <KeyValue label="Patient" value={`${p.patient_name}${p.patient_age !== null ? `, ${p.patient_age}` : ''}`} />
              <KeyValue label="Notes" value={p.notes} />
              <Text style={styles.muted}>Shown only because this ambulance is heading to your hospital. The patient’s phone and home address are not shared with hospitals.</Text>
            </Panel>

            <SectionTitle>Ambulance</SectionTitle>
            <Panel>
              <KeyValue label="Registration" value={p.ambulance_registration} />
              <KeyValue label="Type" value={p.ambulance_type === 'ALS' ? 'ALS (advanced life support)' : 'BLS (basic life support)'} />
              <KeyValue label="Driver" value={p.driver_name} />
              <KeyValue label="Trip status" value={tripLabel(p.trip_status)} />
              <KeyValue label="ETA" value={formatEta(p.eta_minutes)} />
            </Panel>

            <SectionTitle>Admission</SectionTitle>
            <Panel>
              {ADMISSION_FLOW.map((s, i) => (
                <View key={s} style={styles.step} accessible accessibilityLabel={`${admissionLabel(s)}, ${i < idx || (i === idx && s === 'completed') ? 'done' : i === idx ? 'current' : 'upcoming'}`}>
                  <View style={[styles.dot, i < idx && styles.done, i === idx && (s === 'completed' ? styles.done : styles.current)]} />
                  <Text style={[styles.stepText, i > idx && { color: colors.textMuted }]}>{admissionLabel(s)}</Text>
                  <Text style={styles.muted}>{times[s] ? clock(times[s]) : ''}</Text>
                </View>
              ))}
              {action ? (
                <Button title={action.label} loading={busy} onPress={() => run(
                  () => (action.kind === 'acknowledge' ? acknowledge(p.trip_id) : advanceAdmission(p.trip_id, p.admission_status, action.next)),
                  action.kind === 'acknowledge' ? 'Acknowledged. The driver and citizen were told.' : `Updated: ${admissionLabel(action.next)}`)} />
              ) : p.admission_status === 'ambulance_arrived' || p.admission_status === 'incoming' || p.admission_status === 'acknowledged' ? (
                <Text style={styles.muted}>{p.admission_status === 'acknowledged' ? 'Waiting for the ambulance to arrive. You can admit the patient after the driver marks arrival.' : 'No action available.'}</Text>
              ) : null}
            </Panel>
          </>
        ) : null}
      </LoadState>
    </OpsPage>
  );
}

const styles = StyleSheet.create({
  spread: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  title: { flex: 1, fontFamily: fonts.bold, fontSize: 15, color: colors.navy },
  muted: { fontFamily: fonts.regular, fontSize: 10, lineHeight: 15, color: colors.textMuted },
  step: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 4 },
  stepText: { flex: 1, fontFamily: fonts.semibold, fontSize: 13, color: colors.text },
  dot: { width: 14, height: 14, borderRadius: 7, borderWidth: 2, borderColor: colors.border, backgroundColor: colors.surface },
  done: { backgroundColor: colors.success, borderColor: colors.success },
  current: { borderColor: colors.primary, backgroundColor: colors.lightBlue },
});
