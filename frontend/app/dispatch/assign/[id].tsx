import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Button, Input, StatusPill } from '@/components/ui';
import { ErrorBanner, KeyValue, LoadState, OpsPage, Panel, RequestSummary, SectionTitle } from '@/components/ops';
import { useToast } from '@/context/ToastContext';
import { useLoad } from '@/hooks/useLoad';
import { assignDriver, listAllRequests, listAllTrips, listRoster } from '@/services/dispatch';
import { listHospitals } from '@/services/hospital';
import { mapOpsError } from '@/services/opsErrors';
import { isOpenTrip, locationLabel, parseEta } from '@/utils/trip';
import { colors, fonts } from '@/theme';

/** Offer a waiting request to one free, online driver, optionally with a destination hospital and ETA. The driver then accepts or rejects. */
export default function AssignDriver() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const toast = useToast();
  const { data, status, error, reload } = useLoad(async () => {
    const [requests, trips, roster, hospitals] = await Promise.all([listAllRequests(), listAllTrips(), listRoster(), listHospitals()]);
    return { request: requests.find((r) => r.id === id) ?? null, trips, roster, hospitals };
  }, { intervalMs: 8000 });
  const [driverId, setDriverId] = useState('');
  const [hospitalId, setHospitalId] = useState('');
  const [eta, setEta] = useState('');
  const [etaError, setEtaError] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');

  const r = data?.request ?? null;
  const busyIds = new Set((data?.trips ?? []).filter((t) => isOpenTrip(t.status)).map((t) => t.driver_id));
  const free = (data?.roster ?? []).filter((d) => d.is_online && !busyIds.has(d.user_id));

  const submit = async () => {
    const p = parseEta(eta);
    if (p.error) { setEtaError(p.error); return; }
    setEtaError('');
    if (!driverId) { setFailure('Choose a driver first.'); return; }
    setFailure('');
    setBusy(true);
    try {
      await assignDriver(id, driverId, hospitalId || null, p.value);
      toast.show('Assignment sent. The driver must accept it.', 'success');
      router.replace('/dispatch');
    } catch (e) {
      setFailure(mapOpsError(e).message);
      setBusy(false);
      await reload();
    }
  };

  return (
    <OpsPage title="Assign a driver" back="/dispatch">
      <LoadState status={status} error={error} onRetry={reload} empty={!r} emptyTitle="Request not found" emptyMessage="This request does not exist or you cannot access it.">
        {r ? (
          <>
            {failure ? <ErrorBanner message={failure} /> : null}
            <RequestSummary reference={r.reference} type={r.emergency_type} priority={r.priority} address={r.pickup_address} at={r.created_at}>
              <KeyValue label="Patient" value={`${r.patient_name}${r.patient_age !== null ? `, ${r.patient_age}` : ''}`} />
              <KeyValue label="Notes" value={r.notes} />
            </RequestSummary>
            {r.status !== 'submitted' ? <ErrorBanner message="This request is no longer waiting for a driver." /> : null}

            <SectionTitle>Available drivers</SectionTitle>
            {free.length === 0 ? (
              <Panel><Text style={styles.muted}>No driver is online and free. Drivers appear here when they go online.</Text></Panel>
            ) : free.map((d) => {
              const on = driverId === d.user_id;
              return (
                <Pressable key={d.user_id} onPress={() => setDriverId(d.user_id)} accessibilityRole="radio" accessibilityState={{ selected: on, checked: on }} style={[styles.opt, on && styles.optOn]}>
                  <View style={styles.spread}><Text style={styles.name}>{d.full_name}</Text><StatusPill label={`${d.ambulance_type}`} tone="info" /></View>
                  <Text style={styles.muted}>{d.ambulance_registration} · {locationLabel(d.location_source, d.location_updated_at).text}</Text>
                </Pressable>
              );
            })}

            <SectionTitle>Destination hospital (optional)</SectionTitle>
            {(data?.hospitals ?? []).map((h) => {
              const on = hospitalId === h.id;
              return (
                <Pressable key={h.id} onPress={() => setHospitalId(on ? '' : h.id)} accessibilityRole="radio" accessibilityState={{ selected: on, checked: on }} style={[styles.opt, on && styles.optOn]}>
                  <Text style={styles.name}>{h.name}</Text>
                  <Text style={styles.muted}>{h.address}</Text>
                </Pressable>
              );
            })}
            <Input label="ETA in minutes (optional)" value={eta} onChangeText={setEta} keyboardType="number-pad" error={etaError} placeholder="10" />
            <Button title="Send assignment to driver" onPress={submit} loading={busy} disabled={!driverId || r.status !== 'submitted'} />
          </>
        ) : null}
      </LoadState>
    </OpsPage>
  );
}

const styles = StyleSheet.create({
  spread: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  muted: { fontFamily: fonts.regular, fontSize: 11, lineHeight: 16, color: colors.textMuted },
  name: { fontFamily: fonts.semibold, fontSize: 13, color: colors.navy },
  opt: { borderWidth: 1.5, borderColor: colors.border, borderRadius: 14, padding: 12, backgroundColor: colors.surface, gap: 3 },
  optOn: { borderColor: colors.primary, backgroundColor: colors.lightBlue },
});
