import { apiGet, apiPost } from './esp32Api';

export interface HubModeInfo {
  mode: 'cloud' | 'local';
  stage?: string;
  smtpConfigured?: boolean;
}

export interface CloudUser {
  id: string;
  email: string;
  name: string;
  role: 'superadmin' | 'user' | string;
  emailVerified?: boolean;
}

export interface CloudDeviceMember {
  userId: string;
  email: string;
  name: string;
  role: 'owner' | 'installer' | 'member';
}

export interface CloudDevice {
  id: string;
  mac: string;
  serial?: string;
  lanIp?: string;
  mdnsHost?: string;
  activatedAt?: string;
  name: string;
  fwVersion: string;
  role: 'owner' | 'installer' | 'member';
  online: boolean;
  lastSeenSecAgo: number | null;
  supportsCommands?: boolean;
  members: CloudDeviceMember[];
}

export interface NearbyDevice {
  code: string;
  serial: string;
  name: string;
  lanIp: string;
  fwVersion: string;
  expiresInSec: number;
}

export interface LocalCloudStatus {
  paired: boolean;
  serial?: string;
  mdnsHost?: string;
  deviceId: string;
  serverUrl: string;
  pairingActive: boolean;
  pairCode: string;
  pairExpiresSec: number;
  busy: boolean;
  syncedOnce: boolean;
  lastSyncSecAgo: number;
  lastError: string;
}

async function hubFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: 'same-origin',
    ...init,
    headers: {
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers as Record<string, string> | undefined),
    },
  });
  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  if (text) {
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      parsed = {};
    }
  }
  if (!res.ok) {
    const errCode = String(parsed.error ?? `HTTP ${res.status}`);
    throw new Error(errCode);
  }
  return parsed as T;
}

export async function detectHubMode(): Promise<HubModeInfo> {
  try {
    const res = await fetch('/api/hub/mode', { credentials: 'same-origin', cache: 'no-store' });
    if (!res.ok) return { mode: 'local' };
    const j = (await res.json()) as { mode?: string; stage?: string; smtpConfigured?: boolean };
    return j.mode === 'cloud'
      ? { mode: 'cloud', stage: j.stage, smtpConfigured: j.smtpConfigured }
      : { mode: 'local' };
  } catch {
    return { mode: 'local' };
  }
}

export async function cloudMe(): Promise<CloudUser | null> {
  try {
    const j = await hubFetch<{ user: CloudUser }>('/api/auth/me');
    return j.user ?? null;
  } catch {
    return null;
  }
}

export async function cloudLogin(email: string, password: string, totpCode?: string): Promise<CloudUser> {
  const payload: Record<string, string> = { email, password };
  if (totpCode && totpCode.trim()) payload.totpCode = totpCode.trim();
  const j = await hubFetch<{ user: CloudUser }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return j.user;
}

export async function cloudChangePassword(oldPassword: string, newPassword: string): Promise<void> {
  await hubFetch('/api/auth/change-password', {
    method: 'POST',
    body: JSON.stringify({ oldPassword, newPassword }),
  });
}

export interface CloudTotpStatus {
  enabled: boolean;
  recoveryRemaining?: number;
}

export interface CloudTotpSetup {
  secret: string;
  uri: string;
  qrSvg: string;
}

export async function cloudTotpStatus(): Promise<CloudTotpStatus> {
  return hubFetch<CloudTotpStatus>('/api/auth/totp/status');
}

export async function cloudTotpSetup(): Promise<CloudTotpSetup> {
  return hubFetch<CloudTotpSetup>('/api/auth/totp/setup', { method: 'POST', body: '{}' });
}

export async function cloudTotpEnable(code: string): Promise<{ enabled: boolean; recoveryCodes: string[] }> {
  return hubFetch<{ enabled: boolean; recoveryCodes: string[] }>('/api/auth/totp/enable', {
    method: 'POST',
    body: JSON.stringify({ code }),
  });
}

export async function cloudTotpDisable(code: string): Promise<{ enabled: boolean }> {
  return hubFetch<{ enabled: boolean }>('/api/auth/totp/disable', {
    method: 'POST',
    body: JSON.stringify({ code }),
  });
}

export async function cloudRegister(email: string, password: string, name: string): Promise<CloudUser> {
  const j = await hubFetch<{ user: CloudUser }>('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({ email, password, name }),
  });
  return j.user;
}

export async function cloudLogout(): Promise<void> {
  await hubFetch('/api/auth/logout', { method: 'POST', body: '{}' });
}

export async function cloudForgot(email: string): Promise<void> {
  await hubFetch('/api/auth/forgot', {
    method: 'POST',
    body: JSON.stringify({ email }),
  });
}

export async function cloudReset(email: string, code: string, newPassword: string): Promise<void> {
  await hubFetch('/api/auth/reset', {
    method: 'POST',
    body: JSON.stringify({ email, code, newPassword }),
  });
}

export async function cloudVerifyEmail(token: string): Promise<CloudUser> {
  const j = await hubFetch<{ user: CloudUser }>('/api/auth/verify', {
    method: 'POST',
    body: JSON.stringify({ token }),
  });
  return j.user;
}

