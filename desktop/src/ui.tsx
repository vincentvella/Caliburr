import { ActivityIndicator, Pressable, StyleSheet, Text, type TextProps } from 'react-native';

// Caliburr's palette, from ../../global.css.
export const C = {
  bg: '#0e0b08', // ristretto-900
  card: '#16100b', // ristretto-800
  border: '#271d14', // ristretto-700
  raised: '#38291d', // ristretto-600
  text: '#f9edde', // latte-100
  dim: '#b8a898', // ristretto-200
  accent: '#ff9d37', // harvest-400
  onAccent: '#411406', // harvest-950
  good: '#c9d9b8', // bloom-200
  bad: '#f87171',
};

export function T({ style, ...props }: TextProps) {
  return <Text {...props} style={[styles.text, style]} />;
}

type ButtonProps = {
  title: string;
  onPress: () => void;
  primary?: boolean;
  disabled?: boolean;
  busy?: boolean;
  label?: string;
};

export function Button({ title, onPress, primary, disabled, busy, label }: ButtonProps) {
  const off = disabled || busy;
  const color = primary ? C.onAccent : C.text;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label ?? title}
      accessibilityState={{ disabled: off }}
      disabled={off}
      onPress={onPress}
      onAccessibilityTap={off ? undefined : onPress} // Basalt: lets VoiceOver activate it
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: primary ? C.accent : C.raised, opacity: off ? 0.5 : pressed ? 0.7 : 1 },
      ]}
    >
      {busy ? (
        <ActivityIndicator size="small" color={color} />
      ) : (
        <T style={[styles.buttonText, { color }]}>{title}</T>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  text: { color: C.text, fontSize: 14, lineHeight: 20 },
  button: {
    borderRadius: 8,
    paddingHorizontal: 14,
    paddingVertical: 7,
    minWidth: 76,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonText: { fontWeight: '600' },
});
