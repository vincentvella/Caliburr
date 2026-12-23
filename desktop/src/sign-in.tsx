import { useEffect, useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';

import type { Api } from './server';
import { Button, C, T } from './ui';

type Props = { api: Api; onSignedIn: (email: string) => void };

/** The browser finishes the sign-in with the local server, so ask it until there's a session. */
function useSignIn({ api, onSignedIn }: Props) {
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(async () => {
      const session = await api<{ email: string | null; error: string }>('GET', '/session').catch(
        () => null,
      );
      if (session?.email) onSignedIn(session.email);
      else if (session?.error) {
        setError(session.error);
        setWaiting(false);
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [api, onSignedIn, waiting]);

  async function start(provider: 'google' | 'apple') {
    setError('');
    try {
      const { url } = await api<{ url: string }>('POST', '/session', { provider });
      await Linking.openURL(url);
      setWaiting(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  return { waiting, error, start };
}

export function SignIn(props: Props) {
  const { waiting, error, start } = useSignIn(props);
  return (
    <View style={styles.center}>
      <View style={styles.form}>
        <T style={styles.title}>Caliburr Admin</T>
        <T style={{ color: C.dim }}>
          {waiting ? 'Finish signing in in your browser' : 'Sign in with your admin account'}
        </T>
        <Button title="Continue with Google" onPress={() => start('google')} />
        <Button title="Continue with Apple" onPress={() => start('apple')} />
        {error !== '' && <T style={{ color: C.bad }}>{error}</T>}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: C.bg },
  form: { width: 320, gap: 12 },
  title: { fontSize: 24, lineHeight: 30, fontWeight: '700' },
});
