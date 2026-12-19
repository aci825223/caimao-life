module.exports = function (api) {
  api.cache(true);
  return {
    // babel-preset-expo automatically wires react-native-worklets/plugin
    // when react-native-reanimated (v4) is installed.
    presets: ['babel-preset-expo'],
  };
};
