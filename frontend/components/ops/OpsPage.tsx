import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { TriangleAlert } from 'lucide-react-native';
import { Button, EmptyState, Screen } from '@/components/ui';
import { AppBar } from '@/components/home/AppBar';
import { colors, fonts, sizes } from '@/theme';
import type { LoadStatus } from '@/hooks/useLoad';

/** Page shell used by the driver, hospital, dispatcher and admin screens: app bar + padded, width-limited content. */
export function OpsPage({
  title, back, right, children,
}: { title: string; back?: string; right?: React.ReactNode; children: React.ReactNode }) {
  return (
    <Screen padded={false} background={colors.background}>
      <View style={styles.wrap}>
        <AppBar title={title} backFallback={back} right={right} />
        <View style={styles.body}>{children}</View>
      </View>
    </Screen>
  );
}

export function LinkAction({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hitSlop={10}>
      <Text style={styles.link}>{label}</Text>
    </Pressable>
  );
}

/** Loading, error and empty handling in one place. Shows `children` when there is data. */
export function LoadState({
  status, error, onRetry, empty, emptyIcon, emptyTitle, emptyMessage, children, loadingText = 'Loading…',
}: {
  status: LoadStatus;
  error: { message: string } | null;
  onRetry: () => void;
  empty?: boolean;
  emptyIcon?: React.ReactNode;
  emptyTitle?: string;
  emptyMessage?: string;
  loadingText?: string;
  children: React.ReactNode;
}) {
  if (status === 'loading') {
    return (
      <View style={styles.center} accessibilityLiveRegion="polite">
        <ActivityIndicator size="large" color={colors.primary} />
        <Text style={styles.muted}>{loadingText}</Text>
      </View>
    );
  }
  if (status === 'error') {
    return (
      <EmptyState
        icon={<TriangleAlert size={40} color={colors.emergency} />}
        title="Could not load this"
        message={error?.message ?? 'Something went wrong. Please try again.'}
        actionLabel="Try again"
        onAction={onRetry}
      />
    );
  }
  if (empty) return <EmptyState icon={emptyIcon} title={emptyTitle ?? 'Nothing here yet'} message={emptyMessage ?? ''} />;
  return <>{children}</>;
}

export function ErrorBanner({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <View style={styles.error} accessibilityLiveRegion="polite" accessibilityRole="alert">
      <Text style={styles.errorText}>{message}</Text>
      {onRetry ? <LinkAction label="Retry" onPress={onRetry} /> : null}
    </View>
  );
}

export function PermissionDenied({ title, message, onSettings, onRetry }: { title: string; message: string; onSettings?: () => void; onRetry?: () => void }) {
  return (
    <View style={styles.perm} accessibilityRole="alert">
      <Text style={styles.permTitle}>{title}</Text>
      <Text style={styles.permBody}>{message}</Text>
      <View style={styles.permActions}>
        {onRetry ? <Button title="Try again" variant="secondary" onPress={onRetry} style={{ flex: 1 }} /> : null}
        {onSettings ? <Button title="Open settings" variant="secondary" onPress={onSettings} style={{ flex: 1 }} /> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { width: '100%', maxWidth: 560, alignSelf: 'center' },
  body: { paddingHorizontal: sizes.screenPadding, paddingTop: 4, paddingBottom: 32, gap: 14 },
  link: { fontFamily: fonts.semibold, fontSize: 12, color: colors.primary },
  center: { alignItems: 'center', gap: 10, paddingVertical: 48 },
  muted: { fontFamily: fonts.regular, fontSize: 11, lineHeight: 16, color: colors.textMuted },
  error: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: colors.emergencyTint, borderColor: colors.emergencyBorder, borderWidth: 1, borderRadius: 14, padding: 12 },
  errorText: { flex: 1, fontFamily: fonts.regular, fontSize: 12, lineHeight: 17, color: colors.emergency },
  perm: { backgroundColor: colors.warningTint, borderRadius: 14, padding: 14, gap: 8 },
  permTitle: { fontFamily: fonts.bold, fontSize: 13, color: colors.navy },
  permBody: { fontFamily: fonts.regular, fontSize: 12, lineHeight: 17, color: colors.text },
  permActions: { flexDirection: 'row', gap: 8 },
});
