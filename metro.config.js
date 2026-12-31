const { withUniwindConfig } = require('uniwind/metro');
const { getPostHogExpoConfig } = require('posthog-react-native/metro');

// Expo's default config, plus the ids that match an error report to its source maps.
const config = getPostHogExpoConfig(__dirname);

module.exports = withUniwindConfig(config, {
  cssEntryFile: './global.css',
  dtsFile: './uniwind-types.d.ts',
});
