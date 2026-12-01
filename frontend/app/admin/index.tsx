import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { ShieldCheck } from 'lucide-react-native';
import { Button, Input, StatusPill } from '@/components/ui';
import { ErrorBanner, KeyValue, LinkAction, LoadState, OpsPage, Panel } from '@/components/ops';
import { useToast } from '@/context/ToastContext';
import { useLoad } from '@/hooks/useLoad';
import { listPendingApplications, reviewApplication, type Application } from '@/services/applications';
import { listHospitals } from '@/services/hospital';
import { mapOpsError } from '@/services/opsErrors';
import { formatRequestTime } from '@/utils/emergency';
import { roleLabel } from '@/utils/profile';
import { colors, fonts } from '@/theme';

/** Admin approvals for driver and hospital staff applications. Roles are granted only by the database function review_role_application. */
export default function AdminHome() {
  const router = useRouter();
  const toast = useToast();
  const apps = useLoad(listPendingApplications, { intervalMs: 20000 });
  const hospitals = useLoad(listHospitals);
  const [busy, setBusy] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState('');
  const hname = (id: string | null) => hospitals.data?.find((h) => h.id === id)?.name ?? '—';
  const list = apps.data ?? [];

  const decide = async (a: Application, approve: boolean) => {
    setFailure('');
    setBusy(a.id);
    try {
      await reviewApplication(a.id, approve, notes[a.id]);
      toast.show(approve ? 'Approved. The role is now active.' : 'Application rejected.', approve ? 'success' : 'info');
      await apps.reload();
    } catch (e) {
      setFailure(mapOpsError(e).message);
      await apps.reload();
    } finally {
      setBusy(null);
    }
  };

  return (
    <OpsPage title="Admin approvals" right={<LinkAction label="Citizen app" onPress={() => router.replace('/home')} />}>
      {failure ? <ErrorBanner message={failure} /> : null}
      <LoadState status={apps.status} error={apps.error} onRetry={apps.reload} empty={list.length === 0}
        emptyIcon={<ShieldCheck size={40} color={colors.primary} />} emptyTitle="No pending applications" emptyMessage="New driver and hospital staff applications appear here.">
        {list.map((a) => (
          <Panel key={a.id}>
            <View style={styles.spread}>
              <Text style={styles.title}>{a.full_name}</Text>
              <StatusPill label={roleLabel(a.requested_role)} tone="info" />
            </View>
            <KeyValue label="Mobile" value={a.mobile} />
            <KeyValue label="Submitted" value={formatRequestTime(a.created_at)} />
            {a.requested_role === 'driver' ? (
              <>
                <KeyValue label="Licence" value={a.licence_number} />
                <KeyValue label="Ambulance" value={`${a.ambulance_registration} · ${a.ambulance_type}`} />
              </>
            ) : (
              <>
                <KeyValue label="Hospital" value={hname(a.hospital_id)} />
                <KeyValue label="Designation" value={a.designation} />
                <KeyValue label="Department" value={a.department} />
              </>
            )}
            <Input label="Note (shown to the applicant)" value={notes[a.id] ?? ''} onChangeText={(v) => setNotes((p) => ({ ...p, [a.id]: v }))} maxLength={300} />
            <View style={styles.actions}>
              <Button title="Reject" variant="secondary" loading={busy === a.id} disabled={busy !== null && busy !== a.id} onPress={() => decide(a, false)} style={{ flex: 1 }} />
              <Button title="Approve" loading={busy === a.id} disabled={busy !== null && busy !== a.id} onPress={() => decide(a, true)} style={{ flex: 1 }} />
            </View>
          </Panel>
        ))}
      </LoadState>
      <Text style={styles.note}>College demonstration. This is a demo approval step, not real credential or licence verification.</Text>
    </OpsPage>
  );
}

const styles = StyleSheet.create({
  spread: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  title: { flex: 1, fontFamily: fonts.bold, fontSize: 14, color: colors.navy },
  actions: { flexDirection: 'row', gap: 10 },
  note: { fontFamily: fonts.regular, fontSize: 10, lineHeight: 15, color: colors.textMuted, textAlign: 'center' },
});
