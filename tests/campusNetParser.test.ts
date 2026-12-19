import { describe, expect, it } from 'vitest';
import {
  buildPortalQueryString,
  classifyCaptiveProbe,
  extractPortalCandidateFromBody,
  isPortalOriginTrusted,
  normalizeMac,
  normalizePortalOrigin,
  parseCaptivePortalLocation,
} from '@/utils/campusNetParser';

const LEMON_URL =
  'http://10.200.1.2:8080/eportal/index.jsp?wlanuserip=10.12.34.56&wlanacname=BRAS-QY-01&wlanacip=10.200.0.1&mac=aa%3Abb%3Acc%3Add%3Aee%3Aff&vlan=1234&ssid=CMCC-EDU&usermac=AA-BB-CC-DD-EE-FF';

describe('parseCaptivePortalLocation', () => {
  it('extracts portal URL, IP, MAC, VLAN and BRAS info from a 302 Location', () => {
    const portal = parseCaptivePortalLocation(LEMON_URL);
    expect(portal).not.toBeNull();
    expect(portal!.portalUrl).toBe(LEMON_URL);
    expect(portal!.origin).toBe('http://10.200.1.2:8080');
    expect(portal!.host).toBe('10.200.1.2');
    expect(portal!.userIp).toBe('10.12.34.56');
    expect(portal!.mac).toBe('AA-BB-CC-DD-EE-FF');
    expect(portal!.vlan).toBe('1234');
    expect(portal!.brasIp).toBe('10.200.0.1');
    expect(portal!.brasName).toBe('BRAS-QY-01');
    expect(portal!.ssid).toBe('CMCC-EDU');
    expect(portal!.params.wlanuserip).toBe('10.12.34.56');
  });

  it('supports alternative parameter aliases (userip / usermac / vlanid / nasip)', () => {
    const url =
      'http://portal.lemon.local/auth.html?userip=172.16.8.9&usermac=AABB.CCDD.EEFF&vlanid=88&nasip=172.16.0.1&nasname=NAS-3F&essid=Lemon-WiFi';
    const portal = parseCaptivePortalLocation(url);
    expect(portal).toMatchObject({
      origin: 'http://portal.lemon.local',
      userIp: '172.16.8.9',
      mac: 'AA-BB-CC-DD-EE-FF',
      vlan: '88',
      brasIp: '172.16.0.1',
      brasName: 'NAS-3F',
      ssid: 'Lemon-WiFi',
    });
  });

  it('returns null for success URLs, non-http schemes and garbage', () => {
    expect(parseCaptivePortalLocation('http://captive.apple.com/hotspot-detect.html')).toBeNull();
    expect(parseCaptivePortalLocation('http://www.apple.com/library/test/success.html')).toBeNull();
    expect(parseCaptivePortalLocation('https://connectivitycheck.gstatic.com/generate_204')).toBeNull();
    expect(parseCaptivePortalLocation('javascript:alert(1)')).toBeNull();
    expect(parseCaptivePortalLocation('not a url')).toBeNull();
    expect(parseCaptivePortalLocation(null)).toBeNull();
    expect(parseCaptivePortalLocation('')).toBeNull();
  });

  it('leaves missing fields as null instead of empty strings', () => {
    const portal = parseCaptivePortalLocation('http://10.0.0.1/portal');
    expect(portal).not.toBeNull();
    expect(portal!.userIp).toBeNull();
    expect(portal!.mac).toBeNull();
    expect(portal!.vlan).toBeNull();
    expect(portal!.brasIp).toBeNull();
    expect(portal!.brasName).toBeNull();
  });

  it('normalises MAC address variants', () => {
    expect(normalizeMac('aa:bb:cc:dd:ee:ff')).toBe('AA-BB-CC-DD-EE-FF');
    expect(normalizeMac('aabbccddeeff')).toBe('AA-BB-CC-DD-EE-FF');
    expect(normalizeMac('aabb.ccdd.eeff')).toBe('AA-BB-CC-DD-EE-FF');
    expect(normalizeMac(null)).toBeNull();
  });

  it('rebuilds the query string passed to the eportal login interface', () => {
    const portal = parseCaptivePortalLocation(LEMON_URL)!;
    const query = buildPortalQueryString(portal);
    expect(query).toContain('wlanuserip=10.12.34.56');
    expect(query).toContain('wlanacname=BRAS-QY-01');
    expect(query.startsWith('?')).toBe(false);
  });
});

