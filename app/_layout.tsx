import '../global.css';
import 'react-native-url-polyfill/auto';

import { useEffect, useState } from 'react';
import { Platform, Dimensions } from 'react-native';
import { Stack, router, useSegments } from 'expo-router';
import { useUniwind } from 'uniwind';
import { StatusBar } from 'expo-status-bar';
import * as Linking from 'expo-linking';
import * as SplashScreen from 'expo-splash-screen';
import * as ScreenOrientation from 'expo-screen-orientation';
import { useFonts } from 'expo-font';
import {
  Fraunces_400Regular,
  Fraunces_400Regular_Italic,
  Fraunces_600SemiBold,
  Fraunces_700Bold,
} from '@expo-google-fonts/fraunces';
import {
  DMSans_400Regular,
  DMSans_400Regular_Italic,
  DMSans_500Medium,
  DMSans_600SemiBold,
  DMSans_700Bold,
} from '@expo-google-fonts/dm-sans';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { ThemeProvider } from '@/lib/theme';
import { BackerProvider } from '@/lib/backerContext';
import * as purchases from '@/lib/purchases';
import { registerPushToken } from '@/lib/pushTokens';
import { useNotificationDeepLink } from '@/lib/notifications';
import Constants from 'expo-constants';
import * as Sentry from '@sentry/react-native';
import { routeName, useCountUsage } from 'usagecount/react-native';
import { usage } from '@/lib/usage';

// Skip Sentry on simulators/emulators — local dev noise isn't worth tracking
// and screenshot runs hit error paths intentionally. Constants.isDevice is
// false on iOS Simulator / Android Emulator, true on real hardware.
if (Constants.isDevice) {
  Sentry.init({
    dsn: 'https://ec665051bfa92a01b6c78be7ca49b630@o917174.ingest.us.sentry.io/4511239753433088',

    // Adds more context data to events (IP address, cookies, user, etc.)
    // For more information, visit: https://docs.sentry.io/platforms/react-native/data-management/data-collected/
    sendDefaultPii: true,

    // Enable Logs
    enableLogs: true,

    // uncomment the line below to enable Spotlight (https://spotlightjs.com)
    // spotlight: __DEV__,
  });
}

SplashScreen.preventAutoHideAsync();

// Lock phones to portrait; let iPads rotate freely
// Lock phones to portrait; let tablets (iPad / large Android tablets) rotate.
// 600dp is the Material breakpoint for "small tablet and up".
const { width: _w, height: _h } = Dimensions.get('window');
const isPhone =
  (Platform.OS === 'ios' && !Platform.isPad) ||
  (Platform.OS === 'android' && Math.min(_w, _h) < 600);
if (isPhone) {
  ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP);
}

function useHideSplash(fontsLoaded: boolean, authReady: boolean) {
  useEffect(() => {
    if (fontsLoaded && authReady) SplashScreen.hideAsync();
  }, [fontsLoaded, authReady]);
}

function useSetupAuth() {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const [isRecovery, setIsRecovery] = useState(false);

  useEffect(() => {
    purchases.configure();

    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session);
      setReady(true);
      if (session?.user.id) {
        purchases.logIn(session.user.id);
        registerPushToken();
      }
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      setSession(session);
      if (event === 'SIGNED_IN' && session?.user.id) {
        purchases.logIn(session.user.id);
        registerPushToken();
      } else if (event === 'SIGNED_OUT') {
        purchases
          .logOut()
          .catch((e) => Sentry.captureException(e, { tags: { feature: 'rc-logout' } }));
      } else if (event === 'PASSWORD_RECOVERY') {
        setIsRecovery(true);
        router.replace('/(auth)/reset-password');
      } else if (event === 'USER_UPDATED') {
        setIsRecovery(false);
      }
    });

    const linkSub = Linking.addEventListener('url', ({ url }) => {
      handleDeepLink(url);
    });

    Linking.getInitialURL().then((url) => {
      if (url) handleDeepLink(url);
    });

    return () => {
      subscription.unsubscribe();
      linkSub.remove();
    };
  }, []);

  return { session, ready, isRecovery };
}

