import {
  applyIdentityChange,
  bumpDomainEpoch,
  clearDomainCache,
  type CacheKey,
} from '@/storage/cache';
import {
  bindingFingerprint,
  clearCredentials,
  loadCredentials,
  maskAccount,
  normalizeCredentialAccount,
  normalizeCredentialOrigin,
  saveCredentials,
} from '@/storage/credentials';
import {
  getElectricityScope,
  getPreferences,
  normalizeAcademicBaseUrl,
  normalizeEndpointUrl,
  normalizeLibraryBaseUrl,
  resetElectricityAlertState,
  updatePreferences,
  type PreferencesPatch,
} from '@/storage/preferences';
import type { ElectricityAlertConfig } from '@/utils/electricityAlert';
import { isPortalOriginTrusted, normalizePortalOrigin } from '@/utils/campusNetParser';
import { cleanupWakeUpCsvExports, clearAcademicCookies } from './academic';
import { clearCampusNetSession, getCurrentCampusPortalOrigin } from './campusNet';
import { checkElectricityAlertNow } from './electricity';
import { clearLibrarySession } from './library';

/**
 * Account-settings orchestration shared by app/settings/[domain].tsx.
 *  - passwords are never read back into UI state: blank input keeps the stored
 *    secret ONLY when the normalised `{ origin, account }` binding is unchanged;
 *  - changing the service URL/origin OR account requires re-entering the secret;
 *  - SecureStore failures propagate before identity / caches / success toasts;
 *  - changing an academic / library account fingerprints the new identity and wipes
 *    ONLY that domain's caches; clearing credentials also clears that domain's
 *    mirrors, in-memory sessions and in-flight request epochs.
 */

export interface AccountSaveResult {
  message: string;
  detail: string;
  wipedKeys: CacheKey[];
  accountMasked?: string | null;
}

export interface AcademicAccountInput {
  username: string;
  password: string;
  baseUrl: string;
}

export async function saveAcademicAccount(input: AcademicAccountInput): Promise<AccountSaveResult> {
  const existing = await loadCredentials('academic');
  const typedUsername = input.username.trim();
  const typedPassword = input.password;
  const baseUrl = normalizeAcademicBaseUrl(input.baseUrl);
  const origin = normalizeCredentialOrigin(baseUrl);
  if (!origin) throw new Error('教务入口地址格式不正确');

  const existingUsername = existing?.username?.trim() ?? '';
  const existingOrigin = (existing?.origin ?? '').trim().toLowerCase();
  const sameAccount =
    existingUsername !== '' &&
    normalizeCredentialAccount(existingUsername) === normalizeCredentialAccount(typedUsername || existingUsername);
  const sameBinding = Boolean(existing?.password) && existingOrigin !== '' && existingOrigin === origin && sameAccount;

  // Saving only the entry URL (no account / password typed).
  if (!typedUsername && !typedPassword) {
    if (!existingUsername && !existing?.password) {
      await updatePreferences({ academicBaseUrl: baseUrl });
      return {
        message: '教务入口地址已保存',
        detail: '尚未填写学号与密码，账号凭据未变更',
        wipedKeys: [],
      };
    }
    if (existingOrigin !== origin || existingOrigin === '') {
      throw new Error('教务入口地址已变更，请重新输入学号与密码后再保存');
    }
    await updatePreferences({ academicBaseUrl: baseUrl });
    return {
      message: '教务设置已保存',
      detail: '入口地址已更新，已保存的学号密码继续绑定当前入口',
      wipedKeys: [],
      accountMasked: maskAccount(existingUsername),
    };
  }

  const username = typedUsername || existingUsername;
  if (!username) throw new Error('请填写教务系统学号 / 账号');

  if (!typedPassword) {
    if (!sameBinding) {
      throw new Error('更换学号或教务入口地址后需重新输入密码');
    }
    const change = await applyIdentityChange('academic', bindingFingerprint(origin, username));
    clearAcademicCookies();
    cleanupWakeUpCsvExports();
    await updatePreferences({ academicBaseUrl: baseUrl });
    return {
      message: '教务设置已保存',
      detail:
        change.clearedKeys.length > 0
          ? '检测到学号变更，已清空原账号的课表、成绩与素质学分缓存'
          : '凭据已加密保存，密码不会在界面回显',
      wipedKeys: change.clearedKeys,
      accountMasked: maskAccount(username),
    };
  }

  // SecureStore write first: failures propagate before identity / cache changes.
  await saveCredentials('academic', { username, password: typedPassword, origin });
  const change = await applyIdentityChange('academic', bindingFingerprint(origin, username));
  clearAcademicCookies();
  cleanupWakeUpCsvExports();
  await updatePreferences({ academicBaseUrl: baseUrl });

  return {
    message: '教务设置已保存',
    detail:
      change.clearedKeys.length > 0
        ? '检测到学号或入口变更，已清空原账号的课表、成绩与素质学分缓存'
        : '凭据已加密保存，密码不会在界面回显',
    wipedKeys: change.clearedKeys,
    accountMasked: maskAccount(username),
  };
}

