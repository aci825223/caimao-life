import { bindingFingerprint, loadCredentials } from '@/storage/credentials';
import { getPreferences } from '@/storage/preferences';

/**
 * Cache owner tags: demo mirrors are tagged "demo"; live mirrors are tagged
 * with a non-reversible fingerprint of the signed-in `{ origin, account }`
 * binding. A mismatch makes readCache() return null, so accounts, origins or
 * demo/live data never mix.
 */

export const DEMO_OWNER = 'demo';
export const ANONYMOUS_OWNER = 'anonymous';

export async function getAcademicOwner(): Promise<string> {
  if (getPreferences().demoMode) return DEMO_OWNER;
  const creds = await loadCredentials('academic');
  return creds?.username?.trim() ? bindingFingerprint(creds.origin, creds.username) : ANONYMOUS_OWNER;
}

export async function getLibraryOwner(): Promise<string> {
  if (getPreferences().demoMode) return DEMO_OWNER;
  const creds = await loadCredentials('library');
  return creds?.readerNo?.trim() ? bindingFingerprint(creds.origin, creds.readerNo) : ANONYMOUS_OWNER;
}

/** Preload secure-store credentials into module caches (no-op, purely parallel warmup). */
export async function warmIdentity(): Promise<void> {
  await Promise.all([loadCredentials('academic'), loadCredentials('library')]);
}
