import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { BedDouble, Building2 } from 'lucide-react-native';
import { Button, Segmented, StatusPill } from '@/components/ui';
import { ErrorBanner, LinkAction, LoadState, OpsPage, PatientCard, Panel, SectionTitle, Stat } from '@/components/ops';
import { useLoad } from '@/hooks/useLoad';
import { useProfile } from '@/hooks/useProfile';
import { fetchCapacity, fetchMyStaff, listHospitals, listIncoming } from '@/services/hospital';
import { capacitySourceLabel, isActiveAdmission } from '@/utils/trip';
import { colors, fonts } from '@/theme';

type Tab = 'active' | 'past';

/** Hospital dashboard: incoming ambulances and expected patients, active and completed admissions, capacity summary. */
export default function HospitalHome() {
  const router = useRouter();
  const { userId } = useProfile();
  const [tab, setTab] = useState<Tab>('active');
  const { data, status, error, reload } = useLoad(async () => {
    const staff = await fetchMyStaff(userId as string);
    if (!staff) return { staff: null, hospital: null, capacity: null, patients: [] };
    const [hospitals, capacity, patients] = await Promise.all([listHospitals(), fetchCapacity(staff.hospital_id), listIncoming()]);
    return { staff, hospital: hospitals.find((h) => h.id === staff.hospital_id) ?? null, capacity, patients };
  }, { intervalMs: 8000, enabled: Boolean(userId) });

  const patients = data?.patients ?? [];
  const active = patients.filter(isActiveAdmission);
  const past = patients.filter((p) => !isActiveAdmission(p));
  const incomingCount = active.filter((p) => p.admission_status === 'incoming' || p.admission_status === 'acknowledged').length;
  const list = tab === 'active' ? active : past;
  const cap = data?.capacity;
  const src = cap ? capacitySourceLabel(cap.data_source, cap.updated_at) : null;

  return (
    <OpsPage title="Hospital dashboard" right={<LinkAction label="Citizen app" onPress={() => router.replace('/home')} />}>
      <LoadState status={status} error={error} onRetry={reload} empty={!data?.staff} emptyIcon={<Building2 size={40} color={colors.primary} />}
        emptyTitle="No approved hospital staff record" emptyMessage="Apply from Profile > Driver & hospital access, then wait for an administrator to approve.">
        {data?.staff ? (
          <>
            {error ? <ErrorBanner message="Could not refresh. Showing the last data." onRetry={reload} /> : null}
            <Panel>
              <View style={styles.spread}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.name}>{data.hospital?.name ?? 'Your hospital'}</Text>
                  <Text style={styles.muted}>{data.hospital?.address}</Text>
                </View>
                <StatusPill label="APPROVED" tone="success" />
              </View>
              <Text style={styles.muted}>{data.staff.full_name} · {data.staff.designation}{data.staff.department ? `, ${data.staff.department}` : ''}</Text>
              {data.hospital?.is_demo ? <StatusPill label="Demonstration hospital · not a real facility" tone="warning" /> : null}
            </Panel>

            <View style={styles.stats}>
              <Stat value={incomingCount} label="Incoming" />
              <Stat value={active.length} label="Active" />
              <Stat value={past.filter((p) => p.admission_status === 'completed').length} label="Completed" />
            </View>

            <SectionTitle>Bed capacity</SectionTitle>
            <Panel>
              {cap && cap.updated_at ? (
                <View style={styles.beds}>
                  <Stat value={`${cap.general_available}/${cap.general_total}`} label="General" />
                  <Stat value={`${cap.emergency_available}/${cap.emergency_total}`} label="Emergency" />
                  <Stat value={`${cap.icu_available}/${cap.icu_total}`} label="ICU" />
                </View>
              ) : (
                <View style={styles.spread}><BedDouble size={22} color={colors.primary} /><Text style={[styles.muted, { flex: 1, marginLeft: 10 }]}>No capacity entered yet. Nothing is shown as available until staff enter figures.</Text></View>
              )}
              {cap?.updated_at ? <Text style={styles.muted}>Trauma facilities: {cap.trauma_available ? `available${cap.trauma_notes ? ` · ${cap.trauma_notes}` : ''}` : 'not available'}</Text> : null}
              {src ? <StatusPill label={src.text} tone={src.tone} /> : null}
              <Button title="Update capacity" variant="secondary" onPress={() => router.push('/hospital/capacity')} />
            </Panel>

            <SectionTitle>Patients</SectionTitle>
            <Segmented accessibilityLabel="Patient filter" value={tab} onChange={setTab}
              options={[{ id: 'active', label: `Active (${active.length})` }, { id: 'past', label: `Past (${past.length})` }]} />
            {list.length === 0 ? (
              <Panel><Text style={styles.muted}>{tab === 'active' ? 'No incoming or active patients. You are notified here when an ambulance is heading to this hospital.' : 'Completed and cancelled emergencies will appear here.'}</Text></Panel>
            ) : (
              list.map((p) => <PatientCard key={p.trip_id} p={p} onPress={() => router.push({ pathname: '/hospital/patient/[id]', params: { id: p.trip_id } })} />)
            )}
            <Text style={styles.note}>College demonstration. Patient records here are demo requests, not real patients.</Text>
          </>
        ) : null}
      </LoadState>
    </OpsPage>
  );
}

const styles = StyleSheet.create({
  spread: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  name: { fontFamily: fonts.bold, fontSize: 15, color: colors.navy },
  muted: { fontFamily: fonts.regular, fontSize: 11, lineHeight: 16, color: colors.textMuted },
  stats: { flexDirection: 'row', gap: 10 },
  beds: { flexDirection: 'row', gap: 10 },
  note: { fontFamily: fonts.regular, fontSize: 10, lineHeight: 15, color: colors.textMuted, textAlign: 'center' },
});
