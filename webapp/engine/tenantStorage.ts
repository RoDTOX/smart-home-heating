const EXACT_TENANT_LOCAL_KEYS = [
  'shh-cloud-device-v1',
  'shh-assistant-chat-v1',
  'shh-live-cache-v2',
  'shh-billing-day',
] as const;

const TENANT_LOCAL_PREFIXES = [
  'shh-ai-feedback-v1:',
  'shh-ai-feedback-ts-v1:',
  'shh-assistant-chat-v1:',
  'shh-billing-day:',
  'sh_ota_last_success:',
  'sh_ota_pending:',
] as const;

const TENANT_SESSION_PREFIXES = ['sh-insight-stability-v1:'] as const;

/**
 * Builds a deterministic client-side cache key scoped to mode, user, and device.
 * Prevents cross-device and cross-user leakage on shared browsers.
 */
export function buildTenantDeviceKey(
  isCloudMode: boolean,
  userId?: string | null,
  deviceId?: string | null,
): string {
  if (!isCloudMode) return 'lan';
  const cleanDevice = deviceId?.trim();
  if (!cleanDevice) return 'cloud:none';
  const cleanUser = userId?.trim();
  return `cloud:${cleanUser ? cleanUser : 'anon'}:${cleanDevice}`;
}

export function chatHistoryKeyFor(deviceKey: string): string {
  return `shh-assistant-chat-v1:${deviceKey}`;
}

export function billingDayKeyFor(deviceKey: string): string {
  return `shh-billing-day:${deviceKey}`;
}

function removeMatchingStorageKeys(
  storage: Storage,
  exactKeys: readonly string[],
  prefixes: readonly string[],
): void {
  for (const key of exactKeys) {
    storage.removeItem(key);
  }
  const toRemove: string[] = [];
  for (let i = 0; i < storage.length; i += 1) {
    const key = storage.key(i);
    if (!key) continue;
    if (prefixes.some((prefix) => key.startsWith(prefix))) {
      toRemove.push(key);
    }
  }
  for (const key of toRemove) {
    storage.removeItem(key);
  }
}

/**
 * Clears all tenant- and device-scoped browser caches on logout/login.
 * Preserves pure UI preferences (e.g. theme, tech mode, collapsible panels)
 * and browser-local LAN Gemini keys.
 */
export function clearAllTenantClientCaches(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      removeMatchingStorageKeys(localStorage, EXACT_TENANT_LOCAL_KEYS, TENANT_LOCAL_PREFIXES);
    }
  } catch {
    // ignore storage quota / privacy mode errors
  }
  try {
    if (typeof sessionStorage !== 'undefined') {
      removeMatchingStorageKeys(sessionStorage, [], TENANT_SESSION_PREFIXES);
    }
  } catch {
    // ignore storage quota / privacy mode errors
  }
}
