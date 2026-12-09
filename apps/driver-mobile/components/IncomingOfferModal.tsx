import React from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { Clock, MapPin, Navigation, ShieldAlert, Siren } from 'lucide-react-native';
import type { DriverOffer } from '@lifesaver/shared-types';
import { PrimaryButton } from './PrimaryButton';
import { colors, fonts, fontSizes, radius, spacing } from '@/theme/tokens';

interface IncomingOfferModalProps {
  offer: DriverOffer | null;
  secondsLeft: number;
  busy: boolean;
  onAccept: (offer: DriverOffer) => void;
  onDecline: (offer: DriverOffer) => void;
}

const EMERGENCY_LABELS: Record<string, string> = {
  heart_breathing: 'Cardiac / Breathing Emergency',
  accident_injury: 'Accident / Trauma Emergency',
  pregnancy: 'Maternity / Obstetric Emergency',
  burns_fire: 'Burns / Fire Emergency',
  other_medical: 'Urgent Medical Emergency',
};

/**
 * Figma Screen 4: Incoming Emergency Request 45s offer sheet.
 * Privacy guarantee: shows pickup area, distance, priority & type ONLY — never citizen name/phone until accepted.
 */
export function IncomingOfferModal({
  offer,
  secondsLeft,
  busy,
  onAccept,
  onDecline,
}: IncomingOfferModalProps) {
  if (!offer) return null;

  const formattedClock = `00:${String(Math.max(0, secondsLeft)).padStart(2, '0')}`;
  const isDispatcherOffer = offer.assignment_source === 'dispatcher';

  return (
    <Modal visible transparent animationType="slide" statusBarTranslucent>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.redHeader}>
            <View style={styles.headerRow}>
              <View style={styles.iconCircle}>
                <Siren size={22} color={colors.emergency} />
              </View>
              <View style={styles.headerCopy}>
                <Text style={styles.bannerTitle}>New Emergency Request</Text>
                <Text style={styles.bannerSub}>
                  {isDispatcherOffer ? 'Dispatcher Priority Assignment' : 'Nearby Emergency Alert'} · {offer.reference}
                </Text>
              </View>
              <View style={styles.timerBadge}>
                <Clock size={13} color={colors.emergency} />
                <Text style={styles.timerText}>{formattedClock}</Text>
              </View>
            </View>
          </View>

          <View style={styles.content}>
            <View style={styles.distanceRow}>
              <View style={styles.metricBlock}>
                <Text style={styles.metricMain}>{offer.distance_km.toFixed(1)} km</Text>
                <Text style={styles.metricSub}>Distance to Pickup</Text>
              </View>
              <View style={styles.divider} />
              <View style={styles.metricBlock}>
                <Text style={styles.metricMain}>~ {offer.eta_minutes} min</Text>
                <Text style={styles.metricSub}>Estimated ETA</Text>
              </View>
            </View>

            <View style={styles.metaRow}>
              <View style={styles.priorityPill}>
                <ShieldAlert size={13} color={colors.emergency} />
                <Text style={styles.priorityText}>{offer.priority.toUpperCase()} PRIORITY</Text>
              </View>
              <Text style={styles.typeText}>{EMERGENCY_LABELS[offer.emergency_type] ?? offer.emergency_type}</Text>
            </View>

            <View style={styles.infoBox}>
              <View style={styles.infoLine}>
                <MapPin size={17} color={colors.emergency} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.infoLabel}>Patient Pickup Location</Text>
                  <Text style={styles.infoValue}>{offer.pickup_address}</Text>
                </View>
              </View>
              {offer.suggested_hospital_name ? (
                <View style={styles.infoLine}>
                  <Navigation size={17} color={colors.primary} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.infoLabel}>Assigned Destination</Text>
                    <Text style={styles.infoValue}>{offer.suggested_hospital_name}</Text>
                  </View>
                </View>
              ) : null}
              <Text style={styles.privacyNote}>
                Citizen name and phone number unlock strictly after you accept this request.
              </Text>
            </View>

            <View style={styles.actions}>
              <PrimaryButton
                label="Accept Emergency Request"
                variant="emergency"
                loading={busy}
                onPress={() => onAccept(offer)}
              />
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => onDecline(offer)}
                style={({ pressed }) => [styles.declineBtn, pressed && !busy && { opacity: 0.8 }]}
              >
                <Text style={styles.declineText}>Decline</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(16, 42, 67, 0.56)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    overflow: 'hidden',
  },
  redHeader: {
    backgroundColor: colors.emergency,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.lg,
  },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  iconCircle: {
    width: 42,
    height: 42,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerCopy: { flex: 1 },
  bannerTitle: { fontFamily: fonts.bold, fontSize: fontSizes.cardTitle, color: colors.surface },
  bannerSub: { fontFamily: fonts.regular, fontSize: fontSizes.label, color: '#FFE4E4', marginTop: 2 },
  timerBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radius.pill,
  },
  timerText: { fontFamily: fonts.bold, fontSize: fontSizes.label, color: colors.emergency },
  content: { padding: spacing.xl, gap: spacing.lg },
  distanceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.background,
    borderRadius: radius.card,
    padding: spacing.lg,
  },
  metricBlock: { flex: 1, alignItems: 'center' },
  metricMain: { fontFamily: fonts.bold, fontSize: fontSizes.title, color: colors.navy },
  metricSub: { fontFamily: fonts.regular, fontSize: fontSizes.caption, color: colors.textMuted, marginTop: 2 },
  divider: { width: 1, height: 32, backgroundColor: colors.border },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexWrap: 'wrap' },
  priorityPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.emergencyTint,
    paddingHorizontal: spacing.md,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  priorityText: { fontFamily: fonts.bold, fontSize: fontSizes.caption, color: colors.emergency },
  typeText: { fontFamily: fonts.semibold, fontSize: fontSizes.body, color: colors.text },
  infoBox: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.card,
    padding: spacing.lg,
    gap: spacing.md,
  },
  infoLine: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md },
  infoLabel: { fontFamily: fonts.regular, fontSize: fontSizes.caption, color: colors.textMuted },
  infoValue: { fontFamily: fonts.semibold, fontSize: fontSizes.body, color: colors.text, marginTop: 2 },
  privacyNote: { fontFamily: fonts.regular, fontSize: fontSizes.caption, color: colors.textMuted },
  actions: { gap: spacing.sm },
  declineBtn: {
    height: 48,
    borderRadius: radius.button,
    borderWidth: 1.5,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  declineText: { fontFamily: fonts.bold, fontSize: fontSizes.button, color: colors.text },
});
