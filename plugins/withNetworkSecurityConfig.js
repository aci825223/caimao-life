const { withAndroidManifest, withDangerousMod } = require('@expo/config-plugins');
const fs = require('fs');
const path = require('path');

/**
 * Android cleartext policy scoped strictly to the hosts that only serve HTTP:
 * 教务 jw.gdcmxy.edu.cn, 图书馆 lib.gdcmxy.edu.cn, and the captive-probe hosts
 * 5.5.5.5 + captive.apple.com (aligned with iOS NSExceptionDomains in app.json).
 * Everything else keeps Android's secure default (cleartext blocked).
 */
const CLEARTEXT_HOSTS = ['jw.gdcmxy.edu.cn', 'lib.gdcmxy.edu.cn', '5.5.5.5', 'captive.apple.com'];

const NETWORK_SECURITY_CONFIG = `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
    <base-config cleartextTrafficPermitted="false" />
${CLEARTEXT_HOSTS.map(
  (host) => `    <domain-config cleartextTrafficPermitted="true">
        <domain includeSubdomains="false">${host}</domain>
    </domain-config>`,
).join('\n')}
</network-security-config>
`;

function withNetworkSecurityManifest(config) {
  return withAndroidManifest(config, (mod) => {
    const application = mod.modResults.manifest.application?.[0];
    if (application) {
      application.$ = application.$ || {};
      application.$['android:networkSecurityConfig'] = '@xml/network_security_config';
    }
    return mod;
  });
}

function withNetworkSecurityFile(config) {
  return withDangerousMod(config, [
    'android',
    async (mod) => {
      const resDir = path.join(mod.modRequest.platformProjectRoot, 'app', 'src', 'main', 'res', 'xml');
      fs.mkdirSync(resDir, { recursive: true });
      fs.writeFileSync(path.join(resDir, 'network_security_config.xml'), NETWORK_SECURITY_CONFIG, 'utf8');
      return mod;
    },
  ]);
}

module.exports = function withNetworkSecurityConfig(config) {
  return withNetworkSecurityFile(withNetworkSecurityManifest(config));
};
