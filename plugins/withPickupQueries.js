const { withAndroidManifest } = require('@expo/config-plugins');

/**
 * Android 11+ package visibility: declare the Taobao / Cainiao / Pinduoduo
 * URL schemes (and packages) in <queries> so expo-linking canOpenURL() can see
 * whether the pickup apps are installed. Pure manifest metadata, no permissions.
 */
const PICKUP_SCHEMES = ['taobao', 'cainiao', 'pinduoduo', 'weixin'];
const PICKUP_PACKAGES = [
  'com.taobao.taobao',
  'com.taobao.cainiao',
  'com.xunmeng.pinduoduo',
  'com.tencent.mm',
];

module.exports = function withPickupQueries(config) {
  return withAndroidManifest(config, (mod) => {
    const manifest = mod.modResults.manifest;
    if (!Array.isArray(manifest.queries)) manifest.queries = [];
    let queries = manifest.queries[0];
    if (!queries || Array.isArray(queries) || typeof queries !== 'object') {
      queries = {};
      manifest.queries.unshift(queries);
    }
    if (!Array.isArray(queries.intent)) queries.intent = [];
    if (!Array.isArray(queries.package)) queries.package = [];

    for (const scheme of PICKUP_SCHEMES) {
      const exists = queries.intent.some((intent) =>
        (intent.data || []).some((data) => data?.$?.['android:scheme'] === scheme),
      );
      if (!exists) {
        queries.intent.push({
          action: [{ $: { 'android:name': 'android.intent.action.VIEW' } }],
          data: [{ $: { 'android:scheme': scheme } }],
        });
      }
    }
    for (const pkg of PICKUP_PACKAGES) {
      const exists = queries.package.some((item) => item?.$?.['android:name'] === pkg);
      if (!exists) queries.package.push({ $: { 'android:name': pkg } });
    }
    return mod;
  });
};