export async function clearAcademicAccount(): Promise<AccountSaveResult> {
  // Delete from SecureStore first; a failure aborts before touching caches.
  await clearCredentials('academic');
  const change = await applyIdentityChange('academic', null);
  clearAcademicCookies();
  cleanupWakeUpCsvExports();
  return {
    message: '已解除教务账号绑定',
    detail: '已清除加密保存的学号密码，并清空课表、成绩与素质学分缓存',
    wipedKeys: change.clearedKeys,
  };
}

export interface LibraryAccountInput {
  readerNo: string;
  password: string;
  baseUrl: string;
}

export async function saveLibraryAccount(input: LibraryAccountInput): Promise<AccountSaveResult> {
  const existing = await loadCredentials('library');
  const typedReaderNo = input.readerNo.trim();
  const typedPassword = input.password;
  const baseUrl = normalizeLibraryBaseUrl(input.baseUrl);
  const origin = normalizeCredentialOrigin(baseUrl);
  if (!origin) throw new Error('图书馆 OPAC 地址格式不正确');

  const existingReaderNo = existing?.readerNo?.trim() ?? '';
  const existingOrigin = (existing?.origin ?? '').trim().toLowerCase();
  const sameAccount =
    existingReaderNo !== '' &&
    normalizeCredentialAccount(existingReaderNo) === normalizeCredentialAccount(typedReaderNo || existingReaderNo);
  const sameBinding = Boolean(existing?.password) && existingOrigin !== '' && existingOrigin === origin && sameAccount;

  // Saving only the OPAC URL (no reader / password typed).
  if (!typedReaderNo && !typedPassword) {
    if (!existingReaderNo && !existing?.password) {
      clearLibrarySession();
      bumpDomainEpoch('library');
      await updatePreferences({ libraryBaseUrl: baseUrl });
      return {
        message: '图书馆地址已保存',
        detail: '尚未填写读者证号与密码，找书检索无需登录即可使用',
        wipedKeys: [],
      };
    }
    if (existingOrigin !== origin || existingOrigin === '') {
      throw new Error('图书馆 OPAC 地址已变更，请重新输入读者证号与密码后再保存');
    }
    clearLibrarySession();
    bumpDomainEpoch('library');
    await updatePreferences({ libraryBaseUrl: baseUrl });
    return {
      message: '图书馆设置已保存',
      detail: 'OPAC 地址已更新，已保存的读者证密码继续绑定当前入口',
      wipedKeys: [],
      accountMasked: maskAccount(existingReaderNo),
    };
  }

  const readerNo = typedReaderNo || existingReaderNo;
  if (!readerNo) throw new Error('请填写读者证号（学号）');

  if (!typedPassword) {
    if (!sameBinding) {
      throw new Error('更换读者证号或 OPAC 地址后需重新输入密码');
    }
    clearLibrarySession();
    bumpDomainEpoch('library');
    const change = await applyIdentityChange('library', bindingFingerprint(origin, readerNo));
    await updatePreferences({ libraryBaseUrl: baseUrl });
    return {
      message: '图书馆设置已保存',
      detail:
        change.clearedKeys.length > 0
          ? '检测到读者证变更，已清空原账号的在借列表与个人书架缓存'
          : '凭据已加密保存，密码不会在界面回显',
      wipedKeys: change.clearedKeys,
      accountMasked: maskAccount(readerNo),
    };
  }

  await saveCredentials('library', { readerNo, password: typedPassword, origin });
  clearLibrarySession();
  bumpDomainEpoch('library');
  const change = await applyIdentityChange('library', bindingFingerprint(origin, readerNo));
  await updatePreferences({ libraryBaseUrl: baseUrl });

  return {
    message: '图书馆设置已保存',
    detail:
      change.clearedKeys.length > 0
        ? '检测到读者证或入口变更，已清空原账号的在借列表与个人书架缓存'
        : '凭据已加密保存，密码不会在界面回显',
    wipedKeys: change.clearedKeys,
    accountMasked: maskAccount(readerNo),
  };
}

