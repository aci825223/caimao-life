import * as Linking from 'expo-linking';

/**
 * Parcel pickup-code deep-link fallback chains (纯 UI 跳转层，0 网络请求).
 * The real pickup identity code always lives inside the Taobao / Pinduoduo /
 * Cainiao apps — CaiMao Life never asks for, stores or transmits it.
 *
 * Fallback order for every provider:
 *   1. app scheme (cainiao:// / taobao:// / pinduoduo://) when installed;
 *   2. the remaining app schemes in the chain;
 *   3. the official mobile web page (`https://...`) opened in the browser;
 *   4. if even the web page cannot be opened, a clear manual instruction is
 *      returned so the user can open the App themselves and show the code.
 *
 * Native URL scheme visibility:
 *  - iOS: `LSApplicationQueriesSchemes` in app.json lists taobao / cainiao /
 *    pinduoduo so `Linking.canOpenURL` may query them;
 *  - Android 11+: `plugins/withPickupQueries.js` injects `<queries>` intent
 *    metadata for the same schemes into AndroidManifest.xml.
 */
export type PickupProvider = 'taobao' | 'pinduoduo';

export interface PickupLink {
  label: string;
  url: string;
  kind: 'app' | 'web';
}

export interface PickupProviderInfo {
  id: PickupProvider;
  name: string;
  appName: string;
  hint: string;
  /** Shown when neither the App scheme nor the web fallback can be opened. */
  manualFallback: string;
  links: readonly PickupLink[];
}

export const PICKUP_PROVIDERS: Record<PickupProvider, PickupProviderInfo> = {
  taobao: {
    id: 'taobao',
    name: '淘宝取件',
    appName: '菜鸟裹裹',
    hint: '打开菜鸟裹裹 / 淘宝 App，在「取件码」中出示身份码',
    manualFallback: '请手动打开菜鸟裹裹或淘宝 App，在「取件码 / 身份码」页面出示取件码；也可在手机浏览器访问 m.taobao.com。',
    links: [
      { label: '菜鸟裹裹 App', url: 'cainiao://', kind: 'app' },
      { label: '淘宝 App', url: 'taobao://', kind: 'app' },
      { label: '手机淘宝网页版', url: 'https://m.taobao.com/', kind: 'web' },
    ],
  },
  pinduoduo: {
    id: 'pinduoduo',
    name: '拼多多取件',
    appName: '拼多多',
    hint: '打开拼多多 App，在「个人中心 → 取件码」中出示身份码',
    manualFallback: '请手动打开拼多多 App，在「个人中心 → 取件码」中出示取件码；也可在手机浏览器访问 mobile.yangkeduo.com。',
    links: [
      { label: '拼多多 App', url: 'pinduoduo://com.xunmeng.pinduoduo/', kind: 'app' },
      { label: '拼多多网页版', url: 'https://mobile.yangkeduo.com/', kind: 'web' },
    ],
  },
};

export function getPickupLinks(provider: PickupProvider): readonly PickupLink[] {
  return PICKUP_PROVIDERS[provider].links;
}

export interface PickupOpenResult {
  opened: boolean;
  used?: PickupLink;
  message: string;
}

/**
 * Walk the fallback chain: try each app scheme with canOpenURL → openURL,
 * then fall back to the web link, and finally to a manual instruction.
 * Pure UI layer: no requests from the app.
 */
export async function openPickup(provider: PickupProvider): Promise<PickupOpenResult> {
  const info = PICKUP_PROVIDERS[provider];
  const appLinks = info.links.filter((link) => link.kind === 'app');
  const webLinks = info.links.filter((link) => link.kind === 'web');

  for (const link of appLinks) {
    try {
      const canOpen = await Linking.canOpenURL(link.url);
      if (!canOpen) continue;
      await Linking.openURL(link.url);
      return {
        opened: true,
        used: link,
        message: `正在打开${link.label}…请在 App 内出示取件身份码`,
      };
    } catch {
      // try the next link in the chain
    }
  }

  for (const webLink of webLinks) {
    try {
      await Linking.openURL(webLink.url);
      return {
        opened: true,
        used: webLink,
        message: `未检测到${info.appName}，已回退打开网页版；取件码请以 App 内显示为准，也可手动打开 App 查看`,
      };
    } catch {
      // try the next web link
    }
  }

  return {
    opened: false,
    message: `无法自动打开${info.appName}。${info.manualFallback}`,
  };
}

/**
 * Pickup codes are intentionally NOT opened via app links that embed codes:
 * this module exposes pure UI navigation only and never stores pickup data.
 */
export function pickupPrivacyNote(): string {
  return '取件身份码仅在淘宝 / 拼多多 App 内出示，财贸生活不收集、不保存任何取件信息。';
}
