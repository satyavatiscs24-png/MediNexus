import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { MapPin } from 'lucide-react-native';
import { Button, StatusPill } from '@/components/ui';
import { PriorityPill } from './parts';
import { formatRequestTime, typeLabel, type EmergencyType } from '@/utils/emergency';
import { tripLabel, tripTone, type Priority, type TripStatus } from '@/utils/trip';
import { colors, fonts } from '@/theme';

/** One emergency in a list: category, priority, pickup and request time. Contains no patient name or phone. */
export function RequestSummary({
  reference, type, priority, address, at, status, children, onPress,
}: {
  reference: string; type: EmergencyType; priority: Priority; address: string; at: string;
  status?: TripStatus; children?: React.ReactNode; onPress?: () => void;
}) {
  const body = (
    <View style={styles.card}>
      <View style={styles.top}>
        <Text style={styles.ref}>{reference}</Text>
        <View style={styles.pills}>
          <PriorityPill priority={priority} />
          {status ? <StatusPill label={tripLabel(status).toUpperCase()} tone={tripTone(status)} /> : null}
        </View>
      </View>
      <Text style={styles.type}>{typeLabel(type)}</Text>
      <Text style={styles.muted}>Requested {formatRequestTime(at)}</Text>
      <View style={styles.addr}>
        <MapPin size={16} color={colors.primary} />
        <Text style={styles.addrText} numberOfLines={2}>{address}</Text>
      </View>
      {children}
    </View>
  );
  if (!onPress) return body;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${reference}, ${typeLabel(type)}, ${priority} priority`} style={({ pressed }) => pressed && { opacity: 0.9 }}>
      {body}
    </Pressable>
  );
}

export function ActionRow({ children }: { children: React.ReactNode }) {
  return <View style={styles.actions}>{children}</View>;
}
export { Button };

const styles = StyleSheet.create({
  card: { backgroundColor: colors.surface, borderRadius: 20, padding: 16, gap: 8 },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  pills: { flexDirection: 'row', gap: 6, flexShrink: 1, flexWrap: 'wrap', justifyContent: 'flex-end' },
  ref: { fontFamily: fonts.bold, fontSize: 13, color: colors.navy },
  type: { fontFamily: fonts.bold, fontSize: 15, color: colors.text },
  muted: { fontFamily: fonts.regular, fontSize: 11, color: colors.textMuted },
  addr: { flexDirection: 'row', gap: 8, alignItems: 'flex-start' },
  addrText: { flex: 1, fontFamily: fonts.semibold, fontSize: 12, lineHeight: 17, color: colors.text },
  actions: { flexDirection: 'row', gap: 10, marginTop: 4 },
});