export async function clearLibraryAccount(): Promise<AccountSaveResult> {
  await clearCredentials('library');
  clearLibrarySession();
  bumpDomainEpoch('library');
  const change = await applyIdentityChange('library', null);
  return {
    message: '已解除图书馆账号绑定',
    detail: '已清除加密保存的读者证密码，并清空在借列表与个人书架缓存',
    wipedKeys: change.clearedKeys,
  };
}

export interface CampusNetAccountInput {
  username: string;
  password: string;
  wifiOnly: boolean;
  /** Explicitly confirmed portal origin from the calling form / portal context. */
  portalOrigin?: string;
}

export async function saveCampusNetAccount(input: CampusNetAccountInput): Promise<AccountSaveResult> {
  const existing = await loadCredentials('campusnet');
  const typedUsername = input.username.trim();
  const typedPassword = input.password;
  const trustedOrigins = getPreferences().trustedPortalOrigins;
  const existingOrigin = normalizePortalOrigin(existing?.origin ?? '');
  const rawPortalOrigin = (input.portalOrigin ?? '').trim();
  const requestedOrigin = rawPortalOrigin ? normalizePortalOrigin(rawPortalOrigin) : '';
  if (rawPortalOrigin && !requestedOrigin) {
    throw new Error('认证门户主机地址格式不正确');
  }
  // Campus-verified hosts (*.gdcmxy.edu.cn) are implicitly trusted; explicit
  // user-trusted origins are accepted from preferences.
  const isTrustedOrigin = (origin: string): boolean =>
    origin !== '' && isPortalOriginTrusted(origin, trustedOrigins);
  if (requestedOrigin && !isTrustedOrigin(requestedOrigin)) {
    throw new Error('认证门户主机未受信任，请先在「速览 → 柠檬 WiFi」确认信任后再保存账号与密码');
  }

  // Always resolve an explicitly confirmed portal origin — never bind "".
  // Prefer: explicit request → currently detected trusted portal (including
  // implicitly trusted *.gdcmxy.edu.cn) → existing bound origin → trusted list.
  const resolveBoundOrigin = (): string => {
    if (requestedOrigin) return requestedOrigin;
    const activePortal = normalizePortalOrigin(getCurrentCampusPortalOrigin());
    if (activePortal && isTrustedOrigin(activePortal)) return activePortal;
    if (existingOrigin && isTrustedOrigin(existingOrigin)) return existingOrigin;
    for (let i = trustedOrigins.length - 1; i >= 0; i -= 1) {
      const candidate = normalizePortalOrigin(trustedOrigins[i]);
      if (candidate && isTrustedOrigin(candidate)) return candidate;
    }
    return '';
  };

  const username = typedUsername || existing?.username?.trim() || '';
  if (typedUsername || typedPassword) {
    if (!username) throw new Error('请填写校园网账号（学号 / 手机号）');
  }

  let effectiveOrigin = existingOrigin;
  if (username) {
    const boundOrigin = resolveBoundOrigin();
    if (typedPassword) {
      if (!boundOrigin) {
        throw new Error('请先在「速览 → 柠檬 WiFi」确认信任认证门户主机后再保存账号与密码');
      }
      await saveCredentials('campusnet', { username, password: typedPassword, origin: boundOrigin });
      effectiveOrigin = boundOrigin;
    } else if (typedUsername) {
      if (!existing?.password) throw new Error('请填写校园网登录密码');
      const canReuse =
        Boolean(existing?.password) &&
        existingOrigin !== '' &&
        isTrustedOrigin(existingOrigin) &&
        boundOrigin === existingOrigin &&
        normalizeCredentialAccount(existing?.username ?? '') === normalizeCredentialAccount(username);
      if (!canReuse) throw new Error('更换校园网账号或认证门户主机后需重新输入密码');
    }
  }

  // Credentials saved (or unchanged): rotate campusNet session + epoch before prefs.
  clearCampusNetSession();
  bumpDomainEpoch('campusnet');
  await updatePreferences({ campusNetWifiOnly: input.wifiOnly });

  const boundNote = username
    ? effectiveOrigin
      ? `已绑定门户 ${effectiveOrigin.replace(/^https?:\/\//, '')}`
      : '尚未信任任何认证门户主机，请在「速览」确认信任门户后重新保存密码'
    : '';
  return {
    message: '校园网设置已保存',
    detail: username
      ? `仅 WiFi 探测已${input.wifiOnly ? '开启' : '关闭'} · ${boundNote}`
      : `仅 WiFi 探测已${input.wifiOnly ? '开启' : '关闭'}`,
    wipedKeys: [],
    accountMasked: username ? maskAccount(username) : null,
  };
}

