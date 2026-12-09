import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, BackHandler, Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { Ambulance, Building2, ClipboardList, MapPin, SearchX, UserRound } from 'lucide-react-native';
import { Button, EmptyState, Screen, StatusPill } from '@/components/ui';
import { AppBar } from '@/components/home/AppBar';
import { DemoNotice } from '@/components/emergency/DemoNotice';
import { TripCard } from '@/components/emergency/TripCard';
import { useToast } from '@/context/ToastContext';
import { cancelRequest, EmergencyError, fetchRequest, type EmergencyRequest } from '@/services/emergency';
import { colors, fonts } from '@/theme';
import { canCancel, formatRequestTime, isActive, sourceLabel, statusInfo, typeLabel } from '@/utils/emergency';

const POLL_MS = 15000;

/**
 * Figma 13 · Request submitted, which doubles as the request status screen (?id=<request id>).
 * `fresh=1` means the person just created the request. The status is read from Supabase, never assumed.
 * Phase 5 has no ambulance assignment or tracking, so an active request says exactly that.
 */
export default function RequestStatus() {
  const router = useRouter();
  const toast = useToast();
  const { id, fresh, hospitalName } = useLocalSearchParams<{ id?: string; fresh?: string; hospitalName?: string }>();
  const justCreated = fresh === '1';

  const [request, setRequest] = useState<EmergencyRequest | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState<EmergencyError | null>(null);
  const [cancelling, setCancelling] = useState(false);

  const load = useCallback(
    async (silent: boolean) => {
      if (!id) return;
      if (!silent) {
        setState('loading');
        setError(null);
      }
      try {
        setRequest(await fetchRequest(id));
        setState('ready');
      } catch (e) {
        if (silent) return; // keep showing the last known status; the next refresh may succeed
        setError(e instanceof EmergencyError ? e : new EmergencyError('unknown', 'Something went wrong. Please try again.'));
        setState('error');
      }
    },
    [id],
  );

  useEffect(() => {
    void load(false);
  }, [load]);

  // Re-read the status every 15 seconds while the request is active.
  const active = request ? isActive(request.status) : false;
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => void load(true), POLL_MS);
    return () => clearInterval(t);
  }, [active, load]);

  // Right after creating a request, Android back goes Home instead of back into the form.
  useFocusEffect(
    useCallback(() => {
      if (!justCreated) return undefined;
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        router.replace('/home');
        return true;
      });
      return () => sub.remove();
    }, [justCreated, router]),
  );

  const confirmCancel = () => {
    if (!request || cancelling) return;
    Alert.alert(
      'Cancel this request?',
      'This demo request will be marked as cancelled. You can create a new one afterwards.',
      [
        { text: 'Keep request', style: 'cancel' },
        {
          text: 'Cancel request',
          style: 'destructive',
          onPress: async () => {
            setCancelling(true);
            try {
              setRequest(await cancelRequest(request.id));
              toast.show('Request cancelled.', 'success');
            } catch (e) {
              toast.show(e instanceof EmergencyError ? e.message : 'Could not cancel the request.', 'error');
              void load(true); // the status may have changed meanwhile
            } finally {
              setCancelling(false);
            }
          },
        },
      ],
    );
  };

  const header = (
    <AppBar title={justCreated ? 'Request submitted' : 'Request status'} backFallback={justCreated ? undefined : '/requests'} horizontalPadding={24} />
  );

  if (!id) {
    return (
      <Screen padded={false} background={colors.surface}>
        {header}
        <View style={styles.pad}>
          <EmptyState
            icon={<SearchX size={40} color={colors.textMuted} />}
            title="No request selected"
            message="Open a request from My Requests to see its status."
            actionLabel="Go to My Requests"
            onAction={() => router.replace('/requests')}
          />
        </View>
      </Screen>
    );
  }

  if (state === 'loading' && !request) {
    return (
      <Screen padded={false} background={colors.surface}>
        {header}
        <View style={[styles.pad, styles.center]} accessibilityLiveRegion="polite">
          <ActivityIndicator size="large" color={colors.primary} />
          <Text style={styles.muted}>Loading request status…</Text>
        </View>
      </Screen>
    );
  }

  if (state === 'error' && !request) {
    return (
      <Screen padded={false} background={colors.surface}>
        {header}
        <View style={styles.pad}>
          <EmptyState
            icon={<SearchX size={40} color={colors.textMuted} />}
            title={error?.code === 'not_found' ? 'Request not found' : 'Could not load the request'}
            message={error?.message ?? 'Something went wrong. Please try again.'}
            actionLabel={error?.code === 'not_found' ? 'Go to My Requests' : 'Try again'}
            onAction={() => (error?.code === 'not_found' ? router.replace('/requests') : void load(false))}
          />
        </View>
      </Screen>
    );
  }

  if (!request) return null;
  const info = statusInfo(request.status);
  const patient = `${request.patient_name}${request.patient_age != null ? `, ${request.patient_age}` : ''}`;

  return (
    <Screen padded={false} background={colors.surface}>
      {header}
      <View style={styles.pad}>
        <View style={styles.hero}>
          <StatusPill label={info.label.toUpperCase()} tone={info.tone} />
          <View style={styles.circle}>
            <Ambulance size={52} color={colors.primary} />
          </View>
          <Text style={styles.headline} accessibilityRole="header">
            {info.headline}
          </Text>
          <Text style={styles.body}>{info.body}</Text>
        </View>

        <View style={styles.card}>
          <Row icon={<MapPin size={18} color={colors.primary} />} title={request.pickup_address} sub={`Pickup · ${sourceLabel(request.location_source)}`} />
          <Row
            icon={<ClipboardList size={18} color={colors.primary} />}
            title={`Request ${request.reference}`}
            sub={`${typeLabel(request.emergency_type)} · Created ${formatRequestTime(request.created_at)}`}
          />
          <Row icon={<UserRound size={18} color={colors.primary} />} title={patient} sub={request.for_self ? 'Requested for themselves' : 'Requested for someone else'} />
          {(request.receiving_hospital_name || request.hospital_name || hospitalName || request.receiving_hospital_id) ? (
            <Row
              icon={<Building2 size={18} color={colors.primary} />}
              title={request.receiving_hospital_name ?? request.hospital_name ?? hospitalName ?? 'Selected Hospital'}
              sub="Selected receiving hospital"
            />
          ) : null}
        </View>

        {isActive(request.status) ? (
          <Text style={styles.next}>
            This is a college demonstration. Drivers and hospitals here are demo accounts, no real ambulance has been dispatched, and no emergency service has been contacted.
          </Text>
        ) : null}

        {request.status !== 'cancelled' ? <TripCard requestId={request.id} requestStatus={request.status} /> : null}

        <DemoNotice />

        <View style={styles.actions}>
          {isActive(request.status) ? (
            justCreated ? (
              <Button title="View My Requests" variant="secondary" onPress={() => router.replace('/requests')} />
            ) : (
              <Button title="Refresh status" variant="secondary" onPress={() => void load(false)} loading={state === 'loading'} />
            )
          ) : request.status === 'cancelled' ? (
            <Button title="Request again" variant="secondary" onPress={() => router.replace('/emergency/type')} />
          ) : (
            <Button title="Back to My Requests" variant="secondary" onPress={() => router.replace('/requests')} />
          )}

          {canCancel(request.status) ? (
            cancelling ? (
              <ActivityIndicator size="small" color={colors.emergency} />
            ) : (
              <Pressable onPress={confirmCancel} accessibilityRole="button" accessibilityLabel="Cancel request" hitSlop={10} style={styles.linkWrap}>
                <Text style={styles.cancel}>Cancel request</Text>
              </Pressable>
            )
          ) : null}
          <Pressable onPress={() => router.replace('/home')} accessibilityRole="button" accessibilityLabel="Back to Home" hitSlop={10} style={styles.linkWrap}>
            <Text style={styles.link}>Back to Home</Text>
          </Pressable>
        </View>
      </View>
    </Screen>
  );
}

