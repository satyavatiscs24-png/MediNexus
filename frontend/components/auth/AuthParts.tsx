import React from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { useRouter } from 'expo-router';
import { ArrowLeft, Check, CircleCheck, LockKeyhole } from 'lucide-react-native';
import { LifeSaverMark } from '@/components/brand/LifeSaverMark';
import { Screen } from '@/components/ui';
import { colors, fonts, fontSizes, radius } from '@/theme';
import { passwordRules } from '@/utils/validation';

/* ---------- screen frame ---------- */

export function AuthAppBar({ title, onBack }: { title: string; onBack?: () => void }) {
  const router = useRouter();
  const goBack = () => {
    if (onBack) onBack();
    else if (router.canGoBack()) router.back();
    else router.replace('/welcome');
  };
  return (
    <View style={styles.appBar}>
      <Pressable
        onPress={goBack}
        style={styles.back}
        accessibilityRole="button"
        accessibilityLabel="Go back"
        hitSlop={8}
      >
        <ArrowLeft size={22} color={colors.navy} />
      </Pressable>
      <Text style={styles.appBarTitle} accessibilityRole="header">
        {title}
      </Text>
    </View>
  );
}

/** White screen with the 60px app bar used by Figma screens 03, 04, 06-09. */
export function AuthScreen({
  title,
  onBack,
  children,
  bodyStyle,
}: {
  title?: string;
  onBack?: () => void;
  children: React.ReactNode;
  bodyStyle?: StyleProp<ViewStyle>;
}) {
  return (
    <Screen padded={false}>
      {title ? <AuthAppBar title={title} onBack={onBack} /> : null}
      <View style={[styles.body, bodyStyle]}>{children}</View>
    </Screen>
  );
}

/* ---------- headings ---------- */