export async function clearCampusNetAccount(): Promise<AccountSaveResult> {
  await clearCredentials('campusnet');
  clearCampusNetSession();
  bumpDomainEpoch('campusnet');
  return {
    message: '已解除校园网账号绑定',
    detail: '加密保存的校园网账号与密码已清除，WiFi 门控设置保持不变',
    wipedKeys: [],
  };
}

export interface ElectricitySettingsInput {
  roomLabel: string;
  alert: ElectricityAlertConfig;
  endpoint: string;
  token: string;
  roomBind: string;
  /**
   * When true and endpoint/token inputs were left empty (e.g. after a transient
   * SecureStore load failure on the settings screen), keep existing stored
   * sync credentials untouched instead of deleting them.
   */
  preserveCredentials?: boolean;
}

function sanitizeAlertForCompare(alert: ElectricityAlertConfig): string {
  return JSON.stringify({
    enabled: alert.enabled,
    metric: alert.metric,
    warningKwh: Number(alert.warningKwh),
    criticalKwh: Number(alert.criticalKwh),
    warningDays: Number(alert.warningDays),
    criticalDays: Number(alert.criticalDays),
  });
}

export async function saveElectricitySettings(input: ElectricitySettingsInput): Promise<AccountSaveResult> {
  const alert = input.alert;
  const numbers: Array<[string, number]> = [
    ['预警阈值', alert.metric === 'days' ? alert.warningDays : alert.warningKwh],
    ['紧急阈值', alert.metric === 'days' ? alert.criticalDays : alert.criticalKwh],
  ];
  for (const [label, value] of numbers) {
    if (!Number.isFinite(value) || value < 0) throw new Error(`${label}必须是大于等于 0 的数字`);
    if (value > 100000) throw new Error(`${label}数值过大，请检查是否输错`);
  }

  const existingAlert = getPreferences().electricityAlert;
  const alertChanged = sanitizeAlertForCompare(existingAlert) !== sanitizeAlertForCompare(alert);

  const existingCreds = await loadCredentials('electricity');
  const rawEndpoint = input.endpoint.trim();
  const endpoint = normalizeEndpointUrl(rawEndpoint);
  const origin = normalizeCredentialOrigin(endpoint);
  const roomBind = input.roomBind.trim();
  const typedToken = input.token.trim();
  const scopeBefore = await getElectricityScope();

  let credentialsChanged = false;
  if (!rawEndpoint) {
    if (typedToken) throw new Error('请先填写电费同步 Endpoint 地址');
    if (input.preserveCredentials) {
      // Transient storage load failure: keep stored channel-A credentials untouched.
    } else if (existingCreds) {
      // Endpoint intentionally cleared → disable channel A and remove stored token / binding.
      await clearCredentials('electricity');
      credentialsChanged = true;
    }
  } else {
    if (!endpoint || !origin) throw new Error('电费同步 Endpoint 地址格式不正确');
    const boundMatch =
      Boolean(existingCreds?.token) &&
      Boolean(existingCreds?.endpoint) &&
      Boolean(existingCreds?.origin) &&
      normalizeEndpointUrl(existingCreds?.endpoint ?? '') === endpoint &&
      existingCreds?.origin === origin &&
      normalizeCredentialAccount(existingCreds?.roomBind ?? '') === normalizeCredentialAccount(roomBind);
    let token = typedToken;
    if (!token) {
      if (!existingCreds?.token) throw new Error('请填写电费同步 Token');
      if (!boundMatch) throw new Error('更换 Endpoint 地址或房间绑定参数后需重新输入 Token');
      token = existingCreds?.token ?? '';
    }
    const changed =
      !existingCreds ||
      existingCreds.endpoint !== endpoint ||
      existingCreds.token !== token ||
      existingCreds.roomBind !== roomBind ||
      existingCreds.origin !== origin;
    if (changed) {
      await saveCredentials('electricity', { endpoint, token, roomBind, origin });
      credentialsChanged = true;
    }
  }

  if (credentialsChanged) {
    bumpDomainEpoch('electricity');
  }
  const scopeAfter = await getElectricityScope();

  const patch: PreferencesPatch = {
    electricityRoomLabel: input.roomLabel.trim() || '我的宿舍',
    electricityAlert: alert,
  };
  await updatePreferences(patch);

  let detail = '宿舍名称、预警阈值与同步通道已保存';
  if (alertChanged || scopeAfter !== scopeBefore) {
    // Threshold semantics or room binding changed → allow a fresh reminder for the new bands/room.
    await resetElectricityAlertState(scopeAfter);
    detail = '预警设置已更新，预警去重记录已重置，将按新阈值重新评估';
  }

  return { message: '电费设置已保存', detail, wipedKeys: [] };
}

