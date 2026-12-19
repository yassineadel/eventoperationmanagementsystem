import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';

import { SessionProvider, useSession } from '@/lib/session';
import { SyncProvider } from '@/lib/sync';
import { colors } from '@/lib/theme';

// Keep the splash screen up until we know whether someone is logged in, so the login screen doesn't flash
SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  return (
    <SessionProvider>
      <SyncProvider>
        <SplashScreenController />
        <StatusBar style="light" />
        <RootNavigator />
      </SyncProvider>
    </SessionProvider>
  );
}

function SplashScreenController() {
  const { isLoading } = useSession();
  useEffect(() => {
    if (!isLoading) SplashScreen.hide();
  }, [isLoading]);
  return null;
}

// Stack.Protected guards the screens: when the app signs out (token becomes null) the protected screens
// redirect to the login screen, and once signed in the login screen redirects to the events list.
// Since SDK 58 a failed guard redirects instead of removing the screen, so redirectTo is set explicitly.
function RootNavigator() {
  const { token } = useSession();
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: colors.bg },
        headerTintColor: colors.text,
        contentStyle: { backgroundColor: colors.bg },
        // SDK 58 makes iOS headers transparent by default; the dark gate screens need a solid one
        headerTransparent: false,
      }}>
      <Stack.Protected guard={!token} redirectTo="events">
        <Stack.Screen name="index" options={{ headerShown: false }} />
      </Stack.Protected>
      <Stack.Protected guard={!!token} redirectTo="index">
        <Stack.Screen name="events" options={{ title: 'Your events', headerBackVisible: false }} />
        <Stack.Screen name="scan" options={{ headerShown: false }} />
        <Stack.Screen name="guest-list" options={{ title: 'Guest list' }} />
        <Stack.Screen name="invitations" options={{ title: 'Invitations' }} />
      </Stack.Protected>
    </Stack>
  );
}
