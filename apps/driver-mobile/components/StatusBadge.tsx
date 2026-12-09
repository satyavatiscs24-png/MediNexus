import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { DriverEligibilityState } from '@/services/driverRegistration';
import { colors, fonts, fontSizes, radius } from '@/theme/tokens';

const BADGE_STYLES: Record<
  DriverEligibilityState,
  { label: string; bg: string; fg: string }
> = {
  approved: { label: 'Verified & Approved', bg: colors.successTint, fg: colors.success },
  pending: { label: 'Pending Review', bg: colors.warningTint, fg: colors.warning },
  rejected: { label: 'Rejected / Action Needed', bg: colors.emergencyTint, fg: colors.emergency },
  suspended: { label: 'Suspended', bg: colors.emergencyTint, fg: colors.emergencyDark },
  needs_application: { label: 'Registration Required', bg: colors.lightBlue, fg: colors.primary },
};

export function StatusBadge({ state }: { state: DriverEligibilityState }) {
  const cfg = BADGE_STYLES[state];
  return (
    <View style={[styles.badge, { backgroundColor: cfg.bg }]}>
      <Text style={[styles.text, { color: cfg.fg }]}>{cfg.label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    alignSelf: 'flex-start',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: radius.pill,
  },
  text: {
    fontFamily: fonts.bold,
    fontSize: fontSizes.caption,
  },
});
