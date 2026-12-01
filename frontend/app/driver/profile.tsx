import React from 'react';
import { StyleSheet, Text } from 'react-native';
import { StatusPill } from '@/components/ui';
import { KeyValue, LoadState, OpsPage, Panel } from '@/components/ops';
import { useLoad } from '@/hooks/useLoad';
import { useProfile } from '@/hooks/useProfile';
import { fetchMyDriver } from '@/services/driver';
import { formatRequestTime } from '@/utils/emergency';
import { colors, fonts } from '@/theme';

/** Driver profile: personal details, licence, ambulance and approval status. */
export default function DriverProfile() {
  const { userId, email } = useProfile();
  const { data, status, error, reload } = useLoad(() => fetchMyDriver(userId as string), { enabled: Boolean(userId) });
  return (
    <OpsPage title="Driver profile" back="/driver">
      <LoadState status={status} error={error} onRetry={reload} empty={!data} emptyTitle="No driver record" emptyMessage="You have not been approved as a driver yet.">
        {data ? (
          <Panel>
            <StatusPill label="Verified & approved" tone="success" />
            <KeyValue label="Name" value={data.full_name} />
            <KeyValue label="Mobile" value={data.mobile} />
            <KeyValue label="Email" value={email} />
            <KeyValue label="Driving licence" value={data.licence_number} />
            <KeyValue label="Ambulance" value={data.ambulance_registration} />
            <KeyValue label="Ambulance type" value={data.ambulance_type === 'ALS' ? 'ALS (advanced life support)' : 'BLS (basic life support)'} />
            <KeyValue label="Approved on" value={formatRequestTime(data.approved_at)} />
            <Text style={styles.muted}>Details were checked by an administrator in this demo. This is not a real credential verification.</Text>
          </Panel>
        ) : null}
      </LoadState>
    </OpsPage>
  );
}
const styles = StyleSheet.create({ muted: { fontFamily: fonts.regular, fontSize: 10, lineHeight: 15, color: colors.textMuted } });
