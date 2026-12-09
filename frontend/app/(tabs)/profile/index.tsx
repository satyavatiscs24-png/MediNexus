import React, { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { Bell, ChevronRight, ContactRound, HeartHandshake, LayoutDashboard, LogOut, ShieldCheck, UserRound, UserCog } from 'lucide-react-native';
import { Button, Screen } from '@/components/ui';
import { AppBar } from '@/components/home/AppBar';
import { Avatar } from '@/components/home/Avatar';
import { useEmergencyDraft } from '@/context/EmergencyDraftContext';
import { useRoles } from '@/context/RolesContext';
import { useToast } from '@/context/ToastContext';
import { useProfile } from '@/hooks/useProfile';
import { signOut } from '@/services/auth';
import { colors, fonts, sizes } from '@/theme';
import { initials, maskedPhone, roleLabel } from '@/utils/profile';
import { workspacesFor } from '@/utils/roles';

/** Figma 22 · Profile. Shows the signed-in person's real details from Supabase and logs them out. */
export default function Profile() {
  const router = useRouter();
  const toast = useToast();
  const { reset: resetDraft } = useEmergencyDraft();
  const { fullName, email, phone, roles, status, error, refresh, emailVerified, phoneVerified } = useProfile();
  const { roles: dbRoles } = useRoles();
  const [loggingOut, setLoggingOut] = useState(false);

  // Pick up a name saved on the Personal information screen.
  const first = useRef(true);
  useFocusEffect(
    useCallback(() => {
      if (first.current) first.current = false;
      else refresh();
    }, [refresh]),
  );

  const onLogout = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await signOut();
      resetDraft(); // do not keep one person's request details for the next person
      router.replace('/login');
    } catch {
      toast.show('Could not log out. Please try again.', 'error');
      setLoggingOut(false);
    }
  };

  const workspaces = workspacesFor(dbRoles).map((w) => ({
    title: w.label,
    subtitle: 'Open your workspace',
    icon: <LayoutDashboard size={20} color={colors.primary} />,
    onPress: () => router.push(w.route as never),
  }));

  const rows = [
    ...workspaces,
    {
      title: 'Driver & hospital access',
      subtitle: 'Apply to be a driver or hospital staff',
      icon: <UserCog size={20} color={colors.primary} />,
      onPress: () => router.push('/apply'),
    },
    {
      title: 'Personal information',
      subtitle: `${fullName || 'Add your name'} · ${maskedPhone(phone)}`,
      icon: <UserRound size={20} color={colors.primary} />,
      onPress: () => router.push('/profile/personal'),
    },
    {
      title: 'Emergency contact',
      subtitle: 'Manage prioritized ICE contacts',
      icon: <ContactRound size={20} color={colors.primary} />,
      onPress: () => router.push('/profile/emergency-contacts'),
    },
    {
      title: 'Medical profile (optional)',
      subtitle: 'Blood group, allergies, vitals & notes',
      icon: <HeartHandshake size={20} color={colors.primary} />,
      onPress: () => router.push('/profile/medical' as never),
    },
    {
      title: 'Notification preferences',
      subtitle: 'Trip updates, alerts and reminders',
      icon: <Bell size={20} color={colors.primary} />,
      onPress: () => router.push('/profile/notification-prefs'),
    },
    {
      title: 'Privacy & account',
      subtitle: 'Your data, permissions and account',
      icon: <ShieldCheck size={20} color={colors.primary} />,
      onPress: () => router.push('/profile/privacy'),
    },
    {
      title: 'AI demand & backend insights',
      subtitle: 'Zone demand forecast and analytics demo',
      icon: <LayoutDashboard size={20} color={colors.primary} />,
      onPress: () => router.push('/analytics'),
    },
  ];

  const verified = emailVerified ? 'Email verified' : phoneVerified ? 'Mobile verified' : null;

  return (
    <Screen padded={false} background={colors.background}>
      <View style={styles.wrap}>
        <AppBar title="My profile" />
        <View style={styles.content}>
          {/* Account summary */}
          <View style={styles.account}>
            <Avatar initials={initials(fullName, email)} size={64} />
            <View style={styles.identity}>
              <Text style={styles.name} numberOfLines={1}>
                {fullName || (status === 'loading' ? 'Loading…' : 'Add your name')}
              </Text>
              <Text style={styles.email} numberOfLines={1}>
                {email || 'No email on this account'}
              </Text>
              <View style={styles.pills}>
                {status === 'loading' && !fullName ? <ActivityIndicator size="small" color={colors.primary} /> : null}
                {verified ? (
                  <View style={styles.verified}>
                    <View style={styles.dot} />
                    <Text style={styles.verifiedText}>{verified}</Text>
                  </View>
                ) : null}
                {roles.map((r) => (
                  <View key={r} style={styles.role}>
                    <Text style={styles.roleText}>{roleLabel(r)}</Text>
                  </View>
                ))}
              </View>
            </View>
          </View>

          {status === 'error' ? (
            <View style={styles.error} accessibilityLiveRegion="polite">
              <Text style={styles.errorText}>{error?.message ?? 'Could not load your profile.'}</Text>
              <Pressable onPress={refresh} accessibilityRole="button" accessibilityLabel="Retry loading profile" hitSlop={8}>
                <Text style={styles.retry}>Retry</Text>
              </Pressable>
            </View>
          ) : null}

          {/* Preparedness prompt */}
          <View style={styles.prompt}>
            <View style={styles.promptTitleRow}>
              <HeartHandshake size={20} color={colors.primary} />
              <Text style={styles.promptTitle}>Your care essentials</Text>
            </View>
            <Text style={styles.promptBody}>Keep your contact details up to date so they’re ready when you need them.</Text>
          </View>

          {/* Account settings */}
          <View style={styles.settings}>
            {rows.map((r) => (
              <Pressable
                key={r.title}
                onPress={r.onPress}
                accessibilityRole="button"
                accessibilityLabel={`${r.title}. ${r.subtitle}`}
                style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}
              >
                <View style={styles.iconSurface}>{r.icon}</View>
                <View style={styles.rowText}>
                  <Text style={styles.rowTitle}>{r.title}</Text>
                  <Text style={styles.rowSubtitle}>{r.subtitle}</Text>
                </View>
                <ChevronRight size={17} color={colors.textMuted} />
              </Pressable>
            ))}
          </View>

          <Button
            title="Log out"
            variant="secondary"
            loading={loggingOut}
            icon={<LogOut size={20} color={colors.primary} />}
            onPress={onLogout}
          />

          <Text style={styles.footer}>LifeSaver · Demonstration app v1.0{'\n'}Not a real emergency service</Text>
        </View>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  wrap: { width: '100%', maxWidth: 560, alignSelf: 'center' },
  content: { paddingHorizontal: sizes.screenPadding, paddingTop: 12, paddingBottom: 18, gap: 18 },
  account: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 15,
    backgroundColor: colors.surface,
    borderRadius: 20,
    padding: 18,
  },
  identity: { flex: 1, gap: 7 },
  name: { fontFamily: fonts.regular, fontSize: 20, color: colors.navy },
  email: { fontFamily: fonts.regular, fontSize: 11, color: colors.textMuted },
  pills: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  verified: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.successTint,
    borderRadius: 100,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  dot: { width: 5, height: 5, borderRadius: 3, backgroundColor: colors.success },
  verifiedText: { fontFamily: fonts.bold, fontSize: 10, color: colors.success },
  role: { backgroundColor: colors.lightBlue, borderRadius: 100, paddingHorizontal: 10, paddingVertical: 6 },
  roleText: { fontFamily: fonts.bold, fontSize: 10, color: colors.primary },
  error: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: colors.emergencyTint,
    borderColor: colors.emergencyBorder,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  errorText: { flex: 1, fontFamily: fonts.regular, fontSize: 11, color: colors.navy },
  retry: { fontFamily: fonts.bold, fontSize: 12, color: colors.primary },
  prompt: { backgroundColor: colors.lightBlue, borderRadius: 20, padding: 16, gap: 8 },
  promptTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  promptTitle: { fontFamily: fonts.bold, fontSize: 14, color: colors.navy },
  promptBody: { fontFamily: fonts.regular, fontSize: 12, lineHeight: 18, color: colors.textMuted },
  settings: { backgroundColor: colors.surface, borderRadius: 20, paddingHorizontal: 16 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 13 },
  iconSurface: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: colors.lightBlue,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowText: { flex: 1, gap: 4 },
  rowTitle: { fontFamily: fonts.regular, fontSize: 13, color: colors.text },
  rowSubtitle: { fontFamily: fonts.regular, fontSize: 11, lineHeight: 15.4, color: colors.textMuted },
  footer: { fontFamily: fonts.regular, fontSize: 10, lineHeight: 15, color: colors.textMuted, textAlign: 'center' },
});
