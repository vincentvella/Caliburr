import Constants from 'expo-constants';
import { randomUUID } from 'expo-crypto';
import { Platform } from 'react-native';
import { openCounts } from 'usagecount';

import { storage } from './storage';

/** Everything Caliburr counts. Never a name, note, record id or account: the policy in app/privacy.tsx promises so. */
type Events = {
  'recipe added': Record<string, never>;
  'recipe tried': Record<string, never>;
  'recipe upvoted': Record<string, never>;
  'gear added': { kind: 'grinder' | 'machine' };
};

/** Null without a key. Only production app builds have one (eas.json), so the website isn't counted. */
export const usage = openCounts<Events>({
  app: 'caliburr',
  key: process.env.EXPO_PUBLIC_POSTHOG_KEY,
  host: process.env.EXPO_PUBLIC_POSTHOG_HOST,
  version: Constants.expoConfig?.version ?? '',
  properties: {
    platform: Platform.OS,
    $os_version: String(Platform.Version),
    $device_type: Platform.OS === 'ios' && Platform.isPad ? 'Tablet' : 'Mobile',
  },
  store: { get: () => storage.getString('usage'), set: (value) => storage.set('usage', value) },
  randomUUID,
});