describe('classifyCaptiveProbe state machine', () => {
  it('returns unauth + parsed portal for a 302 portal redirect', () => {
    const result = classifyCaptiveProbe({ status: 302, location: LEMON_URL });
    expect(result.status).toBe('unauth');
    expect(result.reason).toBe('portal-redirect');
    expect(result.portal?.userIp).toBe('10.12.34.56');
    expect(result.location).toBe(LEMON_URL);
  });

  it('does not classify a 302 redirect as online (only 204 / Apple Success body can)', () => {
    const result = classifyCaptiveProbe({
      status: 302,
      location: 'http://captive.apple.com/hotspot-detect.html',
    });
    expect(result.status).toBe('unauth');
    expect(result.reason).toBe('redirect');
    expect(result.portal).toBeNull();
  });

  it('returns online only for explicit captive success: 204 or Apple Success body', () => {
    expect(classifyCaptiveProbe({ status: 200, body: 'Success' }).status).toBe('online');
    expect(
      classifyCaptiveProbe({
        status: 200,
        body: '<HTML><HEAD><TITLE>Success</TITLE></HEAD><BODY>Success</BODY></HTML>',
      }).status,
    ).toBe('online');
    expect(classifyCaptiveProbe({ status: 204 }).status).toBe('online');
  });

  it('NEVER treats arbitrary 200 HTML as online', () => {
    const plain = classifyCaptiveProbe({ status: 200, body: '<html><body>hello world</body></html>' });
    expect(plain.status).toBe('unauth');
    expect(plain.reason).toBe('unrecognized-page');
    expect(plain.portal).toBeNull();
    const finalUrlOnly = classifyCaptiveProbe({
      status: 200,
      body: '<html><body>gateway page</body></html>',
      finalUrl: 'http://captive.apple.com/hotspot-detect.html',
    });
    expect(finalUrlOnly.status).toBe('unauth');
    // Ordinary 200 page on the probe URL must NOT create a fake portal on 5.5.5.5.
    const probeHtml = classifyCaptiveProbe({
      status: 200,
      body: '<html><body>arbitrary gateway html</body></html>',
      probeUrl: 'http://5.5.5.5',
      finalUrl: 'http://5.5.5.5',
    });
    expect(probeHtml.status).toBe('unauth');
    expect(probeHtml.portal).toBeNull();
    expect(probeHtml.reason).toBe('unrecognized-page');
  });

  it('extracts captured JS/meta redirect URLs and resolves relative URLs against the probe URL', () => {
    const jsRelative = `<html><script>window.location.href = "/eportal/index.jsp?wlanuserip=10.1.2.3&usermac=AA-BB-CC-DD-EE-FF";</script></html>`;
    const jsResult = classifyCaptiveProbe({ status: 200, body: jsRelative, probeUrl: 'http://5.5.5.5' });
    expect(jsResult.status).toBe('unauth');
    expect(jsResult.reason).toBe('portal-page');
    expect(jsResult.portal?.portalUrl).toBe('http://5.5.5.5/eportal/index.jsp?wlanuserip=10.1.2.3&usermac=AA-BB-CC-DD-EE-FF');
    expect(jsResult.portal?.userIp).toBe('10.1.2.3');
    expect(jsResult.portal?.mac).toBe('AA-BB-CC-DD-EE-FF');

    const replaceRelative = `location.replace('login?wlanuserip=10.9.8.7&mac=aabbccddeeff')`;
    const replaceResult = classifyCaptiveProbe({
      status: 200,
      body: replaceRelative,
      probeUrl: 'http://10.200.1.2:8080/portal/',
    });
    expect(replaceResult.status).toBe('unauth');
    expect(replaceResult.portal?.portalUrl).toBe('http://10.200.1.2:8080/portal/login?wlanuserip=10.9.8.7&mac=aabbccddeeff');

    expect(extractPortalCandidateFromBody('garbage', 'http://5.5.5.5')).toBeNull();
  });

  it('detects a 200 portal page via meta refresh URL with relative URL resolution', () => {
    const body = `<html><head><meta http-equiv="refresh" content="0;url=/eportal/index.jsp?wlanuserip=10.12.34.56&usermac=AA-BB-CC-DD-EE-FF"></head></html>`;
    const result = classifyCaptiveProbe({ status: 200, body, probeUrl: 'http://10.0.0.1' });
    expect(result.status).toBe('unauth');
    expect(result.reason).toBe('portal-page');
    expect(result.portal?.mac).toBe('AA-BB-CC-DD-EE-FF');
    expect(result.portal?.origin).toBe('http://10.0.0.1');
  });

  it('trusts only allowlisted or campus-verified portal origins', () => {
    expect(normalizePortalOrigin('HTTP://10.200.1.2:8080/eportal/index.jsp')).toBe('http://10.200.1.2:8080');
    expect(isPortalOriginTrusted('http://10.200.1.2:8080', [])).toBe(false);
    expect(isPortalOriginTrusted('http://10.200.1.2:8080', ['http://10.200.1.2:8080'])).toBe(true);
    expect(isPortalOriginTrusted('https://portal.gdcmxy.edu.cn', [])).toBe(true);
    expect(isPortalOriginTrusted('https://gdcmxy.edu.cn', [])).toBe(true);
    expect(isPortalOriginTrusted('https://evil-gdcmxy.edu.cn', [])).toBe(false);
    expect(isPortalOriginTrusted('javascript:alert(1)', ['javascript:alert(1)'])).toBe(false);
  });

  it('detects a 200 portal page via meta refresh URL', () => {
    const body = `<html><head><meta http-equiv="refresh" content="0;url=${LEMON_URL}"></head></html>`;
    const result = classifyCaptiveProbe({ status: 200, body });
    expect(result.status).toBe('unauth');
    expect(result.reason).toBe('portal-page');
    expect(result.portal?.mac).toBe('AA-BB-CC-DD-EE-FF');
  });

  it('returns unauth when a redirect Location is an unknown portal host', () => {
    const result = classifyCaptiveProbe({ status: 302, location: 'http://10.9.9.9/wifi/login' });
    expect(result.status).toBe('unauth');
    expect(result.portal?.host).toBe('10.9.9.9');
    expect(result.portal?.userIp).toBeNull();
  });

  it('returns offline on transport failure, empty redirect or server error', () => {
    expect(classifyCaptiveProbe({ status: 0, failed: true }).status).toBe('offline');
    expect(classifyCaptiveProbe({ status: 302, location: null, finalUrl: null }).status).toBe('offline');
    expect(classifyCaptiveProbe({ status: 500, body: 'error' }).status).toBe('offline');
  });

  it('recognises an explicit captive portal login form as a portal page', () => {
    const body =
      '<html><body><form method="post" action="/eportal/InterFace.do?method=login"><input type="password" name="password"></form></body></html>';
    const result = classifyCaptiveProbe({ status: 200, body, probeUrl: 'http://10.0.0.1' });
    expect(result.status).toBe('unauth');
    expect(result.reason).toBe('portal-page');
    expect(result.portal?.origin).toBe('http://10.0.0.1');
  });

  it('supports array Location headers and follows redirect final URLs', () => {
    const result = classifyCaptiveProbe({
      status: 302,
      location: [LEMON_URL, 'http://other'],
    });
    expect(result.status).toBe('unauth');
    // Manual redirect returned no Location header but fetch followed to the portal URL.
    const followed = classifyCaptiveProbe({ status: 200, body: '<html>portal</html>', finalUrl: LEMON_URL });
    expect(followed.status).toBe('unauth');
    expect(followed.portal?.vlan).toBe('1234');
  });
});
