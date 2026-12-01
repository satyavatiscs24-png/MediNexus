import React, { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { ClipboardList, MapPin, TriangleAlert } from 'lucide-react-native';
import { Button, EmptyState, Screen, Segmented, StatusPill } from '@/components/ui';
import { AppBar } from '@/components/home/AppBar';
import { useMyRequests } from '@/hooks/useMyRequests';
import type { EmergencyRequest } from '@/services/emergency';
import { colors, fonts, sizes } from '@/theme';
import { formatRequestTime, splitRequests, statusInfo, typeLabel } from '@/utils/emergency';

type Tab = 'active' | 'past';

/** Figma 20 · My requests (and the "My Requests · Empty" state). Real data from Supabase; only your own rows are visible. */
export default function MyRequests() {
  const router = useRouter();
  const { items, status, error, reload } = useMyRequests();
  const [tab, setTab] = useState<Tab>('active');

  // Refresh when coming back to this tab (for example after creating or cancelling a request).
  const first = useRef(true);
  useFocusEffect(
    useCallback(() => {
      if (first.current) first.current = false;
      else void reload();
    }, [reload]),
  );

  const { active, past } = splitRequests(items);
  const list = tab === 'active' ? active : past;
  const open = (r: EmergencyRequest) => router.push({ pathname: '/emergency/submitted', params: { id: r.id } });

  return (
    <Screen padded={false} background={colors.background}>
      <View style={styles.wrap}>
        <AppBar
          title="My Requests"
          right={
            <Pressable onPress={() => void reload()} accessibilityRole="button" accessibilityLabel="Refresh requests" hitSlop={10}>
              <Text style={styles.link}>Refresh</Text>
            </Pressable>
          }
        />
        <View style={styles.body}>
          <Segmented
            accessibilityLabel="Request filter"
            value={tab}
            onChange={setTab}
            options={[
              { id: 'active', label: `Active${active.length ? ` (${active.length})` : ''}` },
              { id: 'past', label: `Past${past.length ? ` (${past.length})` : ''}` },
            ]}
          />

          {status === 'loading' && items.length === 0 ? (
            <View style={styles.center} accessibilityLiveRegion="polite">
              <ActivityIndicator size="large" color={colors.primary} />
              <Text style={styles.muted}>Loading your requests…</Text>
            </View>
          ) : status === 'error' ? (
            <EmptyState
              icon={<TriangleAlert size={40} color={colors.emergency} />}
              title="Could not load your requests"
              message={error?.message ?? 'Something went wrong. Please try again.'}
              actionLabel="Try again"
              onAction={() => void reload()}
            />
          ) : list.length === 0 ? (
            items.length === 0 ? (
              <EmptyState
                icon={<ClipboardList size={40} color={colors.primary} />}
                title="No requests yet"
                message="Your ambulance requests will appear here. You can explore nearby care in the meantime."
                actionLabel="Explore nearby hospitals"
                onAction={() => router.push('/explore/hospitals')}
              />
            ) : (
              <EmptyState
                icon={<ClipboardList size={40} color={colors.primary} />}
                title={tab === 'active' ? 'No active requests' : 'No past requests'}
                message={tab === 'active' ? 'You have nothing in progress right now.' : 'Completed and cancelled requests will appear here.'}
                actionLabel={tab === 'active' ? 'Request an ambulance' : undefined}
                onAction={() => router.push('/emergency/type')}
              />
            )
          ) : (
            <View style={styles.list}>
              {list.map((r) => (
                <RequestCard key={r.id} r={r} onOpen={() => open(r)} />
              ))}
            </View>
          )}

          <Text style={styles.note}>College demonstration. Requests are saved records only; no ambulance is dispatched.</Text>
        </View>
      </View>
    </Screen>
  );
}

function RequestCard({ r, onOpen }: { r: EmergencyRequest; onOpen: () => void }) {
  const info = statusInfo(r.status);
  return (
    <Pressable
      onPress={onOpen}
      accessibilityRole="button"
      accessibilityLabel={`Request ${r.reference}, ${info.label}. ${r.pickup_address}`}
      style={({ pressed }) => [styles.card, pressed && { opacity: 0.9 }]}
    >
      <View style={styles.cardTop}>
        <Text style={styles.ref}>{r.reference}</Text>
        <StatusPill label={info.label.toUpperCase()} tone={info.tone} />
      </View>
      <Text style={styles.muted}>
        {typeLabel(r.emergency_type)} · {formatRequestTime(r.created_at)}
      </Text>
      <View style={styles.addr}>
        <MapPin size={16} color={colors.primary} />
        <Text style={styles.addrText} numberOfLines={2}>
          {r.pickup_address}
        </Text>
      </View>
      <Button title="View status" variant="secondary" onPress={onOpen} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { width: '100%', maxWidth: 560, alignSelf: 'center' },
  body: { paddingHorizontal: sizes.screenPadding, paddingTop: 4, paddingBottom: 24, gap: 16 },
  link: { fontFamily: fonts.semibold, fontSize: 12, color: colors.primary },
  center: { alignItems: 'center', gap: 10, paddingVertical: 48 },
  muted: { fontFamily: fonts.regular, fontSize: 11, lineHeight: 16, color: colors.textMuted },
  list: { gap: 12 },
  card: { backgroundColor: colors.surface, borderRadius: 20, padding: 16, gap: 10 },
  cardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  ref: { fontFamily: fonts.bold, fontSize: 13, color: colors.navy },
  addr: { flexDirection: 'row', gap: 8, alignItems: 'flex-start' },
  addrText: { flex: 1, fontFamily: fonts.semibold, fontSize: 12, lineHeight: 17, color: colors.text },
  note: { fontFamily: fonts.regular, fontSize: 10, lineHeight: 15, color: colors.textMuted, textAlign: 'center' },
});
