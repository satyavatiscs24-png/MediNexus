import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Ambulance, Building2, ClipboardList } from 'lucide-react-native';
import { Button, StatusPill } from '@/components/ui';
import { LoadState, OpsPage, Panel, SectionTitle, KeyValue } from '@/components/ops';
import { useLoad } from '@/hooks/useLoad';
import { useProfile } from '@/hooks/useProfile';
import { useRoles } from '@/context/RolesContext';
import { listMyApplications } from '@/services/applications';
import { appStatusInfo } from '@/utils/applications';
import { formatRequestTime } from '@/utils/emergency';
import { roleLabel } from '@/utils/profile';
import { colors, fonts } from '@/theme';

/** Apply to become an ambulance driver or hospital staff. Applying grants nothing: an administrator must approve. */
export default function Apply() {
  const router = useRouter();
  const { userId } = useProfile();
  const { roles, refresh } = useRoles();
  const { data, status, error, reload } = useLoad(() => (userId ? listMyApplications(userId) : Promise.resolve([])), { intervalMs: 20000, enabled: Boolean(userId) });
  const apps = data ?? [];
  const pending = (r: string) => apps.some((a) => a.requested_role === r && a.status === 'pending');

  return (
    <OpsPage title="Driver & hospital access" back="/profile">
      <Panel tone="info">
        <Text style={styles.body}>
          Driver and hospital accounts are not created at sign-up. Apply here, and an administrator verifies your details before the role is switched on.
        </Text>
      </Panel>

      <SectionTitle>Apply for a role</SectionTitle>
      <Panel>
        <View style={styles.row}><Ambulance size={20} color={colors.primary} /><Text style={styles.title}>Ambulance driver</Text></View>
        <Text style={styles.body}>Licence, ambulance registration and type (ALS or BLS).</Text>
        {roles.includes('driver') ? <StatusPill label="You are an approved driver" tone="success" />
          : pending('driver') ? <StatusPill label="Application pending" tone="warning" />
          : <Button title="Apply as a driver" variant="secondary" onPress={() => router.push('/apply/driver')} />}
      </Panel>
      <Panel>
        <View style={styles.row}><Building2 size={20} color={colors.primary} /><Text style={styles.title}>Hospital staff</Text></View>
        <Text style={styles.body}>Designation, department and the hospital you work at.</Text>
        {roles.includes('hospital_staff') ? <StatusPill label="You are approved hospital staff" tone="success" />
          : pending('hospital_staff') ? <StatusPill label="Application pending" tone="warning" />
          : <Button title="Apply as hospital staff" variant="secondary" onPress={() => router.push('/apply/hospital')} />}
      </Panel>

      <SectionTitle>Your applications</SectionTitle>
      <LoadState status={status} error={error} onRetry={reload} empty={apps.length === 0}
        emptyIcon={<ClipboardList size={36} color={colors.primary} />} emptyTitle="No applications yet" emptyMessage="Applications you submit appear here with their approval status.">
        {apps.map((a) => {
          const info = appStatusInfo(a.status);
          return (
            <Panel key={a.id}>
              <View style={styles.spread}>
                <Text style={styles.title}>{roleLabel(a.requested_role)}</Text>
                <StatusPill label={info.label} tone={info.tone} />
              </View>
              <KeyValue label="Submitted" value={formatRequestTime(a.created_at)} />
              {a.reviewed_at ? <KeyValue label="Reviewed" value={formatRequestTime(a.reviewed_at)} /> : null}
              {a.review_note ? <KeyValue label="Reviewer note" value={a.review_note} /> : null}
              <Text style={styles.body}>{info.body}</Text>
              {a.status === 'approved' ? <Button title="Refresh my access" variant="secondary" onPress={refresh} /> : null}
            </Panel>
          );
        })}
      </LoadState>
      <Text style={styles.note}>College demonstration. Approval here is a demo process, not real credential verification.</Text>
    </OpsPage>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  spread: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { fontFamily: fonts.bold, fontSize: 14, color: colors.navy },
  body: { fontFamily: fonts.regular, fontSize: 12, lineHeight: 17, color: colors.text },
  note: { fontFamily: fonts.regular, fontSize: 10, lineHeight: 15, color: colors.textMuted, textAlign: 'center' },
});
