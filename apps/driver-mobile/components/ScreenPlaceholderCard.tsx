import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { DriverHeader } from './DriverHeader';
import { PrimaryButton } from './PrimaryButton';
import { colors, fonts, fontSizes, radius, spacing } from '@/theme/tokens';

interface ActionLink {
  label: string;
  onPress: () => void;
  variant?: 'emergency' | 'navy' | 'primary' | 'outline';
}

interface ScreenPlaceholderCardProps {
  title: string;
  subtitle: string;
  milestoneLabel: string;
  description: string;
  highlights?: readonly string[];
  showBack?: boolean;
  showBell?: boolean;
  actions?: readonly ActionLink[];
}

export function ScreenPlaceholderCard({
  title,
  subtitle,
  milestoneLabel,
  description,
  highlights = [],
  showBack = true,
  showBell = false,
  actions = [],
}: ScreenPlaceholderCardProps) {
  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <DriverHeader title={title} subtitle={subtitle} showBack={showBack} showBell={showBell} />
        <View style={styles.card}>
          <View style={styles.pill}>
            <Text style={styles.pillText}>{milestoneLabel}</Text>
          </View>
          <Text style={styles.heading}>{title}</Text>
          <Text style={styles.body}>{description}</Text>

          {highlights.length > 0 ? (
            <View style={styles.list}>
              {highlights.map((item) => (
                <View key={item} style={styles.listItem}>
                  <View style={styles.dot} />
                  <Text style={styles.listText}>{item}</Text>
                </View>
              ))}
            </View>
          ) : null}

          {actions.length > 0 ? (
            <View style={styles.actions}>
              {actions.map((act) => (
                <PrimaryButton
                  key={act.label}
                  label={act.label}
                  onPress={act.onPress}
                  variant={act.variant ?? 'primary'}
                />
              ))}
            </View>
          ) : null}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  scroll: { padding: spacing.xl, gap: spacing.lg },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.xl,
    gap: spacing.md,
  },
  pill: {
    alignSelf: 'flex-start',
    backgroundColor: colors.lightBlue,
    paddingHorizontal: spacing.md,
    paddingVertical: 5,
    borderRadius: radius.pill,
  },
  pillText: {
    fontFamily: fonts.semibold,
    fontSize: fontSizes.caption,
    color: colors.primary,
  },
  heading: {
    fontFamily: fonts.bold,
    fontSize: fontSizes.title,
    color: colors.text,
  },
  body: {
    fontFamily: fonts.regular,
    fontSize: fontSizes.body,
    color: colors.textMuted,
    lineHeight: 20,
  },
  list: { gap: spacing.sm, marginTop: spacing.xs },
  listItem: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.emergency, marginTop: 7 },
  listText: { flex: 1, fontFamily: fonts.regular, fontSize: fontSizes.body, color: colors.text, lineHeight: 20 },
  actions: { gap: spacing.sm, marginTop: spacing.md },
});