function useAuthGate(session: Session | null, ready: boolean, isRecovery: boolean) {
  const segments = useSegments();

  useEffect(() => {
    if (!ready || isRecovery) return;

    const inAuth = segments[0] === '(auth)';
    const inPublic =
      segments[0] === 'privacy' ||
      segments[0] === 'support' ||
      segments[0] === 'delete-account' ||
      segments[0] === 'landing'; // public web-only routes, no auth required

    // /landing is web-only marketing — if a mobile user lands there via universal
    // link, kick them to the appropriate in-app destination.
    if (Platform.OS !== 'web' && segments[0] === 'landing') {
      if (session) {
        const onboardingDone = session.user.user_metadata?.onboarding_completed;
        router.replace(onboardingDone ? '/(tabs)' : '/onboarding');
      } else {
        router.replace('/(auth)/sign-in');
      }
      return;
    }

    if (!session && !inAuth && !inPublic) {
      // On web, send unauthed visitors at the root to the marketing page instead
      // of dropping them straight on the sign-in form. Native users always go to
      // sign-in — they're already inside the installed app.
      const atRoot = segments[0] === '(tabs)';
      if (Platform.OS === 'web' && atRoot) {
        router.replace('/landing');
      } else {
        router.replace('/(auth)/sign-in');
      }
    } else if (session && inAuth) {
      const onboardingDone = session.user.user_metadata?.onboarding_completed;
      router.replace(onboardingDone ? '/(tabs)' : '/onboarding');
    }
  }, [session, ready, segments, isRecovery]);
}

function CountUsage({ signedIn }: { signedIn: boolean }) {
  const segments = useSegments();
  // Explore is the tabs' index, so it has no name of its own. Signed out, it's only
  // passed through on the way to sign-in.
  const explore = signedIn && segments[0] === '(tabs)' ? 'explore' : '';
  useCountUsage(usage, routeName(segments) || explore);
  return null;
}

async function handleDeepLink(url: string) {
  // On web, Supabase JS handles URL-based session detection automatically
  // via `detectSessionInUrl`; calling exchangeCodeForSession ourselves
  // consumes the PKCE verifier and races the auto-detection, causing
  // "auth code and code verifier should be non-empty" errors.
  if (Platform.OS === 'web') return;
  // Supabase PKCE flow sends a `code` param — exchange it for a session
  if (url.includes('code=')) {
    const { error } = await supabase.auth.exchangeCodeForSession(url);
    if (error) {
      Sentry.captureException(error, { extra: { context: 'auth_code_exchange' } });
    }
  }
}

export default Sentry.wrap(function RootLayout() {
  const { session, ready, isRecovery } = useSetupAuth();
  const { theme } = useUniwind();

  const [fontsLoaded] = useFonts({
    Fraunces_400Regular,
    Fraunces_400Regular_Italic,
    Fraunces_600SemiBold,
    Fraunces_700Bold,
    DMSans_400Regular,
    DMSans_400Regular_Italic,
    DMSans_500Medium,
    DMSans_600SemiBold,
    DMSans_700Bold,
  });

  useHideSplash(fontsLoaded, ready);
  useAuthGate(session, ready, isRecovery);
  useNotificationDeepLink(ready);

  if (!fontsLoaded || !ready) return null;

  return (
    <ThemeProvider>
      <BackerProvider>
        <ErrorBoundary>
          <CountUsage signedIn={!!session} />
          <StatusBar style={theme === 'dark' ? 'light' : 'dark'} />
          <Stack screenOptions={{ headerShown: false }}>
            <Stack.Screen name="(tabs)" />
            <Stack.Screen name="(auth)" />
            <Stack.Screen name="onboarding" />
            <Stack.Screen name="privacy" />
            <Stack.Screen name="support" />
            <Stack.Screen name="delete-account" />
            <Stack.Screen name="landing" />
            <Stack.Screen name="account/index" />
            <Stack.Screen name="account/change-password" />
            <Stack.Screen name="account/edit-profile" />
            <Stack.Screen name="feature-requests" />
            <Stack.Screen name="backer" />
            <Stack.Screen name="admin" />
            <Stack.Screen name="recipe/new" options={{ presentation: 'modal' }} />
            <Stack.Screen name="user/[id]" />
            <Stack.Screen name="+not-found" />
          </Stack>
        </ErrorBoundary>
      </BackerProvider>
    </ThemeProvider>
  );
});
