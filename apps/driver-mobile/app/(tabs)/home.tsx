import React from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  Bell,
  ClipboardCheck,
  Lock,
  MapPin,
  Navigation,
  Power,
  RefreshCw,
  Siren,
  TriangleAlert,
} from 'lucide-react-native';
import { IncomingOfferModal } from '@/components/IncomingOfferModal';
import { PrimaryButton } from '@/components/PrimaryButton';
import { SimulationBanner } from '@/components/SimulationBanner';
import { StatusBadge } from '@/components/StatusBadge';
import { TripTelemetryCard } from '@/components/TripTelemetryCard';
import { useDriverAuth } from '@/context/DriverAuthContext';
import { useDriverDuty } from '@/context/DriverDutyContext';
import { DRIVER_ROUTES, routeForTripStatus } from '@/navigation/routes';
import { MIGRATION_008_FEATURES_AVAILABLE } from '@/services/driverDuty';
import { colors, fonts, fontSizes, radius, spacing } from '@/theme/tokens';

/** Screen 3: Driver Home with real Online/Offline duty control, offer feed, 45s Incoming Request modal, and telemetry. */
export default function DriverHomeScreen() {
  const router = useRouter();
  const { snapshot } = useDriverAuth();
  const {
    isOnline,
    togglingOnline,
    syncing,
    respondingOfferId,
    dutyError,
    locationMode,
    offers,
    activeOffer,
    offerSecondsLeft,
    activeTrip,
    usage,
    unreadNotificationsCount,
    clearDutyError,
    refreshDuty,
    setDriverOnline,
    acceptOffer,
    declineOffer,
  } = useDriverDuty();

  const eligible = snapshot?.isEligibleToGoOnline ?? false;
  const driver = snapshot?.driver ?? null;

  const handleToggleOnline = (nextOnline: boolean) => {
    if (!nextOnline && activeTrip) {
      Alert.alert(
        'Active Emergency in Progress',
        'Complete or cancel/reassign your current emergency before going offline.',
      );
      return;
    }
    if (!nextOnline && isOnline) {
      Alert.alert('Go Offline?', 'You will stop receiving new emergency requests until you switch back online.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Go Offline', style: 'destructive', onPress: () => void setDriverOnline(false) },
      ]);
      return;
    }
    void setDriverOnline(nextOnline);
  };

  const handleAccept = async (offer: NonNullable<typeof activeOffer>) => {
    const res = await acceptOffer(offer);
    if (res.ok) {
      router.push(DRIVER_ROUTES.tripAccepted);
    }
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={<RefreshControl refreshing={syncing} onRefresh={() => void refreshDuty()} />}
      >
        <View style={styles.topBar}>
          <View style={styles.driverIdentity}>
            <View style={styles.avatar}>
              <Text style={styles.avatarText}>{(driver?.full_name ?? 'DR').slice(0, 2).toUpperCase()}</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.driverName} numberOfLines={1}>
                {driver?.full_name ?? 'LifeSaver Driver'}
              </Text>
              <Text style={styles.driverSub} numberOfLines={1}>
                {driver ? `${driver.ambulance_registration} · ${driver.ambulance_type}` : 'Pending Driver Verification'}
              </Text>
            </View>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Notifications"
            onPress={() => router.push(DRIVER_ROUTES.notifications)}
            style={styles.bellBtn}
          >
            <Bell size={20} color={colors.navy} />
            {unreadNotificationsCount > 0 ? (
              <View style={styles.bellDot}>
                <Text style={styles.bellCount}>{Math.min(9, unreadNotificationsCount)}</Text>
              </View>
            ) : null}
          </Pressable>
        </View>

        <SimulationBanner mode={locationMode === 'gps' ? 'gps' : 'demo'} />

        {!eligible ? (
          <View style={styles.lockCard}>
            <View style={styles.lockRow}>
              <Lock size={18} color={colors.emergency} />
              <Text style={styles.lockTitle}>Duty Availability Locked</Text>
            </View>
            <StatusBadge state={snapshot?.eligibility ?? 'pending'} />
            <Text style={styles.lockDesc}>
              {snapshot?.reason ?? 'Only verified, non-suspended drivers may go online or accept emergency requests.'}
            </Text>
            <PrimaryButton
              label="View Verification & Eligibility Status"
              variant="emergency"
              onPress={() => router.push(DRIVER_ROUTES.verificationStatus)}
            />
          </View>
        ) : null}

        {eligible && !snapshot?.ambulance && !MIGRATION_008_FEATURES_AVAILABLE ? (
          <View style={styles.infoNote}>
            <Text style={styles.infoNoteText}>
              Running in Migrations 001–007 compatibility mode. Patient handoff & auto-synced ambulance rows unlock when Migration 008 is applied in Supabase.
            </Text>
          </View>
        ) : null}

        {dutyError ? (
          <Pressable onPress={clearDutyError} style={styles.errorBanner}>
            <TriangleAlert size={16} color={colors.emergency} />
            <Text style={styles.errorText}>{dutyError}</Text>
          </Pressable>
        ) : null}

        {/* Interactive Duty Toggle + Metrics Card */}
        <View style={styles.statusCard}>
          <View style={styles.statusHeader}>
            <View style={[styles.statusPill, isOnline && styles.statusPillOnline]}>
              <Power size={14} color={isOnline ? colors.success : colors.warning} />
              <Text style={[styles.statusPillText, isOnline && styles.statusPillTextOnline]}>
                {!eligible ? 'LOCKED UNTIL VERIFIED' : isOnline ? 'ONLINE · RECEIVING OFFERS' : 'OFFLINE'}
              </Text>
            </View>
            {togglingOnline ? (
              <ActivityIndicator size="small" color={colors.surface} />
            ) : (
              <Switch
                accessibilityLabel="Driver online toggle"
                value={isOnline}
                disabled={!eligible || togglingOnline || Boolean(activeTrip)}
                onValueChange={handleToggleOnline}
                trackColor={{ false: '#3E5571', true: colors.success }}
                thumbColor={colors.surface}
              />
            )}
          </View>

          <View style={styles.metricsRow}>
            <View style={styles.metricBox}>
              <Text style={styles.metricLabel}>Today&apos;s Trips</Text>
              <Text style={styles.metricValue}>{usage.todays_trips}</Text>
            </View>
            <View style={styles.metricBox}>
              <Text style={styles.metricLabel}>Earnings</Text>
              <Text style={styles.metricValue}>{usage.earnings_display}</Text>
            </View>
            <View style={styles.metricBox}>
              <Text style={styles.metricLabel}>Completed</Text>
              <Text style={styles.metricValue}>{usage.completed_trips}</Text>
            </View>
          </View>
        </View>

        {/* Active Trip Banner (survives restarts & resumes exact workflow step) */}
        {activeTrip ? (
          <View style={styles.activeTripCard}>
            <View style={styles.activeTop}>
              <View style={styles.activePill}>
                <Siren size={14} color={colors.surface} />
                <Text style={styles.activePillText}>ACTIVE EMERGENCY · {activeTrip.reference}</Text>
              </View>
              <Text style={styles.activeStatus}>{activeTrip.driver_status.replace(/_/g, ' ')}</Text>
            </View>
            <Text style={styles.activeAddr} numberOfLines={2}>
              {activeTrip.pickup_address}
            </Text>
            {activeTrip.hospital_name ? (
              <Text style={styles.activeHosp}>Hospital: {activeTrip.hospital_name}</Text>
            ) : null}
            <PrimaryButton
              label="Resume Active Emergency"
              variant="navy"
              onPress={() => router.push(routeForTripStatus(activeTrip.driver_status))}
            />
          </View>
        ) : null}

        {/* Real GPS vs Clearly Labelled Demo Telemetry Controls */}
        {eligible ? <TripTelemetryCard /> : null}

        {/* Live Nearby & Dispatcher-Assigned Emergency Offers */}
        <View style={styles.sectionCard}>
          <View style={styles.sectionHeader}>
            <View style={styles.sectionTitleWrap}>
              <MapPin size={18} color={colors.emergency} />
              <Text style={styles.sectionTitle}>Incoming Requests ({offers.length})</Text>
            </View>
            <Pressable accessibilityRole="button" onPress={() => void refreshDuty()} style={styles.refreshBtn}>
              <RefreshCw size={15} color={colors.primary} />
              <Text style={styles.refreshText}>Refresh</Text>
            </Pressable>
          </View>

          {!eligible ? (
            <Text style={styles.emptyText}>Verification must be approved before receiving emergency requests.</Text>
          ) : !isOnline ? (
            <Text style={styles.emptyText}>Switch Online above to start receiving nearby and dispatcher-assigned emergencies.</Text>
          ) : activeTrip ? (
            <Text style={styles.emptyText}>Complete your active emergency before accepting another request.</Text>
          ) : offers.length === 0 ? (
            <Text style={styles.emptyText}>
              You are Online. Waiting for new emergency requests from citizens or dispatchers...
            </Text>
          ) : (
            <View style={styles.offerList}>
              {offers.map((offer) => (
                <View key={offer.emergency_id} style={styles.offerRow}>
                  <View style={styles.offerTop}>
                    <Text style={styles.offerRef}>{offer.reference}</Text>
                    <Text style={styles.offerPriority}>{offer.priority.toUpperCase()}</Text>
                  </View>
                  <Text style={styles.offerAddr} numberOfLines={2}>
                    {offer.pickup_address}
                  </Text>
                  <Text style={styles.offerMeta}>
                    {offer.distance_km.toFixed(1)} km · ~{offer.eta_minutes} min ETA ·{' '}
                    {offer.assignment_source === 'dispatcher' ? 'Dispatcher Assigned' : 'Open Pool'}
                  </Text>
                  <View style={styles.offerActions}>
                    <Pressable
                      accessibilityRole="button"
                      disabled={respondingOfferId === offer.emergency_id}
                      onPress={() => void declineOffer(offer)}
                      style={styles.offerDeclineBtn}
                    >
                      <Text style={styles.offerDeclineText}>Decline</Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      disabled={respondingOfferId === offer.emergency_id}
                      onPress={() => void handleAccept(offer)}
                      style={styles.offerAcceptBtn}
                    >
                      <Navigation size={14} color={colors.surface} />
                      <Text style={styles.offerAcceptText}>
                        {respondingOfferId === offer.emergency_id ? 'Claiming...' : 'Accept'}
                      </Text>
                    </Pressable>
                  </View>
                </View>
              ))}
            </View>
          )}
        </View>

        <View style={styles.quickGrid}>
          <Pressable style={styles.quickTile} onPress={() => router.push(DRIVER_ROUTES.vehicleChecklist)}>
            <ClipboardCheck size={20} color={colors.primary} />
            <Text style={styles.quickTitle}>Equipment Checklist</Text>
          </Pressable>
          <Pressable style={styles.quickTile} onPress={() => router.push(DRIVER_ROUTES.vehicleReportIssue)}>
            <TriangleAlert size={20} color={colors.warning} />
            <Text style={styles.quickTitle}>Report Vehicle Issue</Text>
          </Pressable>
        </View>
      </ScrollView>

      <IncomingOfferModal
        offer={activeOffer}
        secondsLeft={offerSecondsLeft}
        busy={Boolean(activeOffer && respondingOfferId === activeOffer.emergency_id)}
        onAccept={(o) => void handleAccept(o)}
        onDecline={(o) => void declineOffer(o)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  scroll: { padding: spacing.xl, gap: spacing.lg },
  topBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md },
  driverIdentity: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, flex: 1 },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    backgroundColor: colors.navy,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontFamily: fonts.bold, fontSize: fontSizes.body, color: colors.surface },
  driverName: { fontFamily: fonts.bold, fontSize: fontSizes.cardTitle, color: colors.text },
  driverSub: { fontFamily: fonts.regular, fontSize: fontSizes.label, color: colors.textMuted },
  bellBtn: {
    width: 42,
    height: 42,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bellDot: {
    position: 'absolute',
    top: 4,
    right: 4,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: colors.emergency,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  bellCount: { fontFamily: fonts.bold, fontSize: 10, color: colors.surface },
  lockCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.emergencyBorder,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  lockRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  lockTitle: { fontFamily: fonts.bold, fontSize: fontSizes.cardTitle, color: colors.emergency },
  lockDesc: { fontFamily: fonts.regular, fontSize: fontSizes.body, color: colors.textMuted, lineHeight: 20 },
  infoNote: {
    backgroundColor: colors.lightBlue,
    borderRadius: radius.card,
    padding: spacing.md,
  },
  infoNoteText: { fontFamily: fonts.regular, fontSize: fontSizes.caption, color: colors.navy, lineHeight: 16 },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.emergencyTint,
    borderColor: colors.emergencyBorder,
    borderWidth: 1,
    borderRadius: radius.card,
    padding: spacing.md,
  },
  errorText: { flex: 1, fontFamily: fonts.semibold, fontSize: fontSizes.label, color: colors.emergency },
  statusCard: {
    backgroundColor: colors.navy,
    borderRadius: radius.card,
    padding: spacing.lg,
    gap: spacing.md,
  },
  statusHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.warningTint,
    paddingHorizontal: spacing.md,
    paddingVertical: 5,
    borderRadius: radius.pill,
  },
  statusPillOnline: { backgroundColor: colors.successTint },
  statusPillText: { fontFamily: fonts.bold, fontSize: fontSizes.caption, color: colors.warning },
  statusPillTextOnline: { color: colors.success },
  metricsRow: { flexDirection: 'row', gap: spacing.sm },
  metricBox: {
    flex: 1,
    backgroundColor: 'rgba(255,255,255,0.1)',
    borderRadius: radius.card,
    padding: spacing.md,
  },
  metricLabel: { fontFamily: fonts.regular, fontSize: fontSizes.caption, color: '#BFD8FF' },
  metricValue: { fontFamily: fonts.bold, fontSize: 20, color: colors.surface, marginTop: 4 },
  activeTripCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.card,
    borderWidth: 1.5,
    borderColor: colors.emergency,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  activeTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  activePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.emergency,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: 4,
  },
  activePillText: { fontFamily: fonts.bold, fontSize: fontSizes.caption, color: colors.surface },
  activeStatus: { fontFamily: fonts.semibold, fontSize: fontSizes.caption, color: colors.navy },
  activeAddr: { fontFamily: fonts.semibold, fontSize: fontSizes.body, color: colors.text },
  activeHosp: { fontFamily: fonts.regular, fontSize: fontSizes.label, color: colors.primary },
  sectionCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.md,
  },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  sectionTitleWrap: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  sectionTitle: { fontFamily: fonts.bold, fontSize: fontSizes.cardTitle, color: colors.text },
  refreshBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: spacing.sm, paddingVertical: 4 },
  refreshText: { fontFamily: fonts.semibold, fontSize: fontSizes.label, color: colors.primary },
  emptyText: { fontFamily: fonts.regular, fontSize: fontSizes.body, color: colors.textMuted, lineHeight: 20 },
  offerList: { gap: spacing.md },
  offerRow: {
    backgroundColor: colors.background,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    gap: 6,
  },
  offerTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  offerRef: { fontFamily: fonts.bold, fontSize: fontSizes.body, color: colors.navy },
  offerPriority: { fontFamily: fonts.bold, fontSize: fontSizes.caption, color: colors.emergency },
  offerAddr: { fontFamily: fonts.semibold, fontSize: fontSizes.body, color: colors.text },
  offerMeta: { fontFamily: fonts.regular, fontSize: fontSizes.label, color: colors.textMuted },
  offerActions: { flexDirection: 'row', gap: spacing.sm, marginTop: 4 },
  offerDeclineBtn: {
    flex: 1,
    height: 40,
    borderRadius: radius.button,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  offerDeclineText: { fontFamily: fonts.bold, fontSize: fontSizes.label, color: colors.text },
  offerAcceptBtn: {
    flex: 1.5,
    height: 40,
    borderRadius: radius.button,
    backgroundColor: colors.emergency,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  offerAcceptText: { fontFamily: fonts.bold, fontSize: fontSizes.label, color: colors.surface },
  quickGrid: { flexDirection: 'row', gap: spacing.md },
  quickTile: {
    flex: 1,
    backgroundColor: colors.surface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  quickTitle: { fontFamily: fonts.semibold, fontSize: fontSizes.body, color: colors.text },
});
