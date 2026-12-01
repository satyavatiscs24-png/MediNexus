import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { MapPin } from 'lucide-react-native';
import { Button, StatusPill } from '@/components/ui';
import { PermissionDenied, ErrorBanner } from './OpsPage';
import { Panel } from './parts';
import { openSettings } from '@/services/location';
import type { useLocationSharing } from '@/hooks/useLocationSharing';
import { locationLabel, type DriverLocationSource } from '@/utils/trip';
import { colors, fonts } from '@/theme';

/** Driver location controls. Real GPS and the labelled demonstration mode are always visibly different. */
export function LocationCard({
  sharing, saved,
}: {
  sharing: ReturnType<typeof useLocationSharing>;
  saved: { source: DriverLocationSource | null; at: string | null };
}) {
  const label = locationLabel(saved.source, saved.at);
  const { problem, mode } = sharing;
  const permission = problem && (problem.kind === 'denied' || problem.kind === 'blocked' || problem.kind === 'services_off');
  return (
    <Panel>
      <View style={styles.row}>
        <MapPin size={18} color={colors.primary} />
        <Text style={styles.title}>Location sharing</Text>
      </View>
      <StatusPill label={label.text} tone={label.tone} />
      <Text style={styles.body}>
        {mode === 'gps' ? 'Sharing your phone GPS every 20 seconds while the trip is active (foreground only).'
          : mode === 'demo' ? 'Demonstration mode: made-up positions are being sent and are labelled as such. This is not real tracking.'
          : 'Not sharing right now. Choose real GPS, or demonstration mode if GPS cannot be used.'}
      </Text>
      {permission ? (
        <PermissionDenied title={problem.kind === 'services_off' ? 'GPS is off' : 'Location permission needed'} message={problem.message}
          onSettings={() => void openSettings()} onRetry={() => void sharing.start('gps')} />
      ) : problem ? (
        <ErrorBanner message={problem.message} onRetry={() => void sharing.start(mode === 'demo' ? 'demo' : 'gps')} />
      ) : null}
      <View style={styles.actions}>
        {mode === 'gps' ? (
          <Button title="Stop sharing" variant="secondary" onPress={sharing.stop} style={{ flex: 1 }} />
        ) : (
          <Button title="Share real GPS" onPress={() => void sharing.start('gps')} loading={sharing.pending === 'gps'} style={{ flex: 1 }} />
        )}
        {mode === 'demo' ? (
          <Button title="Stop demo" variant="secondary" onPress={sharing.stop} style={{ flex: 1 }} />
        ) : (
          <Button title="Use demo location" variant="secondary" onPress={() => void sharing.start('demo')} loading={sharing.pending === 'demo'} style={{ flex: 1 }} />
        )}
      </View>
    </Panel>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  title: { fontFamily: fonts.bold, fontSize: 14, color: colors.navy },
  body: { fontFamily: fonts.regular, fontSize: 11, lineHeight: 16, color: colors.text },
  actions: { flexDirection: 'row', gap: 10 },
});
