import React from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { colors, sizes } from '@/theme';

export interface ScreenProps {
  children: React.ReactNode;
  /** Scrollable content (default) or a fixed-height layout. */
  scroll?: boolean;
  /** Apply the 20px Figma side padding (default true). */
  padded?: boolean;
  background?: string;
  /** Use light status-bar icons, for dark backgrounds such as the splash screen. */
  lightStatusBar?: boolean;
  contentStyle?: StyleProp<ViewStyle>;
}

/** Safe-area, keyboard-aware screen wrapper used by every screen. */
export function Screen({
  children,
  scroll = true,
  padded = true,
  background = colors.surface,
  lightStatusBar = false,
  contentStyle,
}: ScreenProps) {
  const inner = [padded && styles.padded, contentStyle];
  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={[styles.flex, { backgroundColor: background }]}>
      <StatusBar style={lightStatusBar ? 'light' : 'dark'} />
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        {scroll ? (
          <ScrollView
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            contentContainerStyle={[styles.grow, inner]}
          >
            {children}
          </ScrollView>
        ) : (
          <View style={[styles.flex, inner]}>{children}</View>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  grow: { flexGrow: 1 },
  padded: { paddingHorizontal: sizes.screenPadding, paddingTop: 16, paddingBottom: 24 },
});
