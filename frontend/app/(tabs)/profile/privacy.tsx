import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Globe, KeyRound, Lock, LogOut, MapPin, Settings, ShieldCheck, UserRound } from 'lucide-react-native';
import i18n, { type Language } from '@/i18n';
import { Button, Screen, StatusPill } from '@/components/ui';
import { AppBar } from '@/components/home/AppBar';
import { useEmergencyDraft } from '@/context/EmergencyDraftContext';
import { useToast } from '@/context/ToastContext';
import { useProfile } from '@/hooks/useProfile';
import { syncLanguagePreference } from '@/services/accountExtras';
import { signOut } from '@/services/auth';
import { getPermissionState, openSettings, type PermissionState } from '@/services/location';
import { colors, fonts, radius, sizes } from '@/theme';
import { LANGUAGE_OPTIONS } from '@/utils/accountExtras';
import { roleLabel } from '@/utils/profile';

/**
 * Figma 23 · Privacy & account (Phase 11).
 * Completes the 25th Figma screen: account details & password link, foreground GPS permission status,
 * multi-language selection (en/hi/kn), RLS data transparency notice, and safe sign-out.
 */
export default function PrivacyAccount() {
  const router = useRouter();
  const toast = useToast();
  const { reset: resetDraft } = useEmergencyDraft();
  const { userId, email, roles, emailVerified, phoneVerified } = useProfile();
  const [locPerm, setLocPerm] = useState<PermissionState>('undetermined');
  const [lang, setLang] = useState<Language>((i18n.language as Language) || 'en');
  const [signingOut, setSigningOut] = useState(false);

  const checkLocation = useCallback(async () => {
    try {
      setLocPerm(await getPermissionState());
    } catch {
      setLocPerm('undetermined');
    }
  }, []);

  useEffect(() => {
    void checkLocation();
  }, [checkLocation]);

  const chooseLanguage = async (code: Language) => {
    setLang(code);
    await i18n.changeLanguage(code);
    await syncLanguagePreference(userId, code);
    const matched = LANGUAGE_OPTIONS.find((l) => l.code === code);
    toast.show(`Language set to ${matched?.label ?? code}.`, 'success');
  };

  const handleSignOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await signOut();
      resetDraft();
      router.replace('/login');
    } catch {
      toast.show('Could not log out. Please try again.', 'error');
      setSigningOut(false);
    }
  };

  const permLabel =
    locPerm === 'granted' ? 'FOREGROUND ALLOWED' : locPerm === 'blocked' ? 'BLOCKED IN OS' : 'ASK WHEN NEEDED';
  const permTone = locPerm === 'granted' ? 'success' : locPerm === 'blocked' ? 'warning' : 'info';

  return (
    <Screen padded={false} background={colors.background}>
      <View style={styles.wrap}>
        <AppBar title="Privacy & account" backFallback="/profile" />
        <View style={styles.body}>
          {/* Account security summary */}
          <View style={styles.card}>
            <View style={styles.head}>
              <ShieldCheck size={18} color={colors.primary} />
              <Text style={styles.cardTitle}>Account & Access Security</Text>
            </View>
            <Row label="Signed in account" value={email || 'Guest / Dev Preview'} />
            <Row label="Verification" value={emailVerified ? 'Email verified' : phoneVerified ? 'Mobile verified' : 'Pending'} />
            <Row label="Active roles" value={roles.map(roleLabel).join(', ') || 'Citizen'} />

            <View style={styles.actionLinks}>
              <Pressable onPress={() => router.push('/profile/personal')} style={styles.linkRow} accessibilityRole="button">
                <UserRound size={16} color={colors.primary} />
                <Text style={styles.linkText}>Edit Personal Information</Text>
              </Pressable>
              <Pressable onPress={() => router.push('/forgot-password')} style={styles.linkRow} accessibilityRole="button">
                <KeyRound size={16} color={colors.primary} />
                <Text style={styles.linkText}>Reset Account Password</Text>
              </Pressable>
            </View>
          </View>

          {/* Device Permissions */}
          <View style={styles.card}>
            <View style={styles.head}>
              <MapPin size={18} color={colors.primary} />
              <Text style={styles.cardTitle}>Location Permission</Text>
              <StatusPill label={permLabel} tone={permTone} />
            </View>
            <Text style={styles.muted}>
              LifeSaver requests foreground location only when filling a pickup location, locating nearby hospitals, or sharing driver updates. Background tracking is never enabled.
            </Text>
            <Button
              title="Open Device Settings"
              variant="secondary"
              icon={<Settings size={17} color={colors.primary} />}
              onPress={() => void openSettings()}
            />
          </View>

          {/* Language Preference */}
          <View style={styles.card}>
            <View style={styles.head}>
              <Globe size={18} color={colors.primary} />
              <Text style={styles.cardTitle}>App Language</Text>
            </View>
            <View style={styles.langRow}>
              {LANGUAGE_OPTIONS.map((opt) => {
                const active = opt.code === lang;
                return (
                  <Pressable
                    key={opt.code}
                    onPress={() => void chooseLanguage(opt.code)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    style={[styles.langChip, active && styles.langChipActive]}
                  >
                    <Text style={[styles.langTitle, active && styles.langTitleActive]}>{opt.nativeLabel}</Text>
                    <Text style={[styles.langSub, active && styles.langTitleActive]}>{opt.label}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {/* RLS Data Transparency */}
          <View style={styles.card}>
            <View style={styles.head}>
              <Lock size={18} color={colors.primary} />
              <Text style={styles.cardTitle}>How Your Data Is Protected</Text>
            </View>
            <Text style={styles.muted}>
              Supabase Row Level Security (RLS) restricts profile rows, emergency requests, ICE contacts, and notification preferences to your signed-in account. Role workspaces are guarded both in navigation and at the database level.
            </Text>
          </View>

          <Button
            title="Log out"
            variant="secondary"
            loading={signingOut}
            icon={<LogOut size={19} color={colors.primary} />}
            onPress={() => void handleSignOut()}
          />
        </View>
      </View>
    </Screen>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.kv}>
      <Text style={styles.kvLabel}>{label}</Text>
      <Text style={styles.kvValue} numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1 },
  body: { width: '100%', maxWidth: 560, alignSelf: 'center', paddingHorizontal: sizes.screenPadding, paddingBottom: 28, gap: 14 },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.sosCard,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 10,
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  cardTitle: { flex: 1, fontFamily: fonts.bold, fontSize: 14, color: colors.navy },
  kv: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12, paddingVertical: 2 },
  kvLabel: { fontFamily: fonts.regular, fontSize: 12, color: colors.textMuted },
  kvValue: { flex: 1, textAlign: 'right', fontFamily: fonts.semibold, fontSize: 12, color: colors.navy },
  actionLinks: { marginTop: 4, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 10, gap: 10 },
  linkRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  linkText: { fontFamily: fonts.semibold, fontSize: 13, color: colors.primary },
  muted: { fontFamily: fonts.regular, fontSize: 12, lineHeight: 18, color: colors.textMuted },
  langRow: { flexDirection: 'row', gap: 8 },
  langChip: {
    flex: 1,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.card,
    paddingVertical: 10,
    alignItems: 'center',
    gap: 2,
  },
  langChipActive: { backgroundColor: colors.navy, borderColor: colors.navy },
  langTitle: { fontFamily: fonts.bold, fontSize: 13, color: colors.navy },
  langSub: { fontFamily: fonts.regular, fontSize: 10, color: colors.textMuted },
  langTitleActive: { color: colors.surface },
});