/** Clear electricity channel-A credentials (room label & alert settings stay). */
export async function clearElectricityEndpoint(): Promise<AccountSaveResult> {
  await clearCredentials('electricity');
  bumpDomainEpoch('electricity');
  await resetElectricityAlertState(await getElectricityScope());
  return {
    message: '已清除电费自动同步配置',
    detail: '房间名称、低电费预警与快捷记录仍可正常使用',
    wipedKeys: [],
  };
}

/** Clear all electricity-related local data (Settings secondary action). */
export async function clearElectricityData(): Promise<AccountSaveResult> {
  bumpDomainEpoch('electricity');
  const wipedKeys = await clearDomainCache('electricity');
  await resetElectricityAlertState();
  return {
    message: '已清空电费数据与预警去重记录',
    detail: '快捷记录与 14 天用电走势已清空，设置保持不变',
    wipedKeys,
  };
}

/**
 * After saving electricity alert settings: re-evaluate the cached snapshot with
 * the new thresholds so a low balance notifies immediately (once per band).
 */
export async function evaluateAfterElectricitySettingsChange(): Promise<{
  shouldNotify: boolean;
  title: string | null;
  message: string | null;
  band: 'ok' | 'warning' | 'critical';
}> {
  const result = await checkElectricityAlertNow();
  if (!result) return { shouldNotify: false, title: null, message: null, band: 'ok' };
  return { shouldNotify: result.shouldNotify, title: result.title, message: result.message, band: result.band };
}
