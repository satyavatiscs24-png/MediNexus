import React, { useState } from 'react';
import { Alert, Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { Navigation, Phone } from 'lucide-react-native';
import { Button, Input, StatusPill } from '@/components/ui';
import {
  ErrorBanner, JourneyTracker, KeyValue, LoadState, LocationCard, OpsPage, Panel, PriorityPill, SectionTitle,
} from '@/components/ops';
import { useToast } from '@/context/ToastContext';
import { useLoad } from '@/hooks/useLoad';
import { useLocationSharing } from '@/hooks/useLocationSharing';
import { useProfile } from '@/hooks/useProfile';
import { advanceTrip, fetchMyDriver, listMyTrips, respondToAssignment, setDestination } from '@/services/driver';
import { listHospitals } from '@/services/hospital';
import { mapOpsError } from '@/services/opsErrors';
import { formatRequestTime, typeLabel } from '@/utils/emergency';
import {
  admissionLabel, formatEta, isActiveJourney, isFinished, needsHospitalForNext, nextDriverStep, parseEta, tripLabel, tripTone,
} from '@/utils/trip';
import { colors, fonts } from '@/theme';

function openMaps(lat: number | null, lon: number | null, address: string) {
  const q = lat !== null && lon !== null ? `${lat},${lon}` : encodeURIComponent(address);
  const url = Platform.select({ ios: `maps:0,0?q=${q}`, default: `geo:0,0?q=${q}` }) as string;
  void Linking.openURL(url).catch(() => Alert.alert('Maps not available', 'No maps app could be opened on this phone.'));
}

/** One trip: patient details (permitted fields), journey tracker, next step, destination hospital and location sharing. */
export default function DriverTrip() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const toast = useToast();
  const { userId } = useProfile();
  const { data, status, error, reload } = useLoad(async () => {
    const [trips, driver] = await Promise.all([listMyTrips(), fetchMyDriver(userId as string)]);
    return { trip: trips.find((t) => t.trip_id === id) ?? null, driver };
  }, { intervalMs: 8000, enabled: Boolean(userId) });
  const hospitals = useLoad(listHospitals);
  const trip = data?.trip ?? null;
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const [hospitalId, setHospitalId] = useState('');
  const [eta, setEta] = useState('');
  const [etaError, setEtaError] = useState('');
  const sharing = useLocationSharing(Boolean(trip && isActiveJourney(trip.status)));

  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    setFailure('');
    setBusy(true);
    try {
      await fn();
      if (ok) toast.show(ok, 'success');
    } catch (e) {
      setFailure(mapOpsError(e).message);
    } finally {
      setBusy(false);
      await reload();
    }
  };

  return (
    <OpsPage title={trip ? trip.reference : 'Trip'} back="/driver">
      <LoadState status={status} error={error} onRetry={reload} empty={!trip} emptyTitle="Trip not found" emptyMessage="This trip does not exist or is not assigned to you.">
        {trip ? renderBody() : null}
      </LoadState>
    </OpsPage>
  );

  // Called as a plain function (not a component) so inputs keep focus between renders.
  function renderBody() {
    if (!trip) return null;
    const next = nextDriverStep(trip.status);
    const chosen = hospitalId || trip.hospital_id || '';
    const blockedByHospital = needsHospitalForNext(trip.status, trip.hospital_id);
    const canPickHospital = !isFinished(trip.status) && trip.status !== 'assigned' && !(trip.hospital_ack_at);

    const saveDestination = () => {
      const p = parseEta(eta);
      if (p.error) { setEtaError(p.error); return; }
      setEtaError('');
      if (!chosen) { setFailure('Choose a hospital first.'); return; }
      void run(() => setDestination(trip.trip_id, chosen, p.value), 'Destination saved. The hospital has been notified.');
    };
    const confirmNext = () => {
      if (!next) return;
      Alert.alert(next.action + '?', `Status will change to “${tripLabel(next.next)}” and the citizen will be updated.`, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Confirm', onPress: () => void run(() => advanceTrip(trip.trip_id, trip.status, next.next), `Updated: ${tripLabel(next.next)}`) },
      ]);
    };

    return (
      <>
        {failure ? <ErrorBanner message={failure} /> : null}
        <Panel>
          <View style={styles.spread}>
            <Text style={styles.title}>{typeLabel(trip.emergency_type)}</Text>
            <PriorityPill priority={trip.priority} />
          </View>
          <StatusPill label={tripLabel(trip.status).toUpperCase()} tone={tripTone(trip.status)} />
          <KeyValue label="Requested" value={formatRequestTime(trip.requested_at)} />
          <KeyValue label="Pickup" value={trip.pickup_address} />
          {!isFinished(trip.status) ? (
            <Button title="Open pickup in Maps" variant="secondary" icon={<Navigation size={18} color={colors.primary} />} onPress={() => openMaps(trip.latitude, trip.longitude, trip.pickup_address)} />
          ) : null}
        </Panel>

        {trip.status === 'assigned' ? (
          <Panel tone="warn">
            <Text style={styles.title}>Accept this assignment?</Text>
            <Text style={styles.body}>Patient details are shown after you accept. Another driver cannot take it while it is offered to you.</Text>
            <View style={styles.row}>
              <Button title="Reject" variant="secondary" disabled={busy} style={{ flex: 1 }}
                onPress={() => Alert.alert('Reject this assignment?', 'The dispatcher will assign another driver.', [
                  { text: 'Keep', style: 'cancel' },
                  { text: 'Reject', style: 'destructive', onPress: () => void run(() => respondToAssignment(trip.trip_id, false), 'Assignment rejected.') },
                ])} />
              <Button title="Accept" loading={busy} style={{ flex: 1 }} onPress={() => void run(() => respondToAssignment(trip.trip_id, true), 'Accepted. The citizen and dispatcher were notified.')} />
            </View>
          </Panel>
        ) : null}

        {trip.patient_name || trip.patient_age !== null ? (
          <>
            <SectionTitle>Patient</SectionTitle>
            <Panel>
              <KeyValue label="Name" value={trip.patient_name} />
              <KeyValue label="Age" value={trip.patient_age !== null ? String(trip.patient_age) : null} />
              <KeyValue label="Notes" value={trip.notes} />
              {trip.contact_phone ? (
                <Pressable onPress={() => void Linking.openURL(`tel:${trip.contact_phone}`)} accessibilityRole="button" accessibilityLabel={`Call patient contact ${trip.contact_phone}`} style={styles.call}>
                  <Phone size={16} color={colors.primary} />
                  <Text style={styles.callText}>Call contact {trip.contact_phone}</Text>
                </Pressable>
              ) : null}
              <Text style={styles.muted}>Visible only to you while this trip is active. The contact number is hidden once the trip ends.</Text>
            </Panel>
          </>
        ) : null}

        {!isFinished(trip.status) && trip.status !== 'assigned' ? (
          <>
            <SectionTitle>Destination hospital</SectionTitle>
            <Panel>
              <KeyValue label="Current" value={trip.hospital_name ?? 'Not chosen yet'} />
              <KeyValue label="Hospital ETA" value={formatEta(trip.eta_minutes)} />
              {trip.hospital_ack_at ? <StatusPill label="Hospital acknowledged" tone="success" /> : null}
              {canPickHospital ? (
                <>
                  <LoadState status={hospitals.status} error={hospitals.error} onRetry={hospitals.reload} empty={(hospitals.data ?? []).length === 0} emptyTitle="No hospitals" emptyMessage="Run migration 003 in Supabase.">
                    <View style={{ gap: 8 }}>
                      {(hospitals.data ?? []).map((h) => {
                        const on = chosen === h.id;
                        return (
                          <Pressable key={h.id} onPress={() => setHospitalId(h.id)} accessibilityRole="radio" accessibilityState={{ selected: on, checked: on }} style={[styles.hosp, on && styles.hospOn]}>
                            <Text style={styles.hospName}>{h.name}</Text>
                            <Text style={styles.muted}>{h.address}</Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </LoadState>
                  <Input label="Your ETA to the hospital in minutes (optional)" value={eta} onChangeText={setEta} keyboardType="number-pad" error={etaError} placeholder="12" />
                  <Button title={trip.hospital_id ? 'Update destination' : 'Save destination & notify hospital'} variant="secondary" onPress={saveDestination} loading={busy} disabled={!chosen} />
                </>
              ) : null}
              {trip.hospital_id && trip.admission_status ? <KeyValue label="Hospital status" value={admissionLabel(trip.admission_status)} /> : null}
            </Panel>
          </>
        ) : null}

        <SectionTitle>Journey</SectionTitle>
        <Panel>
          <JourneyTracker status={trip.status} times={{
            assigned: trip.assigned_at, accepted: trip.accepted_at, en_route_pickup: trip.en_route_pickup_at, arrived_pickup: trip.arrived_pickup_at,
            patient_onboard: trip.patient_onboard_at, en_route_hospital: trip.en_route_hospital_at, arrived_hospital: trip.arrived_hospital_at, completed: trip.completed_at,
          }} />
          {trip.status === 'rejected' ? <StatusPill label={`Rejected${trip.reject_reason ? ` · ${trip.reject_reason}` : ''}`} tone="neutral" /> : null}
          {trip.status === 'cancelled' ? <StatusPill label="Cancelled by the citizen" tone="neutral" /> : null}
          {next ? (
            <>
              {blockedByHospital ? <Text style={styles.warn}>Choose a destination hospital above before starting the trip to the hospital.</Text> : null}
              <Button title={next.action} onPress={confirmNext} loading={busy} disabled={blockedByHospital} />
            </>
          ) : null}
        </Panel>

        {isActiveJourney(trip.status) ? <LocationCard sharing={sharing} saved={{ source: data?.driver?.location_source ?? null, at: data?.driver?.location_updated_at ?? null }} /> : null}
        <Text style={styles.muted}>College demonstration. Status changes are saved to the database and shown to the citizen, dispatcher and hospital. No real ambulance is dispatched.</Text>
      </>
    );
  }
}

const styles = StyleSheet.create({
  spread: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  row: { flexDirection: 'row', gap: 10 },
  title: { flex: 1, fontFamily: fonts.bold, fontSize: 15, color: colors.navy },
  body: { fontFamily: fonts.regular, fontSize: 12, lineHeight: 17, color: colors.text },
  muted: { fontFamily: fonts.regular, fontSize: 10, lineHeight: 15, color: colors.textMuted },
  warn: { fontFamily: fonts.semibold, fontSize: 11, color: colors.warning },
  call: { flexDirection: 'row', gap: 8, alignItems: 'center', paddingVertical: 6 },
  callText: { fontFamily: fonts.semibold, fontSize: 12, color: colors.primary },
  hosp: { borderWidth: 1.5, borderColor: colors.border, borderRadius: 14, padding: 12, backgroundColor: colors.surface, gap: 2 },
  hospOn: { borderColor: colors.primary, backgroundColor: colors.lightBlue },
  hospName: { fontFamily: fonts.semibold, fontSize: 13, color: colors.navy },
});
