import React from 'react';
import { Alert, Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Navigation, Phone, User } from 'lucide-react-native';
import type { DriverTripSummary } from '@lifesaver/shared-types';
import { PrimaryButton } from './PrimaryButton';
import { DRIVER_ROUTES } from '@/navigation/routes';
import { colors, fonts, fontSizes, radius, spacing } from '@/theme/tokens';

export function buildMapsDestinationUrl(
  lat: number | null | undefined,
  lon: number | null | undefined,
  address: string,
  platformOs: string = Platform.OS,
): string {
  const cleanLabel = address.trim() || 'Destination';
  const encodedLabel = encodeURIComponent(cleanLabel);
  if (typeof lat === 'number' && Number.isFinite(lat) && typeof lon === 'number' && Number.isFinite(lon)) {
    if (platformOs === 'ios') {
      return `maps:0,0?q=${encodedLabel}@${lat},${lon}`;
    }
    return `geo:${lat},${lon}?q=${lat},${lon}(${encodedLabel})`;
  }
  return platformOs === 'ios' ? `maps:0,0?q=${encodedLabel}` : `geo:0,0?q=${encodedLabel}`;
}

export function openMapsDestination(lat: number | null | undefined, lon: number | null | undefined, address: string): void {
  const url = buildMapsDestinationUrl(lat, lon, address);
  void Linking.openURL(url).catch(() =>
    Alert.alert('Maps Unavailable', 'No maps application could be opened on this device.'),
  );
}

export function callCitizenPhone(phone: string | null): void {
  if (!phone) return;
  void Linking.openURL(`tel:${phone}`).catch(() =>
    Alert.alert('Dialer Unavailable', `Could not open phone dialer for ${phone}.`),
  );
}

export function MissingTripFallback() {
  const router = useRouter();
  return (
    <View style={styles.emptyCard}>
      <Text style={styles.emptyTitle}>No Active Emergency Assigned</Text>
      <Text style={styles.emptyBody}>
        This trip may have been completed, reassigned, or cancelled by the citizen or dispatcher.
      </Text>
      <PrimaryButton
        label="Back to Driver Home"
        variant="navy"
        onPress={() => router.replace(DRIVER_ROUTES.home)}
      />
    </View>
  );
}

export function PatientContactPanel({ trip }: { trip: DriverTripSummary }) {
  return (
    <View style={styles.card}>
      <View style={styles.topRow}>
        <Text style={styles.ref}>{trip.reference}</Text>
        <Text style={styles.stage}>{trip.driver_status.replace(/_/g, ' ')}</Text>
      </View>

      <View style={styles.row}>
        <User size={16} color={colors.navy} />
        <View style={{ flex: 1 }}>
          <Text style={styles.label}>Patient</Text>
          <Text style={styles.value}>
            {trip.patient_name ?? 'Confirmed Patient'}
            {trip.patient_age ? ` · ${trip.patient_age} yrs` : ''}
          </Text>
        </View>
      </View>

      {trip.notes ? <Text style={styles.notes}>Notes: {trip.notes}</Text> : null}

      <View style={styles.actionRow}>
        <Pressable
          accessibilityRole="button"
          onPress={() => openMapsDestination(trip.latitude, trip.longitude, trip.pickup_address)}
          style={styles.outlineBtn}
        >
          <Navigation size={15} color={colors.primary} />
          <Text style={styles.outlineText}>Open Pickup Maps</Text>
        </Pressable>

        {trip.contact_phone ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => callCitizenPhone(trip.contact_phone)}
            style={styles.callBtn}
          >
            <Phone size={15} color={colors.surface} />
            <Text style={styles.callText}>Call Patient</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  emptyCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.xl,
    gap: spacing.md,
  },
  emptyTitle: { fontFamily: fonts.bold, fontSize: fontSizes.cardTitle, color: colors.navy },
  emptyBody: { fontFamily: fonts.regular, fontSize: fontSizes.body, color: colors.textMuted, lineHeight: 20 },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.md,
  },
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  ref: { fontFamily: fonts.bold, fontSize: fontSizes.body, color: colors.emergency },
  stage: {
    fontFamily: fonts.bold,
    fontSize: fontSizes.caption,
    color: colors.primary,
    backgroundColor: colors.lightBlue,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  label: { fontFamily: fonts.regular, fontSize: fontSizes.caption, color: colors.textMuted },
  value: { fontFamily: fonts.bold, fontSize: fontSizes.body, color: colors.text },
  notes: {
    fontFamily: fonts.regular,
    fontSize: fontSizes.label,
    color: colors.textMuted,
    backgroundColor: colors.background,
    padding: spacing.sm,
    borderRadius: radius.input,
  },
  actionRow: { flexDirection: 'row', gap: spacing.sm },
  outlineBtn: {
    flex: 1,
    height: 42,
    borderRadius: radius.button,
    borderWidth: 1,
    borderColor: colors.border,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  outlineText: { fontFamily: fonts.semibold, fontSize: fontSizes.label, color: colors.primary },
  callBtn: {
    flex: 1,
    height: 42,
    borderRadius: radius.button,
    backgroundColor: colors.navy,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  callText: { fontFamily: fonts.semibold, fontSize: fontSizes.label, color: colors.surface },
});
