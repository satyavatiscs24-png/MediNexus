import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { ArrowLeft } from 'lucide-react-native';
import { colors, fonts } from '@/theme';

/** Figma "App bar": 60px high, 20px side padding, 18px bold navy title, optional back arrow and right action. */
export function AppBar({
  title,
  backFallback,
  right,
  horizontalPadding = 20,
}: {
  title: string;
  /** Shows a back arrow. Goes back in the stack, or to this route when there is nothing to go back to. */
  backFallback?: string;
  right?: React.ReactNode;
  horizontalPadding?: number;
}) {
  const router = useRouter();
  return (
    <View style={[styles.bar, { paddingHorizontal: horizontalPadding }]}>
      {backFallback ? (
        <Pressable
          onPress={() => (router.canGoBack() ? router.back() : router.replace(backFallback as never))}
          accessibilityRole="button"
          accessibilityLabel="Go back"
          style={styles.back}
          hitSlop={8}
        >
          <ArrowLeft size={22} color={colors.navy} />
        </Pressable>
      ) : null}
      <Text style={styles.title} accessibilityRole="header">
        {title}
      </Text>
      {right}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { height: 60, flexDirection: 'row', alignItems: 'center', gap: 12 },
  back: { width: 40, height: 44, justifyContent: 'center' },
  title: { flex: 1, fontFamily: fonts.bold, fontSize: 18, color: colors.navy },
});
