import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Ambulance, Bell, ClipboardList, Hospital, MapPin, MapPinned, Route, Search, Siren } from 'lucide-react-native';
import { Button, Screen } from '@/components/ui';
import { Avatar } from '@/components/home/Avatar';
import { DiscoveryMasonry } from '@/components/home/DiscoveryMasonry';
import { openDiscovery } from '@/components/home/openDiscovery';
import { HOME_DISCOVERY } from '@/constants/sampleContent';
import { useProfile } from '@/hooks/useProfile';
import { colors, fonts, radius, sizes } from '@/theme';
import { greetingFor, initials } from '@/utils/profile';

/**
 * Figma 11 · Home dashboard (also 24 Compact 360x800 and 25 Large 412x915).
 * The three artboards share one layout: columns are flexible and discovery images scale with the screen width.
 */
export default function HomeDashboard() {
  const router = useRouter();
  const { fullName, email, status, error, refresh } = useProfile();

  const quick: { label: string; icon: React.ReactNode; route: string }[] = [
    { label: 'Live Ambulance\nTracking', icon: <MapPinned size={24} color={colors.primary} />, route: '/tracking/live' },
    { label: 'Nearby Hospitals', icon: <Hospital size={24} color={colors.primary} />, route: '/explore/hospitals' },
    { label: 'Emergency\nRequests', icon: <ClipboardList size={24} color={colors.primary} />, route: '/requests' },
    { label: 'Active Trip', icon: <Route size={24} color={colors.primary} />, route: '/tracking/active-trip' },
  ];

  return (
    <Screen padded={false} background={colors.background}>
      <View style={styles.feed}>
        {/* Greeting and account */}
        <View style={styles.greetingRow}>
          <View style={styles.greeting}>
            <View style={styles.location}>
              <MapPin size={12} color={colors.textMuted} />
              <Text style={styles.locationText}>Riverside · Sample location</Text>
            </View>
            <Text style={styles.hello} accessibilityRole="header">
              {greetingFor(fullName)}
            </Text>
          </View>
          <View style={styles.account}>
            <Pressable
              onPress={() => router.push('/profile')}
              accessibilityRole="button"
              accessibilityLabel="Open your profile"
            >
              <Avatar initials={initials(fullName, email)} size={42} />
            </Pressable>
            <Pressable
              onPress={() => router.push('/notifications')}
              accessibilityRole="button"
              accessibilityLabel="Open notifications"
              hitSlop={10}
            >
              <Bell size={20} color={colors.navy} />
            </Pressable>
          </View>
        </View>

        {status === 'error' ? (
          <View style={styles.notice} accessibilityLiveRegion="polite">
            <Text style={styles.noticeText}>{error?.message ?? 'Could not load your profile.'}</Text>
            <Pressable onPress={refresh} accessibilityRole="button" accessibilityLabel="Retry loading profile" hitSlop={8}>
              <Text style={styles.noticeAction}>Retry</Text>
            </Pressable>
          </View>
        ) : null}

        {/* Search: opens Explore with the keyboard ready */}
        <Pressable
          onPress={() => router.push({ pathname: '/explore', params: { focus: '1' } })}
          accessibilityRole="search"
          accessibilityLabel="Search hospitals, guides and more"
          style={styles.search}
        >
          <Search size={20} color={colors.textMuted} />
          <Text style={styles.searchText}>Search hospitals, guides & more</Text>
        </Pressable>

        {/* Emergency SOS card */}
        <View style={styles.sos}>
          <View style={styles.sosIntro}>
            <View style={styles.sosTile}>
              <Siren size={24} color={colors.surface} />
            </View>
            <View style={styles.sosCopy}>
              <Text style={styles.sosTitle}>Need Emergency Help?</Text>
              <Text style={styles.sosHint}>Start with your pickup location.</Text>
            </View>
          </View>
          <Button
            title="Request Ambulance"
            variant="emergency"
            icon={<Ambulance size={20} color={colors.surface} />}
            onPress={() => router.push('/emergency/type')}
          />
        </View>

        {/* Quick access */}
        <View style={styles.quickRow}>
          {quick.map((q) => (
            <Pressable
              key={q.route}
              onPress={() => router.push(q.route as never)}
              accessibilityRole="button"
              accessibilityLabel={q.label.replace('\n', ' ')}
              style={({ pressed }) => [styles.quick, pressed && { opacity: 0.85 }]}
            >
              {q.icon}
              <Text style={styles.quickLabel}>{q.label}</Text>
            </Pressable>
          ))}
        </View>

        {/* Care, closer to you */}
        <View style={styles.heading}>
          <Text style={styles.headingTitle} accessibilityRole="header">
            Care, closer to you
          </Text>
          <Pressable onPress={() => router.push('/explore')} accessibilityRole="button" accessibilityLabel="Explore all" hitSlop={10}>
            <Text style={styles.headingAction}>Explore all</Text>
          </Pressable>
        </View>
        <DiscoveryMasonry
          items={HOME_DISCOVERY}
          keepFigmaColumns
          columnGap={12}
          onOpen={(item) => openDiscovery(router, item)}
        />
        <Text style={styles.sampleNote}>
          Sample content for demonstration. Live hospital information arrives with the hospitals phase.
        </Text>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  feed: {
    width: '100%',
    maxWidth: 560,
    alignSelf: 'center',
    paddingHorizontal: sizes.screenPadding,
    paddingTop: 16,
    paddingBottom: 28,
    gap: 20,
  },
  greetingRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  greeting: { flex: 1, gap: 6 },
  location: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  locationText: { fontFamily: fonts.regular, fontSize: 10, color: colors.textMuted },
  hello: { fontFamily: fonts.regular, fontSize: 21, lineHeight: 25.6, letterSpacing: -0.6, color: colors.navy },
  account: { alignItems: 'center', gap: 8 },
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: colors.emergencyTint,
    borderColor: colors.emergencyBorder,
    borderWidth: 1,
    borderRadius: radius.button,
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginTop: -8,
  },
  noticeText: { flex: 1, fontFamily: fonts.regular, fontSize: 11, color: colors.navy },
  noticeAction: { fontFamily: fonts.bold, fontSize: 12, color: colors.primary },
  search: {
    height: sizes.searchHeight,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radius.input,
  },
  searchText: { fontFamily: fonts.regular, fontSize: 12, color: colors.textMuted },
  sos: {
    backgroundColor: colors.emergencyTint,
    borderColor: colors.emergencyBorder,
    borderWidth: 1,
    borderRadius: radius.sosCard,
    padding: 18,
    gap: 13,
  },
  sosIntro: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  sosTile: {
    width: 42,
    height: 42,
    borderRadius: 14,
    backgroundColor: colors.emergency,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sosCopy: { flex: 1, gap: 5 },
  sosTitle: { fontFamily: fonts.regular, fontSize: 17, color: colors.navy },
  sosHint: { fontFamily: fonts.regular, fontSize: 11, color: colors.textMuted },
  quickRow: { flexDirection: 'row', gap: 8 },
  quick: {
    flex: 1,
    height: 102,
    backgroundColor: colors.surface,
    borderRadius: 16,
    alignItems: 'center',
    paddingHorizontal: 4,
    paddingVertical: 12,
    gap: 10,
  },
  quickLabel: { fontFamily: fonts.regular, fontSize: 9, lineHeight: 12.15, color: colors.text, textAlign: 'center' },
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  headingTitle: { fontFamily: fonts.regular, fontSize: 17, color: colors.navy },
  headingAction: { fontFamily: fonts.regular, fontSize: 11, color: colors.primary },
  sampleNote: { fontFamily: fonts.regular, fontSize: 10, lineHeight: 15, color: colors.textMuted, textAlign: 'center' },
});
