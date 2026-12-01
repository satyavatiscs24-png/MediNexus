import React, { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { LocateFixed, MapPin, TriangleAlert } from 'lucide-react-native';
import { Button, Input, Screen } from '@/components/ui';
import { AppBar } from '@/components/home/AppBar';
import { useEmergencyDraft } from '@/context/EmergencyDraftContext';
import {
  getCurrentPlace, getPermissionState, LocationError, openSettings, type PermissionState, type Place,
} from '@/services/location';
import { colors, fonts, sizes } from '@/theme';
import { validateAddress } from '@/utils/emergency';

type GpsState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'found'; place: Place }
  | { kind: 'error'; code: LocationError['code'] | 'unknown' };

const ERROR_COPY: Record<string, { title: string; body: string }> = {
  permission_denied: {
    title: 'Location permission was not granted',
    body: 'You can allow it and try again, or type the pickup address below.',
  },
  services_off: {
    title: 'Location services are off',
    body: 'Turn on location on this phone and try again, or type the pickup address below.',
  },
  timeout: {
    title: 'Could not find you in time',
    body: 'Move to an open area and try again, or type the pickup address below.',
  },
  unavailable: {
    title: 'Location is not available right now',
    body: 'Try again, or type the pickup address below.',
  },
  unknown: { title: 'Something went wrong', body: 'Try again, or type the pickup address below.' },
};

/**
 * Pickup location: use the phone's location (with permission handling) or type the address.
 * Not a numbered Figma screen (Figma 12 shows "Pickup location · Edit"); built in the same design system.
 */
