import '@/i18n';
import React, { useEffect } from 'react';
import { Stack, useRouter, useSegments } from 'expo-router';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Inter_400Regular, Inter_600SemiBold, Inter_700Bold, useFonts } from '@expo-google-fonts/inter';
import { AuthProvider, useAuth } from '@/context/AuthContext';
import { EmergencyDraftProvider } from '@/context/EmergencyDraftContext';
import { RolesProvider, useRoles } from '@/context/RolesContext';
import { ToastProvider } from '@/context/ToastContext';
import { config } from '@/services/config';
import { canOpenSegment, homeRouteForRoles } from '@/utils/roles';

/**
 * Redirects based on sign-in state.
 * - Signed out users can only see the splash, the (auth) screens and /dev; anything else (for example after logging out) goes to Login.
 * - Signed in users are moved out of (auth) to /home.
 * - Role workspaces (/admin, /dispatch, /driver, /hospital) need the matching role from the database; people without it are sent to Home.
 *   After sign-in, people with a workspace role land on that workspace, citizens land on Home. The database enforces access regardless.
 * EXPO_PUBLIC_DEV_BYPASS_AUTH=true disables this gate for previewing screens in development.
 */
function AuthGate({ children }: { children: React.ReactNode }) {
  const { session, loading } = useAuth();
  const { roles, status: rolesStatus } = useRoles();
  const segments = useSegments();
  const router = useRouter();

  useEffect(() => {
    if (loading || config.devBypassAuth) return;
    const routeSegments: readonly string[] = segments;
    const first = routeSegments[0] ?? '';
    const second = routeSegments[1] ?? '';
    const inAuth = first === '(auth)';
    const isPublic = first === '' || first === 'dev';
    // Verifying a code briefly creates a session. These screens must not be interrupted by a jump to Home:
    // the sign-up flow signs out again, and the reset flow needs the session to save the new password.
    const inVerificationFlow = ['verify-mobile', 'verified', 'reset-verify', 'new-password'].includes(second);
    if (!session && !inAuth && !isPublic) router.replace('/login');
    else if (session && inAuth && !inVerificationFlow) {
      if (rolesStatus === 'loading') return; // wait for roles so the right workspace opens
      router.replace(homeRouteForRoles(roles) as never);
    } else if (session && rolesStatus === 'ready' && !canOpenSegment(roles, first)) router.replace('/home');
  }, [session, loading, segments, router, roles, rolesStatus]);

  return <>{children}</>;
}

export default function RootLayout() {
  const [fontsLoaded] = useFonts({ Inter_400Regular, Inter_600SemiBold, Inter_700Bold });
  if (!fontsLoaded) return null;

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <AuthProvider>
          <ToastProvider>
            <RolesProvider>
              <EmergencyDraftProvider>
                <AuthGate>
                  <Stack screenOptions={{ headerShown: false, animation: 'slide_from_right' }} />
                </AuthGate>
              </EmergencyDraftProvider>
            </RolesProvider>
          </ToastProvider>
        </AuthProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
