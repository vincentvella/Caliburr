import { useState } from 'react';
import { Switch, Text, View } from 'react-native';
import { usage } from '@/lib/usage';

/** Hidden in builds that don't count anything. */
export function UsageSetting() {
  const [on, setOn] = useState(() => usage?.isOn() ?? false);
  if (!usage) return null;

  return (
    <View className="flex-row items-center justify-between gap-4 bg-oat-100 dark:bg-ristretto-800 border border-latte-200 dark:border-ristretto-700 rounded-2xl px-4 py-3.5">
      <View className="flex-1">
        <Text className="text-latte-950 dark:text-latte-100 font-medium">
          Share anonymous usage and errors
        </Text>
        <Text className="text-latte-600 dark:text-latte-500 text-xs mt-0.5">
          Which features get used and what goes wrong, never your brews or account.
        </Text>
      </View>
      <Switch
        accessibilityLabel="Share anonymous usage and errors"
        value={on}
        onValueChange={(next) => {
          usage?.setOn(next);
          setOn(next);
        }}
        trackColor={{ true: '#ff9d37' }}
      />
    </View>
  );
}