export async function cloudResendVerification(): Promise<{
  sent: boolean;
  fallback?: boolean;
  alreadyVerified?: boolean;
}> {
  return hubFetch('/api/auth/resend-verification', { method: 'POST', body: '{}' });
}

export async function cloudListDevices(): Promise<CloudDevice[]> {
  const j = await hubFetch<{ devices: CloudDevice[] }>('/api/devices');
  return Array.isArray(j.devices) ? j.devices : [];
}

async function fetchClientIpv4(): Promise<string | null> {
  try {
    const ctl = new AbortController();
    const timer = window.setTimeout(() => ctl.abort(), 2500);
    const res = await fetch('https://api4.ipify.org?format=json', { signal: ctl.signal, cache: 'no-store' });
    window.clearTimeout(timer);
    if (!res.ok) return null;
    const j = (await res.json()) as { ip?: string };
    const ip = typeof j.ip === 'string' ? j.ip.trim() : '';
    return /^\d{1,3}(\.\d{1,3}){3}$/.test(ip) ? ip : null;
  } catch {
    return null;
  }
}

export async function cloudListNearby(): Promise<NearbyDevice[]> {
  const j = await hubFetch<{ nearby: NearbyDevice[] }>('/api/devices/nearby');
  const first = Array.isArray(j.nearby) ? j.nearby : [];
  if (first.length > 0) return first;
  // Fallback for dual-stack IPv6 networks (e.g. Digi Wi-Fi) where phone reaches Cloudflare via IPv6
  // while the ESP32 registers pair_sessions with the router's public IPv4.
  const ipv4 = await fetchClientIpv4();
  if (!ipv4) return first;
  const j2 = await hubFetch<{ nearby: NearbyDevice[] }>(`/api/devices/nearby?ipv4=${encodeURIComponent(ipv4)}`);
  return Array.isArray(j2.nearby) ? j2.nearby : first;
}

export async function cloudClaimDevice(code: string, name: string): Promise<CloudDevice> {
  const j = await hubFetch<{ device: CloudDevice }>('/api/devices/claim', {
    method: 'POST',
    body: JSON.stringify({ code, name }),
  });
  return j.device;
}

export async function cloudRenameDevice(deviceId: string, name: string): Promise<CloudDevice> {
  const j = await hubFetch<{ device: CloudDevice }>(`/api/devices/${encodeURIComponent(deviceId)}/rename`, {
    method: 'POST',
    body: JSON.stringify({ name }),
  });
  return j.device;
}

export async function cloudAddMember(
  deviceId: string,
  email: string,
  role: 'owner' | 'installer' | 'member',
): Promise<CloudDevice> {
  const j = await hubFetch<{ device: CloudDevice }>(`/api/devices/${encodeURIComponent(deviceId)}/members`, {
    method: 'POST',
    body: JSON.stringify({ email, role }),
  });
  return j.device;
}

export async function cloudRemoveMember(deviceId: string, userId: string): Promise<CloudDevice> {
  const j = await hubFetch<{ device: CloudDevice }>(
    `/api/devices/${encodeURIComponent(deviceId)}/members/${encodeURIComponent(userId)}`,
    { method: 'DELETE' },
  );
  return j.device;
}

export async function cloudRemoveDevice(deviceId: string): Promise<void> {
  await hubFetch<{ status: string }>(`/api/devices/${encodeURIComponent(deviceId)}`, { method: 'DELETE' });
}

export async function fetchLocalCloudStatus(): Promise<LocalCloudStatus> {
  return apiGet<LocalCloudStatus>('api/cloud/status');
}

export async function startLocalCloudPair(): Promise<{ status: string; pairing: boolean }> {
  return apiPost<{ status: string; pairing: boolean }>('api/cloud/pair');
}

export async function unpairLocalCloud(): Promise<LocalCloudStatus> {
  return apiPost<LocalCloudStatus>('api/cloud/unpair');
}

export interface CloudAuditEvent {
  id: number;
  createdAt: number;
  createdAtIso: string;
  category: string;
  action: string;
  actorUserId: string;
  actorEmail: string;
  actorRole: string;
  actorIp: string;
  deviceId: string;
  deviceName: string;
  target: string;
  outcome: string;
  detail: string;
}

export async function cloudFetchDeviceAudit(
  deviceId: string,
  opts?: { limit?: number; category?: string; q?: string },
): Promise<CloudAuditEvent[]> {
  const params = new URLSearchParams();
  if (opts?.limit) params.set('limit', String(opts.limit));
  if (opts?.category && opts.category !== 'all') params.set('category', opts.category);
  if (opts?.q && opts.q.trim()) params.set('q', opts.q.trim());
  const qs = params.toString();
  const path = `/api/devices/${encodeURIComponent(deviceId)}/audit${qs ? `?${qs}` : ''}`;
  const j = await hubFetch<{ status: string; count: number; events: CloudAuditEvent[] }>(path);
  return Array.isArray(j.events) ? j.events : [];
}

export function cloudDeviceAuditExportUrl(
  deviceId: string,
  format: 'csv' | 'json',
  category?: string,
): string {
  const params = new URLSearchParams({ format, limit: '500' });
  if (category && category !== 'all') params.set('category', category);
  return `/api/devices/${encodeURIComponent(deviceId)}/audit?${params.toString()}`;
}