export function AuthIntro({
  stepLabel,
  title,
  subtitle,
  subtitleSize = fontSizes.body,
  gap = 10,
}: {
  stepLabel?: string;
  title: string;
  subtitle?: string;
  subtitleSize?: number;
  gap?: number;
}) {
  return (
    <View style={{ gap: 16, alignSelf: 'stretch' }}>
      {stepLabel ? (
        <View style={styles.stepRow}>
          <LifeSaverMark size={40} />
          <Text style={styles.stepLabel}>{stepLabel}</Text>
        </View>
      ) : null}
      <View style={{ gap }}>
        <Text style={styles.title} accessibilityRole="header">
          {title}
        </Text>
        {subtitle ? (
          <Text style={[styles.subtitle, { fontSize: subtitleSize, lineHeight: subtitleSize * 1.55 }]}>
            {subtitle}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

/* ---------- small elements ---------- */

export function TextLink({ title, onPress, disabled }: { title: string; onPress?: () => void; disabled?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      hitSlop={8}
      accessibilityRole="link"
      accessibilityState={{ disabled: !!disabled }}
      style={{ alignSelf: 'stretch' }}
    >
      <Text style={[styles.link, disabled && { color: colors.disabledText }]}>{title}</Text>
    </Pressable>
  );
}

export function PrivacyNote({ text }: { text: string }) {
  return (
    <View style={styles.privacy}>
      <LockKeyhole size={13} color={colors.textMuted} />
      <Text style={styles.privacyText}>{text}</Text>
    </View>
  );
}

/** Light-blue rounded panel that holds the large icon on verify / recovery screens. */
export function SymbolPanel({ height, children }: { height: number; children: React.ReactNode }) {
  return <View style={[styles.panel, { height }]}>{children}</View>;
}

/** Green halo + seal used by the success screens (05, 10). */
export function SuccessSeal({ children }: { children: React.ReactNode }) {
  return (
    <View style={styles.halo}>
      <View style={styles.seal}>{children}</View>
    </View>
  );
}

/** Form-level message (for example a failed login). */
export function FormMessage({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <View style={styles.formMessage} accessibilityLiveRegion="polite" accessibilityRole="alert">
      <Text style={styles.formMessageText}>{text}</Text>
    </View>
  );
}

export function Checkbox({
  checked,
  onToggle,
  label,
}: {
  checked: boolean;
  onToggle: () => void;
  label: string;
}) {
  return (
    <Pressable
      onPress={onToggle}
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      accessibilityLabel={label}
      style={styles.checkRow}
    >
      <View style={[styles.checkBox, checked ? styles.checkOn : styles.checkOff]}>
        {checked ? <Check size={14} color={colors.surface} strokeWidth={3} /> : null}
      </View>
      <Text style={styles.checkLabel}>{label}</Text>
    </Pressable>
  );
}

/** The "Password requirements" card from Figma screen 09, driven by what was typed. */
export function PasswordRequirements({ password }: { password: string }) {
  const rules = passwordRules(password);
  const items: { ok: boolean; label: string }[] = [
    { ok: rules.length, label: 'At least 8 characters' },
    { ok: rules.letters, label: 'Uppercase and lowercase letters' },
    { ok: rules.numberOrSymbol, label: 'At least one number or symbol' },
  ];
  const allMet = items.every((i) => i.ok);
  return (
    <View style={[styles.rules, { backgroundColor: allMet ? colors.successTint : colors.background }]}>
      {items.map((i) => (
        <View key={i.label} style={styles.ruleRow} accessibilityLabel={`${i.label}: ${i.ok ? 'met' : 'not met'}`}>
          {i.ok ? (
            <CircleCheck size={16} color={colors.success} />
          ) : (
            <View style={styles.ruleOpen} />
          )}
          <Text style={styles.ruleText}>{i.label}</Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  appBar: { height: 60, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20 },
  back: { width: 40, height: 44, justifyContent: 'center' },
  appBarTitle: { flex: 1, fontFamily: fonts.bold, fontSize: fontSizes.appBar, color: colors.navy },
  body: { flexGrow: 1, padding: 24, gap: 28 },
  stepRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  stepLabel: { fontFamily: fonts.bold, fontSize: 11, letterSpacing: 1.3, color: colors.primary },
  title: {
    fontFamily: fonts.bold,
    fontSize: fontSizes.authTitle,
    lineHeight: fontSizes.authTitle * 1.18,
    letterSpacing: -0.8,
    color: colors.navy,
  },
  subtitle: { fontFamily: fonts.regular, color: colors.textMuted },
  link: { fontFamily: fonts.semibold, fontSize: 13, lineHeight: 19.5, color: colors.primary, textAlign: 'center' },
  privacy: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7 },
  privacyText: { fontFamily: fonts.regular, fontSize: 10, color: colors.textMuted },
  panel: {
    backgroundColor: colors.lightBlue,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'stretch',
    flexDirection: 'row',
  },
  halo: {
    width: 164,
    height: 164,
    borderRadius: 82,
    backgroundColor: colors.successTint,
    alignItems: 'center',
    justifyContent: 'center',
  },
  seal: {
    width: 104,
    height: 104,
    borderRadius: 52,
    backgroundColor: colors.success,
    alignItems: 'center',
    justifyContent: 'center',
  },
  formMessage: {
    backgroundColor: colors.emergencyTint,
    borderColor: colors.emergencyBorder,
    borderWidth: 1,
    borderRadius: radius.input,
    paddingHorizontal: 14,
    paddingVertical: 12,
    alignSelf: 'stretch',
  },
  formMessageText: { fontFamily: fonts.regular, fontSize: 12, lineHeight: 18, color: colors.emergency },
  checkRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, alignSelf: 'stretch' },
  checkBox: { width: 20, height: 20, borderRadius: 5, alignItems: 'center', justifyContent: 'center' },
  checkOn: { backgroundColor: colors.primary },
  checkOff: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  checkLabel: { flex: 1, fontFamily: fonts.regular, fontSize: 11, lineHeight: 16.5, color: colors.textMuted },
  rules: { borderRadius: 16, padding: 16, gap: 10, alignSelf: 'stretch' },
  ruleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  ruleOpen: { width: 16, height: 16, borderRadius: 8, borderWidth: 1.5, borderColor: colors.border },
  ruleText: { fontFamily: fonts.regular, fontSize: 11, color: colors.text },
});
