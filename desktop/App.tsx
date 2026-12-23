import { useWindow } from 'basalt-core';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { Dashboard } from './src/dashboard';
import { useServer, type Api } from './src/server';
import { SignIn } from './src/sign-in';
import { C, T } from './src/ui';

function useWindowSize() {
  const win = useWindow();
  const sized = useRef(false);
  useEffect(() => {
    if (sized.current || win.bounds.width === 0) return; // sizing before the window exists is ignored
    sized.current = true;
    win.setMinimumSize(900, 560);
    win.setSize(1180, 800);
    win.center();
  }, [win]);
}

/** `undefined` while the saved session is being checked, `null` when signed out. */
function useSession(api: Api) {
  const [email, setEmail] = useState<string | null>();
  useEffect(() => {
    api<{ email: string | null }>('GET', '/session').then(
      (session) => setEmail(session.email),
      () => setEmail(null),
    );
  }, [api]);
  return { email, setEmail };
}

export default function App() {
  useWindowSize();
  const server = useServer();
  if (server.status === 'ready') return <Main api={server.api} />;
  return (
    <View style={styles.center}>
      {server.status === 'starting' ? (
        <ActivityIndicator color={C.accent} />
      ) : (
        <>
          <T>The local server did not start. It needs bun and Claude Code on your PATH.</T>
          <T selectable style={{ color: C.bad }}>
            {server.error}
          </T>
        </>
      )}
    </View>
  );
}

function Main({ api }: { api: Api }) {
  const { email, setEmail } = useSession(api);
  if (email === undefined) return <View style={styles.center} />;
  if (email === null) return <SignIn api={api} onSignedIn={setEmail} />;
  return <Dashboard api={api} email={email} onSignedOut={() => setEmail(null)} />;
}

const styles = StyleSheet.create({
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    padding: 24,
    backgroundColor: C.bg,
  },
});
