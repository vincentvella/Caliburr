import { PostHog, PostHogPersistedProperty } from 'posthog-react-native';

import { storage } from './storage';
import { clean } from './usageClean';

/**
 * Everything Caliburr counts itself. PostHog's library adds installs, updates, opens and leaving the app.
 * Never a name, note, record id or account: the policy in app/privacy.tsx promises so.
 */
type Events = {
  'recipe added': Record<string, never>;
  'recipe tried': Record<string, never>;
  'recipe upvoted': Record<string, never>;
  'gear added': { kind: 'grinder' | 'machine' };
};

/** Where an error happened. Never an id: these are sent as they are. */
type Tags = { feature: string } & Record<string, string | undefined>;

const SETTING = 'usage';

export function openUsage(key: string | undefined) {
  if (!key) return null;
  let client: PostHog | undefined;
  const isOn = () => storage.getString(SETTING) !== 'off';

  // Made only while sharing is on: even opted out, the library fetches its settings from PostHog.
  function start() {
    client ??= new PostHog(key!, {
      host: process.env.EXPO_PUBLIC_POSTHOG_HOST || 'https://us.i.posthog.com',
      customStorage: {
        getItem: (k) => storage.getString(k) ?? null,
        setItem: (k, v) => storage.set(k, v),
      },
      personProfiles: 'never',
      disableGeoip: true,
      disableSurveys: true,
      disableRemoteFeatureFlags: true,
      before_send: clean,
      errorTracking: {
        autocapture: { uncaughtExceptions: true, unhandledRejections: true, console: [] },
      },
    });
  }
  if (isOn()) start();

  return {
    capture: <E extends keyof Events>(event: E, extra: Events[E]) => client?.capture(event, extra),
    screen: (name: string) => void client?.screen(name),
    error(error: unknown, tags: Tags) {
      const e = (error ?? {}) as {
        message?: unknown;
        code?: unknown;
        context?: { status?: unknown };
      };
      // Supabase returns some errors as plain objects, which carry no stack
      const thrown = error instanceof Error ? error : new Error(String(e.message ?? error));
      const code = e.code ?? e.context?.status;
      client?.captureException(thrown, {
        ...tags,
        ...(/^\w{1,40}$/.test(String(code ?? '')) && { code: String(code) }),
      });
    },
    isOn,
    /** Turning it off forgets the ID, so turning it back on starts as someone new. */
    setOn(on: boolean) {
      if (on === isOn()) return;
      storage.set(SETTING, on ? 'on' : 'off');
      if (on) {
        start();
        client?.optIn();
      } else {
        client?.reset();
        client?.setPersistedProperty(PostHogPersistedProperty.Queue, null); // reset keeps what hasn't been sent yet
        client?.optOut();
      }
    },
  };
}

/** Null without a key. Only production app builds have one (eas.json). */
export const usage = openUsage(process.env.EXPO_PUBLIC_POSTHOG_KEY);

/** Reports an error the app handled itself. */
export const captureError = (error: unknown, tags: Tags) => usage?.error(error, tags);