function Row({ icon, title, sub }: { icon: React.ReactNode; title: string; sub: string }) {
  return (
    <View style={styles.row}>
      <View style={styles.rowIcon}>{icon}</View>
      <View style={styles.rowText}>
        <Text style={styles.rowTitle}>{title}</Text>
        <Text style={styles.rowSub}>{sub}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  pad: { width: '100%', maxWidth: 560, alignSelf: 'center', paddingHorizontal: 24, paddingBottom: 28, gap: 16 },
  center: { alignItems: 'center', paddingTop: 80 },
  muted: { fontFamily: fonts.regular, fontSize: 12, color: colors.textMuted },
  hero: { alignItems: 'center', gap: 14, paddingTop: 4 },
  circle: { width: 112, height: 112, borderRadius: 56, backgroundColor: colors.lightBlue, alignItems: 'center', justifyContent: 'center' },
  headline: { fontFamily: fonts.bold, fontSize: 22, letterSpacing: -0.6, color: colors.navy, textAlign: 'center' },
  body: { fontFamily: fonts.regular, fontSize: 13, lineHeight: 19.5, color: colors.textMuted, textAlign: 'center' },
  card: { backgroundColor: colors.background, borderRadius: 16, padding: 14, gap: 14 },
  row: { flexDirection: 'row', gap: 12, alignItems: 'center' },
  rowIcon: { width: 36, height: 36, borderRadius: 11, backgroundColor: colors.lightBlue, alignItems: 'center', justifyContent: 'center' },
  rowText: { flex: 1, gap: 3 },
  rowTitle: { fontFamily: fonts.bold, fontSize: 12, lineHeight: 17, color: colors.navy },
  rowSub: { fontFamily: fonts.regular, fontSize: 10, lineHeight: 14, color: colors.textMuted },
  next: { fontFamily: fonts.regular, fontSize: 11, lineHeight: 16.5, color: colors.textMuted, textAlign: 'center' },
  actions: { gap: 12, alignItems: 'stretch' },
  linkWrap: { alignItems: 'center', paddingVertical: 6 },
  cancel: { fontFamily: fonts.bold, fontSize: 13, color: colors.emergency },
  link: { fontFamily: fonts.semibold, fontSize: 12, color: colors.primary },
});
