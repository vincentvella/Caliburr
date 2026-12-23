const { getDefaultConfig } = require('expo/metro-config');
const { withDesktopPlatforms } = require('basalt-core/metro-config');

module.exports = withDesktopPlatforms(getDefaultConfig(__dirname));