export default function PickupLocation() {
  const router = useRouter();
  const { draft, update } = useEmergencyDraft();
  const [gps, setGps] = useState<GpsState>({ kind: 'idle' });
  const [permission, setPermission] = useState<PermissionState>('undetermined');
  const [manual, setManual] = useState(draft.location?.source === 'manual' ? draft.location.address : '');
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    getPermissionState().then(setPermission).catch(() => undefined);
  }, []);

  const findLocation = async () => {
    setGps({ kind: 'loading' });
    try {
      const place = await getCurrentPlace();
      setGps({ kind: 'found', place });
      setPermission('granted');
    } catch (e) {
      setGps({ kind: 'error', code: e instanceof LocationError ? e.code : 'unknown' });
      getPermissionState().then(setPermission).catch(() => undefined);
    }
  };

  const confirmGps = () => {
    if (gps.kind !== 'found') return;
    const { address, latitude, longitude, accuracy } = gps.place;
    update({ location: { source: 'gps', address, latitude, longitude, accuracy } });
    router.back();
  };

  const manualError = touched ? validateAddress(manual) : undefined;
  const saveManual = () => {
    setTouched(true);
    if (validateAddress(manual)) return;
    update({ location: { source: 'manual', address: manual.trim() } });
    router.back();
  };

  const errorCopy = gps.kind === 'error' ? ERROR_COPY[gps.code] : null;
  const showSettings = gps.kind === 'error' && (gps.code === 'services_off' || permission === 'blocked');

  return (
    <Screen padded={false} background={colors.background}>
      <View style={styles.wrap}>
        <AppBar title="Pickup location" backFallback="/emergency/request" />
        <View style={styles.body}>
          {/* Phone location */}
          <View style={styles.card}>
            <View style={styles.cardHead}>
              <View style={styles.tile}>
                <LocateFixed size={20} color={colors.primary} />
              </View>
              <View style={styles.cardCopy}>
                <Text style={styles.cardTitle}>Use my current location</Text>
                <Text style={styles.cardSub}>Read once from your phone. It is not tracked in the background.</Text>
              </View>
            </View>

            {gps.kind === 'found' ? (
              <View style={styles.found} accessibilityLiveRegion="polite">
                <MapPin size={16} color={colors.success} />
                <View style={styles.foundText}>
                  <Text style={styles.foundAddress}>{gps.place.address}</Text>
                  {gps.place.accuracy != null ? (
                    <Text style={styles.foundMeta}>Accurate to about {Math.round(gps.place.accuracy)} m</Text>
                  ) : null}
                </View>
              </View>
            ) : null}

            {errorCopy ? (
              <View style={styles.error} accessibilityLiveRegion="polite">
                <TriangleAlert size={16} color={colors.emergency} />
                <View style={styles.foundText}>
                  <Text style={styles.errorTitle}>{errorCopy.title}</Text>
                  <Text style={styles.foundMeta}>{errorCopy.body}</Text>
                </View>
              </View>
            ) : null}

            {gps.kind === 'found' ? (
              <View style={styles.actions}>
                <Button title="Use this location" onPress={confirmGps} />
                <Button title="Find again" variant="secondary" onPress={findLocation} />
              </View>
            ) : (
              <View style={styles.actions}>
                <Button
                  title={gps.kind === 'error' ? 'Try again' : 'Use my current location'}
                  loading={gps.kind === 'loading'}
                  icon={gps.kind === 'loading' ? undefined : <LocateFixed size={20} color={colors.surface} />}
                  onPress={findLocation}
                />
                {showSettings ? <Button title="Open phone settings" variant="secondary" onPress={() => void openSettings()} /> : null}
              </View>
            )}
            {gps.kind === 'loading' ? (
              <View style={styles.waiting}>
                <ActivityIndicator size="small" color={colors.primary} />
                <Text style={styles.cardSub}>Finding your location…</Text>
              </View>
            ) : null}
          </View>

          <Text style={styles.or}>or</Text>

          {/* Manual entry: always available */}
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Enter the address yourself</Text>
            <Input
              label="Pickup address"
              value={manual}
              onChangeText={setManual}
              onBlur={() => setTouched(true)}
              error={manualError}
              placeholder="House or building, street, area, city"
              multiline
              maxLength={300}
              autoCapitalize="words"
              autoComplete="street-address"
              textContentType="fullStreetAddress"
              leftIcon={<MapPin size={sizes.inputIcon} color={colors.placeholder} />}
            />
            <Button title="Use this address" variant="secondary" onPress={saveManual} />
          </View>
        </View>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  wrap: { width: '100%', maxWidth: 560, alignSelf: 'center' },
  body: { paddingHorizontal: sizes.screenPadding, paddingTop: 4, paddingBottom: 24, gap: 14 },
  card: { backgroundColor: colors.surface, borderRadius: 20, padding: 16, gap: 14 },
  cardHead: { flexDirection: 'row', gap: 12, alignItems: 'center' },
  tile: { width: 40, height: 40, borderRadius: 12, backgroundColor: colors.lightBlue, alignItems: 'center', justifyContent: 'center' },
  cardCopy: { flex: 1, gap: 3 },
  cardTitle: { fontFamily: fonts.bold, fontSize: 14, color: colors.navy },
  cardSub: { fontFamily: fonts.regular, fontSize: 11, lineHeight: 16, color: colors.textMuted },
  found: { flexDirection: 'row', gap: 9, alignItems: 'flex-start', backgroundColor: colors.successTint, borderRadius: 14, padding: 12 },
  foundText: { flex: 1, gap: 3 },
  foundAddress: { fontFamily: fonts.semibold, fontSize: 12, lineHeight: 17, color: colors.navy },
  foundMeta: { fontFamily: fonts.regular, fontSize: 11, lineHeight: 16, color: colors.textMuted },
  error: { flexDirection: 'row', gap: 9, alignItems: 'flex-start', backgroundColor: colors.emergencyTint, borderColor: colors.emergencyBorder, borderWidth: 1, borderRadius: 14, padding: 12 },
  errorTitle: { fontFamily: fonts.bold, fontSize: 12, color: colors.navy },
  actions: { gap: 10 },
  waiting: { flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center' },
  or: { fontFamily: fonts.semibold, fontSize: 11, color: colors.textMuted, textAlign: 'center' },
});
