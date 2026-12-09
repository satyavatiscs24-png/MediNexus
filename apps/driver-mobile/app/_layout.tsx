import React, { useEffect } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { Stack, useRouter, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Inter_400Regular, Inter_600SemiBold, Inter_700Bold, useFonts } from '@expo-google-fonts/inter';
import { DriverAuthProvider, useDriverAuth } from '@/context/DriverAuthContext';
import { DriverDutyProvider } from '@/context/DriverDutyContext';
import { DRIVER_ROUTES } from '@/navigation/routes';
import { colors, fonts, fontSizes } from '@/theme/tokens';

SplashScreen.preventAutoHideAsync().catch(() => {});

function AuthAndEligibilityGate({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const segments = useSegments();
  const { initializing, session, statusLoading, snapshot } = useDriverAuth();

  useEffect(() => {
    if (initializing || statusLoading) return;

    const topSegment = segments[0] ?? '';
    const isAuthOrSplash = topSegment === '' || topSegment === 'index' || topSegment === '(auth)';
    const isOnboarding = topSegment === 'onboarding';
    const isProtectedTripOrVehicle = topSegment === 'trip' || topSegment === 'vehicle';

    if (!session) {
      if (!isAuthOrSplash && topSegment !== 'support') {
        router.replace(DRIVER_ROUTES.login);
      }
      return;
    }

    if (!snapshot) return;

    if (!snapshot.isEligibleToGoOnline) {
      if (isProtectedTripOrVehicle) {
        router.replace(
          snapshot.eligibility === 'needs_application'
            ? DRIVER_ROUTES.onboardingApply
            : DRIVER_ROUTES.verificationStatus,
        );
        return;
      }
      if (isAuthOrSplash) {
        router.replace(
          snapshot.eligibility === 'needs_application'
            ? DRIVER_ROUTES.onboardingApply
            : DRIVER_ROUTES.verificationStatus,
        );
      }
      return;
    }

    if (snapshot.isEligibleToGoOnline && (isAuthOrSplash || isOnboarding)) {
      router.replace(DRIVER_ROUTES.home);
    }
  }, [initializing, router, segments, session, snapshot, statusLoading]);

  if (initializing) {
    return (
      <View style={styles.loadingScreen}>
        <ActivityIndicator size="large" color={colors.emergency} />
        <Text style={styles.loadingText}>Checking Driver session...</Text>
      </View>
    );
  }

  return <>{children}</>;
}

export default function DriverRootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    Inter_400Regular,
    Inter_600SemiBold,
    Inter_700Bold,
  });

  useEffect(() => {
    if (fontsLoaded || fontError) {
      SplashScreen.hideAsync().catch(() => {});
    }
  }, [fontsLoaded, fontError]);

  if (!fontsLoaded && !fontError) {
    return null;
  }

  return (
    <SafeAreaProvider>
      <DriverAuthProvider>
        <DriverDutyProvider>
          <StatusBar style="dark" />
          <AuthAndEligibilityGate>
            <Stack
              screenOptions={{
                headerShown: false,
                contentStyle: { backgroundColor: colors.background },
              }}
            >
              <Stack.Screen name="index" />
              <Stack.Screen name="(auth)" />
              <Stack.Screen name="onboarding" />
              <Stack.Screen name="(tabs)" />
              <Stack.Screen name="trip" />
              <Stack.Screen name="vehicle" />
              <Stack.Screen name="notifications" />
              <Stack.Screen name="settings" />
              <Stack.Screen name="support" />
            </Stack>
          </AuthAndEligibilityGate>
        </DriverDutyProvider>
      </DriverAuthProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  loadingScreen: {
    flex: 1,
    backgroundColor: colors.background,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  loadingText: {
    fontFamily: fonts.semibold,
    fontSize: fontSizes.body,
    color: colors.textMuted,
  },
});
