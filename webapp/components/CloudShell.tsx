import React, { useCallback, useEffect, useRef, useState } from 'react';
import { HelpCircle, Layers, LogOut, Menu, Plus, RefreshCw, Shield, Trash2, UserCog, Users, WifiOff } from 'lucide-react';
import { AutoScrollText } from './controls';
import {
  cloudAddMember,
  cloudChangePassword,
  cloudClaimDevice,
  cloudForgot,
  cloudListNearby,
  cloudLogin,
  cloudRegister,
  cloudRemoveMember,
  cloudRemoveDevice,
  cloudRenameDevice,
  cloudResendVerification,
  cloudReset,
  cloudTotpDisable,
  cloudTotpEnable,
  cloudTotpSetup,
  cloudTotpStatus,
  type CloudDevice,
  type CloudTotpSetup,
  type CloudTotpStatus,
  type CloudUser,
  type NearbyDevice,
} from '../engine/cloudApi';
import { useDialog } from './controls';

const ROLE_LABELS_RO: Record<string, string> = {
  owner: 'Proprietar',
  member: 'Membru',
  installer: 'Instalator',
};

const ERR_LABELS: Record<string, string> = {
  invalid_email: 'Adresă de email invalidă.',
  password_too_short: 'Parola trebuie să aibă minim 8 caractere.',
  email_exists: 'Există deja un cont cu acest email.',
  invalid_credentials: 'Email sau parolă incorectă.',
  email_not_verified: 'Confirmă mai întâi adresa de email prin link-ul trimis.',
  invalid_or_expired_token: 'Link-ul de confirmare este invalid sau a expirat. Retrimite altul.',
  missing_token: 'Lipsește token-ul de confirmare.',
  invalid_code: 'Introdu codul plăcii (ex. SH-A1B2C3).',
  invalid_or_expired_code: 'Cod invalid sau expirat.',
  code_not_found: 'Placa sau codul nu a fost găsit.',
  code_expired: 'Sesiunea a expirat. Verifică placa online și reîncearcă.',
  code_already_claimed: 'Această placă a fost deja asociată.',
  device_already_claimed: 'Această placă este deja asociată altui cont.',
  device_not_ready: 'Placa nu s-a conectat încă la Cloud. Verifică Wi-Fi-ul și opțiunea Cloud ON.',
  user_not_found: 'Nu există un cont înregistrat cu acest email.',
  cannot_remove_last_owner: 'Dispozitivul trebuie să aibă cel puțin un proprietar.',
  forbidden: 'Doar proprietarul poate face această acțiune.',
  invalid_old_password: 'Parola curentă este incorectă.',
  totp_required: 'Introdu codul 2FA din Google Authenticator.',
  invalid_totp: 'Cod 2FA incorect sau expirat.',
};

export function fmtErr(e: unknown): string {
  const raw = e instanceof Error ? e.message : 'Eroare necunoscută';
  return ERR_LABELS[raw] ?? raw;
}

export const CloudAuthScreen: React.FC<{ onAuthed: (u: CloudUser) => void }> = ({ onAuthed }) => {
  const [mode, setMode] = useState<'login' | 'register' | 'reset'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totpNeeded, setTotpNeeded] = useState(false);
  const [totpCode, setTotpCode] = useState('');
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [resetSent, setResetSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setInfo(null);
    setBusy(true);
    try {
      if (mode === 'login') {
        const u = await cloudLogin(email, password, totpNeeded ? totpCode : undefined);
        onAuthed(u);
      } else if (mode === 'register') {
        const u = await cloudRegister(email, password, name);
        onAuthed(u);
      } else if (!resetSent) {
        await cloudForgot(email);
        setResetSent(true);
        setInfo('Dacă adresa există, codul de 6 caractere a fost trimis pe email (verifică și dosarul Spam).');
      } else {
        await cloudReset(email, code, password);
        setMode('login');
        setResetSent(false);
        setCode('');
        setPassword('');
        setInfo('Parola a fost actualizată. Te poți autentifica.');
      }
    } catch (ex) {
      const rawCode = ex instanceof Error ? ex.message : '';
      if (mode === 'login' && rawCode === 'totp_required') {
        setTotpNeeded(true);
        setInfo('Introdu codul de 6 cifre din Google Authenticator.');
      } else {
        setErr(fmtErr(ex));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto my-10 w-full max-w-sm px-3">
      <div className="sh-card sh-modal-in p-6">
        <div className="text-center">
          <div className="text-[11px] font-semibold uppercase tracking-[0.12em]" style={{ color: 'var(--tint-text)' }}>
            MySmartHome Cloud
          </div>
          <h1 className="mt-1.5 text-xl font-semibold tracking-[-0.02em]">
            {mode === 'login' ? 'Autentificare' : mode === 'register' ? 'Creează cont' : 'Resetare parolă'}
          </h1>
          <p className="mt-1 text-xs" style={{ color: 'var(--muted)' }}>
            {mode === 'login'
              ? 'Acces securizat la sistemul tău de încălzire'
              : mode === 'register'
                ? 'Conectează și controlează locuința de oriunde'
                : 'Primești codul de resetare pe adresa de email'}
          </p>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-1 rounded-xl p-1" style={{ background: 'var(--elev)' }}>
          <button
            type="button"
            onClick={() => { setMode('login'); setErr(null); setInfo(null); }}
            className="min-h-[40px] rounded-lg py-1.5 text-xs font-semibold"
            style={mode === 'login' ? { background: 'var(--surface)', color: 'var(--fg)' } : { color: 'var(--muted)' }}
          >
            Autentificare
          </button>
          <button
            type="button"
            onClick={() => { setMode('register'); setErr(null); setInfo(null); }}
            className="min-h-[40px] rounded-lg py-1.5 text-xs font-semibold"
            style={mode === 'register' ? { background: 'var(--surface)', color: 'var(--fg)' } : { color: 'var(--muted)' }}
          >
            Creează cont
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-2.5">
          {mode === 'register' && (
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Nume (ex. Bogdan)"
              aria-label="Nume"
              autoComplete="name"
              className="min-h-[42px] w-full rounded-xl border px-3 text-sm outline-none"
              style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--fg)' }}
            />
          )}
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Email"
            aria-label="Email"
            autoComplete="username"
            inputMode="email"
            autoCapitalize="none"
            spellCheck={false}
            className="min-h-[42px] w-full rounded-xl border px-3 text-sm outline-none"
            style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--fg)' }}
          />
          {mode === 'reset' && resetSent && (
            <input
              type="text"
              required
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="Cod 6 caractere"
              aria-label="Cod de resetare din email"
              autoComplete="one-time-code"
              className="font-code min-h-[42px] w-full rounded-xl border px-3 text-sm uppercase outline-none"
              style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--fg)' }}
            />
          )}
          {(mode !== 'reset' || resetSent) && (
            <input
              type="password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={mode === 'login' ? 'Parolă' : 'Parolă nouă (min. 8 caractere)'}
              aria-label={mode === 'login' ? 'Parolă' : 'Parolă nouă, minimum 8 caractere'}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              className="min-h-[42px] w-full rounded-xl border px-3 text-sm outline-none"
              style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--fg)' }}
            />
          )}
          {mode === 'login' && totpNeeded && (
            <input
              type="text"
              required
              autoComplete="one-time-code"
              inputMode="text"
              value={totpCode}
              onChange={(e) => setTotpCode(e.target.value)}
              placeholder="Cod 2FA (Google Authenticator / recovery)"
              className="font-code min-h-[42px] w-full rounded-xl border px-3 text-sm outline-none"
              style={{ background: 'var(--elev)', borderColor: 'var(--tint)', color: 'var(--fg)' }}
            />
          )}

          {err && (
            <div role="alert" className="text-xs font-semibold" style={{ color: 'var(--danger)' }}>
              {err}
            </div>
          )}
          {info && (
            <div role="status" className="text-xs font-semibold" style={{ color: 'var(--ok)' }}>
              {info}
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="min-h-[46px] w-full rounded-xl px-4 text-sm font-bold disabled:opacity-50"
            style={{ background: 'var(--tint)', color: 'var(--tint-fg)' }}
          >
            {busy
              ? 'Se procesează…'
              : mode === 'login'
                ? 'Intră în cont'
                : mode === 'register'
                  ? 'Creează cont'
                  : resetSent
                    ? 'Salvează parola nouă'
                    : 'Trimite cod pe email'}
          </button>
        </form>

        <button
          type="button"
          onClick={() => {
            setMode(mode === 'reset' ? 'login' : 'reset');
            setResetSent(false);
            setErr(null);
            setInfo(null);
          }}
          className="mt-2 min-h-[40px] w-full text-center text-xs font-medium underline opacity-75 hover:opacity-100"
          style={{ color: 'var(--muted)' }}
        >
          {mode === 'reset' ? 'Înapoi la autentificare' : 'Ai uitat parola?'}
        </button>

        <div className="mt-3 border-t pt-2.5 text-center text-[11px]" style={{ borderColor: 'var(--border)' }}>
          <a
            href="/guide"
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold underline opacity-85 hover:opacity-100"
            style={{ color: 'var(--tint-text)' }}
          >
            Ghid de instalare &amp; Manual client
          </a>
        </div>
      </div>
    </div>
  );
};

export const CloudVerifyBanner: React.FC<{ user: CloudUser; onToast: (msg: string) => void }> = ({ user, onToast }) => {
  const [busy, setBusy] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  if (user.emailVerified || dismissed) return null;

  const resend = async () => {
    setBusy(true);
    try {
      const res = await cloudResendVerification();
      onToast(res.sent ? `Link retrimis către ${user.email}. Verifică și Spam.` : 'Email indisponibil acum; încearcă mai târziu.');
    } catch (ex) {
      onToast(fmtErr(ex));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="status"
      className="mx-auto mt-2 flex w-full max-w-[1440px] flex-wrap items-center gap-2 rounded-xl border px-3 py-2 text-xs"
      style={{ borderColor: 'var(--warn)', background: 'var(--elev)', color: 'var(--fg)' }}
    >
      <span className="flex-1">
        Confirmă adresa <strong>{user.email}</strong> pentru recuperarea parolei. Placa funcționează și fără confirmare.
      </span>
      <button
        type="button"
        disabled={busy}
        onClick={() => void resend()}
        className="min-h-[32px] rounded-lg px-3 text-xs font-bold disabled:opacity-50"
        style={{ background: 'var(--tint)', color: 'var(--tint-fg)' }}
      >
        Retrimite link
      </button>
      <button
        type="button"
        onClick={() => setDismissed(true)}
        className="min-h-[32px] rounded-lg px-2 text-xs"
        style={{ color: 'var(--muted)' }}
        aria-label="Ascunde"
      >
        ✕
      </button>
    </div>
  );
};

function formatSeenAgo(online: boolean, sec: number | null): string {
  if (online) return 'Online';
  if (sec === null) return 'neconectat';
  if (sec >= 86400) return `acum ${Math.floor(sec / 86400)}z`;
  if (sec >= 3600) return `acum ${Math.floor(sec / 3600)}h`;
  if (sec >= 60) return `acum ${Math.floor(sec / 60)}m`;
  return `acum ${sec}s`;
}

export const CloudOfflineBanner: React.FC<{ device: CloudDevice | null }> = ({ device }) => {
  if (!device || device.online) return null;
  return (
    <div
      className="mx-3 mt-1.5 rounded-2xl border px-3 py-2 text-xs sm:mx-4"
      style={{
        background: 'color-mix(in srgb, var(--danger) 14%, var(--surface))',
        borderColor: 'color-mix(in srgb, var(--danger) 45%, var(--border))',
        color: 'var(--fg)',
      }}
      role="alert"
      data-testid="cloud-offline-banner"
    >
      <div className="mx-auto flex max-w-[1440px] items-center gap-2">
        <WifiOff className="h-4 w-4 shrink-0" style={{ color: 'var(--danger)' }} aria-hidden="true" />
        <span className="leading-snug">
          <strong>Placa „{device.name}” este OFFLINE</strong>{' '}
          ({device.lastSeenSecAgo === null
            ? 'niciun heartbeat primit'
            : device.lastSeenSecAgo >= 3600
              ? `ultimul contact acum ${Math.floor(device.lastSeenSecAgo / 3600)}h ${Math.floor((device.lastSeenSecAgo % 3600) / 60)}m`
              : device.lastSeenSecAgo >= 60
                ? `ultimul contact acum ${Math.floor(device.lastSeenSecAgo / 60)} min`
                : `ultimul contact acum ${device.lastSeenSecAgo}s`}).
          {' '}
          Datele afișate sunt din ultima sincronizare; comenzile remote sunt indisponibile până revine online.
        </span>
      </div>
    </div>
  );
};

export const CloudTopBar: React.FC<{
  user: CloudUser;
  devices: CloudDevice[];
  selectedId: string | null;
  inline?: boolean;
  onSelectDevice: (id: string) => void;
  onDevicesChanged: (devs: CloudDevice[], selectId?: string) => void;
  onLogout: () => void;
  onToast: (msg: string) => void;
  onOpenGuide?: () => void;
}> = ({
  user,
  devices,
  selectedId,
  inline = false,
  onSelectDevice,
  onDevicesChanged,
  onLogout,
  onToast,
  onOpenGuide,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [claimOpen, setClaimOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [confirmRemoveDevice, setConfirmRemoveDevice] = useState(false);
  const claimDialogRef = useDialog(claimOpen, () => setClaimOpen(false));
  const shareDialogRef = useDialog(shareOpen, () => setShareOpen(false));
  const [claimCode, setClaimCode] = useState('');
  const [claimName, setClaimName] = useState('');
  const [nearby, setNearby] = useState<NearbyDevice[]>([]);
  const [scanBusy, setScanBusy] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'member' | 'installer' | 'owner'>('member');
  const [renameDraft, setRenameDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [modalErr, setModalErr] = useState<string | null>(null);

  // Account modal state (password + 2FA TOTP)
  const [oldPw, setOldPw] = useState('');
  const [newPw1, setNewPw1] = useState('');
  const [newPw2, setNewPw2] = useState('');
  const [pwMsg, setPwMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [totpSt, setTotpSt] = useState<CloudTotpStatus | null>(null);
  const [totpSetupData, setTotpSetupData] = useState<CloudTotpSetup | null>(null);
  const [totpVerifyCode, setTotpVerifyCode] = useState('');
  const [totpDisableOpen, setTotpDisableOpen] = useState(false);
  const [totpDisableCode, setTotpDisableCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [totpMsg, setTotpMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const loadAccountTotp = useCallback(async () => {
    try {
      setTotpSt(await cloudTotpStatus());
    } catch {
      setTotpSt(null);
    }
  }, []);

  useEffect(() => {
    if (accountOpen) {
      void loadAccountTotp();
    }
  }, [accountOpen, loadAccountTotp]);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  const current = devices.find((d) => d.id === selectedId) ?? devices[0] ?? null;

  const refreshNearby = useCallback(async () => {
    setScanBusy(true);
    try {
      setNearby(await cloudListNearby());
    } catch {
      setNearby([]);
    } finally {
      setScanBusy(false);
    }
  }, []);

  useEffect(() => {
    if (claimOpen) void refreshNearby();
  }, [claimOpen, refreshNearby]);

  const finishClaim = (dev: CloudDevice) => {
    const next = [...devices.filter((d) => d.id !== dev.id), dev];
    onDevicesChanged(next, dev.id);
    setClaimOpen(false);
    setClaimCode('');
    setClaimName('');
    onToast(`Dispozitivul „${dev.name}” a fost adăugat.`);
  };

  const handleClaim = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setModalErr(null);
    try {
      const dev = await cloudClaimDevice(claimCode, claimName);
      finishClaim(dev);
    } catch (ex) {
      setModalErr(fmtErr(ex));
    } finally {
      setBusy(false);
    }
  };

  const handleClaimNearby = async (codeVal: string) => {
    setBusy(true);
    setModalErr(null);
    try {
      const dev = await cloudClaimDevice(codeVal, claimName);
      finishClaim(dev);
    } catch (ex) {
      setModalErr(fmtErr(ex));
    } finally {
      setBusy(false);
    }
  };

  const handleRename = async () => {
    if (!current || !renameDraft.trim()) return;
    setBusy(true);
    setModalErr(null);
    try {
      const updated = await cloudRenameDevice(current.id, renameDraft.trim());
      onDevicesChanged(devices.map((d) => (d.id === updated.id ? updated : d)));
      onToast('Nume dispozitiv salvat.');
    } catch (ex) {
      setModalErr(fmtErr(ex));
    } finally {
      setBusy(false);
    }
  };

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!current) return;
    setBusy(true);
    setModalErr(null);
    try {
      const updated = await cloudAddMember(current.id, inviteEmail, inviteRole);
      onDevicesChanged(devices.map((d) => (d.id === updated.id ? updated : d)));
      setInviteEmail('');
      onToast('Acces acordat.');
    } catch (ex) {
      setModalErr(fmtErr(ex));
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveMember = async (uid: string) => {
    if (!current) return;
    setBusy(true);
    setModalErr(null);
    try {
      const updated = await cloudRemoveMember(current.id, uid);
      onDevicesChanged(devices.map((d) => (d.id === updated.id ? updated : d)));
    } catch (ex) {
      setModalErr(fmtErr(ex));
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveDevice = async () => {
    if (!current) return;
    setBusy(true);
    setModalErr(null);
    try {
      await cloudRemoveDevice(current.id);
      const rest = devices.filter((d) => d.id !== current.id);
      setConfirmRemoveDevice(false);
      setShareOpen(false);
      onDevicesChanged(rest, rest[0]?.id);
      onToast('Placa a fost eliminată din cont.');
    } catch (ex) {
      setModalErr(fmtErr(ex));
    } finally {
      setBusy(false);
    }
  };

  const handleAccountPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwMsg(null);
    if (newPw1.length < 8) {
      setPwMsg({ ok: false, text: 'Parola nouă trebuie să aibă minim 8 caractere.' });
      return;
    }
    if (newPw1 !== newPw2) {
      setPwMsg({ ok: false, text: 'Confirmarea parolei nu coincide.' });
      return;
    }
    setBusy(true);
    try {
      await cloudChangePassword(oldPw, newPw1);
      setOldPw('');
      setNewPw1('');
      setNewPw2('');
      setPwMsg({ ok: true, text: 'Parola contului a fost schimbată. Celelalte sesiuni au fost deconectate.' });
    } catch (ex) {
      setPwMsg({ ok: false, text: fmtErr(ex) });
    } finally {
      setBusy(false);
    }
  };

  const handleStartTotp = async () => {
    setBusy(true);
    setTotpMsg(null);
    setRecoveryCodes(null);
    try {
      const setup = await cloudTotpSetup();
      setTotpSetupData(setup);
      setTotpVerifyCode('');
    } catch (ex) {
      setTotpMsg({ ok: false, text: fmtErr(ex) });
    } finally {
      setBusy(false);
    }
  };

  const handleEnableTotp = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setTotpMsg(null);
    try {
      const res = await cloudTotpEnable(totpVerifyCode.trim());
      setRecoveryCodes(res.recoveryCodes || []);
      setTotpSetupData(null);
      setTotpVerifyCode('');
      setTotpMsg({ ok: true, text: 'Autentificarea 2FA a fost activată!' });
      await loadAccountTotp();
    } catch (ex) {
      setTotpMsg({ ok: false, text: fmtErr(ex) });
    } finally {
      setBusy(false);
    }
  };

  const handleDisableTotp = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setTotpMsg(null);
    try {
      await cloudTotpDisable(totpDisableCode.trim());
      setTotpDisableOpen(false);
      setTotpDisableCode('');
      setRecoveryCodes(null);
      setTotpMsg({ ok: true, text: 'Autentificarea 2FA a fost dezactivată.' });
      await loadAccountTotp();
    } catch (ex) {
      setTotpMsg({ ok: false, text: fmtErr(ex) });
    } finally {
      setBusy(false);
    }
  };

  const menuDropdown = menuOpen ? (
    <div
      role="menu"
      aria-label="Meniu cont și plăci"
      data-testid="cloud-menu-dropdown"
      className="absolute top-full right-0 z-50 mt-2 w-64 rounded-2xl border p-1.5 shadow-xl"
      style={{ background: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--fg)' }}
    >
      <div className="border-b px-2.5 py-2" style={{ borderColor: 'var(--border)' }}>
        <AutoScrollText as="p" className="text-xs font-semibold">{user.email}</AutoScrollText>
        {user.role === 'superadmin' && (
          <p className="mt-0.5 text-[10px] font-semibold" style={{ color: 'var(--tint-text)' }}>
            Administrator server
          </p>
        )}
      </div>

      <div className="py-1">
        <p className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider" style={{ color: 'var(--muted)' }}>
          Plăci ESP
        </p>
        {devices.length > 0 && (
          <div className="mb-1 space-y-0.5">
            {devices.map((d) => {
              const active = d.id === current?.id;
              return (
                <button
                  key={d.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={active}
                  onClick={() => {
                    onSelectDevice(d.id);
                    setMenuOpen(false);
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-[var(--elev)]"
                  style={
                    active
                      ? { background: 'color-mix(in srgb, var(--tint) 16%, transparent)', fontWeight: 700 }
                      : { fontWeight: 500 }
                  }
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ background: d.online ? 'var(--ok)' : 'var(--muted)' }}
                      aria-hidden="true"
                    />
                    <AutoScrollText className="min-w-0 flex-1">{d.name}</AutoScrollText>
                  </span>
                  <span className="shrink-0 text-[10px]" style={{ color: active ? 'var(--tint-text)' : 'var(--muted)' }}>
                    {formatSeenAgo(d.online, d.lastSeenSecAgo)}
                  </span>
                </button>
              );
            })}
          </div>
        )}
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            setMenuOpen(false);
            setModalErr(null);
            setClaimOpen(true);
          }}
          className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs font-semibold transition-colors hover:bg-[var(--elev)]"
        >
          <Plus className="h-4 w-4 shrink-0" style={{ color: 'var(--tint-text)' }} aria-hidden="true" />
          <span>Adaugă placă</span>
        </button>
        {current && current.role === 'owner' && (
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setMenuOpen(false);
              setModalErr(null);
              setConfirmRemoveDevice(false);
              setRenameDraft(current.name);
              setShareOpen(true);
            }}
            className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs font-semibold transition-colors hover:bg-[var(--elev)]"
          >
            <Users className="h-4 w-4 shrink-0" style={{ color: 'var(--muted)' }} aria-hidden="true" />
            <span>Partajare & redenumire</span>
          </button>
        )}
      </div>

      <div className="border-t py-1" style={{ borderColor: 'var(--border)' }}>
        <p className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider" style={{ color: 'var(--muted)' }}>
          Cont & ajutor
        </p>
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            setMenuOpen(false);
            setPwMsg(null);
            setTotpMsg(null);
            setTotpSetupData(null);
            setTotpDisableOpen(false);
            setAccountOpen(true);
          }}
          className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs font-semibold transition-colors hover:bg-[var(--elev)]"
        >
          <UserCog className="h-4 w-4 shrink-0" style={{ color: 'var(--muted)' }} aria-hidden="true" />
          <span>Contul meu & 2FA</span>
        </button>
        {user.role === 'superadmin' && (
          <a
            href="/admin"
            role="menuitem"
            onClick={() => setMenuOpen(false)}
            className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs font-semibold transition-colors hover:bg-[var(--elev)]"
            style={{ color: 'var(--tint-text)' }}
          >
            <Shield className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Panou Server Admin</span>
          </a>
        )}
        {onOpenGuide ? (
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setMenuOpen(false);
              onOpenGuide();
            }}
            className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs font-semibold transition-colors hover:bg-[var(--elev)]"
          >
            <HelpCircle className="h-4 w-4 shrink-0" style={{ color: 'var(--muted)' }} aria-hidden="true" />
            <span>Ghid de utilizare</span>
          </button>
        ) : (
          <a
            href="/guide"
            target="_blank"
            rel="noopener noreferrer"
            role="menuitem"
            onClick={() => setMenuOpen(false)}
            className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs font-semibold transition-colors hover:bg-[var(--elev)]"
          >
            <HelpCircle className="h-4 w-4 shrink-0" style={{ color: 'var(--muted)' }} aria-hidden="true" />
            <span>Ghid de utilizare</span>
          </a>
        )}
      </div>

      <div className="border-t pt-1" style={{ borderColor: 'var(--border)' }}>
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            setMenuOpen(false);
            onLogout();
          }}
          className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs font-semibold transition-colors hover:bg-[var(--elev)]"
          style={{ color: 'var(--danger)' }}
        >
          <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>Deconectare</span>
        </button>
      </div>
    </div>
  ) : null;

  return (
    <>
      {inline ? (
        <div ref={menuRef} className="relative flex shrink-0 items-center" data-testid="cloud-header-bar">
          <button
            type="button"
            data-testid="cloud-menu-btn"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-label="Meniu cont și plăci ESP"
            title="Meniu & Plăci ESP"
            onClick={() => setMenuOpen((o) => !o)}
            className="sh-spring-tap relative inline-flex h-[40px] w-[40px] shrink-0 items-center justify-center rounded-[16px] sm:h-[44px] sm:w-[44px] sm:rounded-[18px]"
            style={
              menuOpen
                ? { background: 'var(--tint)', color: 'var(--tint-fg)' }
                : { background: 'var(--elev)', color: 'var(--fg)' }
            }
          >
            <Menu className="h-[18px] w-[18px] shrink-0" strokeWidth={1.85} aria-hidden="true" />
          </button>
          {menuDropdown}
        </div>
      ) : (
        <div
          className="relative z-40 border-b px-2.5 py-1.5 text-xs"
          style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
          data-testid="cloud-header-bar"
        >
          <div className="mx-auto flex max-w-[1440px] flex-nowrap items-center justify-between gap-2">
            <div className="flex min-w-0 flex-1 items-center gap-1.5">
              <span className="inline-flex items-center gap-1 font-bold" style={{ color: 'var(--tint-text)' }}>
                <Layers className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                MySmartHome Cloud
              </span>
            </div>

            <div ref={menuRef} className="relative flex shrink-0 items-center gap-2">
              <span className="hidden text-[11px] lg:inline" style={{ color: 'var(--muted)' }}>
                {user.email}
              </span>
              <button
                type="button"
                data-testid="cloud-menu-btn"
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                aria-label="Meniu cont și plăci"
                onClick={() => setMenuOpen((o) => !o)}
                className="sh-spring-tap inline-flex min-h-[34px] items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold"
                style={
                  menuOpen
                    ? { background: 'var(--tint)', borderColor: 'transparent', color: 'var(--tint-fg)' }
                    : { background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--fg)' }
                }
              >
                <Menu className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Meniu</span>
              </button>
              {menuDropdown}
            </div>
          </div>
        </div>
      )}

      {!inline && <CloudOfflineBanner device={current} />}

      {claimOpen && (
        <div
          ref={claimDialogRef}
          role="dialog"
          aria-modal="true"
          aria-label="Adaugă placă SmartHeating"
          className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/55 p-4"
          onClick={(e) => { if (e.target === e.currentTarget) setClaimOpen(false); }}
        >
          <form onSubmit={(e) => void handleClaim(e)} className="sh-card w-full max-w-sm p-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-bold">Adaugă controler MySmartHome</h2>
              <button
                type="button"
                disabled={scanBusy}
                onClick={() => void refreshNearby()}
                className="inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold"
                style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--muted)' }}
              >
                <RefreshCw className={`h-3 w-3 ${scanBusy ? 'animate-spin' : ''}`} aria-hidden="true" />
                <span>Caută</span>
              </button>
            </div>
            <NearbyBoardList
              nearby={nearby}
              scanning={scanBusy}
              busy={busy}
              homeName={claimName}
              onHomeNameChange={setClaimName}
              onClaim={(c) => void handleClaimNearby(c)}
            />
            <p className="mt-3 text-xs" style={{ color: 'var(--muted)' }}>
              {nearby.length > 0
                ? 'Sau introdu manual codul unic al plăcii (SH-XXXXXX):'
                : 'Introdu codul unic al plăcii (tipărit pe cutie / afișat în setup-ul Wi-Fi sau în Setări):'}
            </p>
            <input
              type="text"
              required
              autoFocus={nearby.length === 0}
              value={claimCode}
              onChange={(e) => setClaimCode(e.target.value.toUpperCase())}
              placeholder="Cod placă (ex. SH-A1B2C3)"
              className="font-code mt-2 min-h-[42px] w-full rounded-xl border px-3 text-center text-base font-semibold uppercase tracking-widest outline-none"
              style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--fg)' }}
            />
            {nearby.length === 0 && (
              <input
                type="text"
                value={claimName}
                onChange={(e) => setClaimName(e.target.value)}
                placeholder="Nume locuință / etaj (ex. Parter, Etaj)"
                className="mt-2.5 min-h-[40px] w-full rounded-xl border px-3 text-sm outline-none"
                style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--fg)' }}
              />
            )}
            {modalErr && <p className="mt-2 text-xs font-semibold" style={{ color: 'var(--danger)' }}>{modalErr}</p>}
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setClaimOpen(false)}
                className="rounded-xl border px-3 py-2 text-xs font-semibold"
                style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
              >
                Anulează
              </button>
              <button
                type="submit"
                disabled={busy}
                className="rounded-xl px-4 py-2 text-xs font-bold disabled:opacity-50"
                style={{ background: 'var(--tint)', color: 'var(--tint-fg)' }}
              >
                {busy ? 'Asociez…' : 'Asociază placa'}
              </button>
            </div>
          </form>
        </div>
      )}

      {shareOpen && current && (
        <div
          ref={shareDialogRef}
          role="dialog"
          aria-modal="true"
          aria-label={`Administrare și partajare ${current.name}`}
          className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/55 p-4"
          onClick={(e) => { if (e.target === e.currentTarget) setShareOpen(false); }}
        >
          <div className="sh-card w-full max-w-md p-5">
            <h2 className="text-base font-bold">Administrare &amp; Partajare — {current.name}</h2>

            <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 rounded-xl border px-3 py-2 text-[11px]" style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--muted)' }}>
              <span>
                Serial: <strong className="font-code" style={{ color: 'var(--fg)' }}>{current.serial || '—'}</strong>
              </span>
              <span>
                Local:{' '}
                {current.lanIp ? (
                  <a
                    href={`http://${current.lanIp}`}
                    target="_blank"
                    rel="noreferrer"
                    className="font-code font-semibold underline"
                    style={{ color: 'var(--fg)' }}
                  >
                    http://{current.lanIp}
                  </a>
                ) : (
                  <strong className="font-code" style={{ color: 'var(--fg)' }}>—</strong>
                )}
              </span>
              {current.mdnsHost && (
                <span>
                  mDNS:{' '}
                  <strong className="font-code" style={{ color: 'var(--fg)' }}>
                    http://{current.mdnsHost}.local
                  </strong>
                </span>
              )}
            </div>

            <div className="mt-3 flex gap-2">
              <input
                type="text"
                value={renameDraft}
                onChange={(e) => setRenameDraft(e.target.value)}
                className="min-h-[38px] min-w-0 flex-1 rounded-xl border px-3 text-xs font-semibold outline-none"
                style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--fg)' }}
              />
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRename()}
                className="min-h-[38px] shrink-0 rounded-xl border px-3 text-xs font-semibold"
                style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
              >
                Redenumește
              </button>
            </div>

            <div className="mt-4">
              <div className="text-xs font-bold">Membri cu acces</div>
              <div className="mt-1.5 space-y-1.5">
                {current.members.map((m) => (
                  <div
                    key={m.userId}
                    className="flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs"
                    style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
                  >
                    <span className="min-w-0 break-words">
                      <strong>{m.name}</strong>{' '}
                      <span style={{ color: 'var(--muted)' }}>
                        ({m.email}) · {ROLE_LABELS_RO[m.role] ?? m.role}
                      </span>
                    </span>
                    {m.userId !== user.id && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleRemoveMember(m.userId)}
                        aria-label={`Elimină ${m.email}`}
                        className="shrink-0"
                        style={{ color: 'var(--danger)' }}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <form onSubmit={(e) => void handleInvite(e)} className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center">
              <input
                type="email"
                required
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="Email utilizator înregistrat"
                className="min-h-[38px] w-full min-w-0 rounded-xl border px-3 text-xs outline-none sm:flex-1"
                style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--fg)' }}
              />
              <div className="flex items-center gap-2">
                <select
                  value={inviteRole}
                  onChange={(e) => setInviteRole(e.target.value as 'member' | 'installer' | 'owner')}
                  className="min-h-[38px] flex-1 rounded-xl border px-2.5 text-xs outline-none sm:w-auto sm:flex-none"
                  style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--fg)' }}
                >
                  <option value="member">Membru</option>
                  <option value="installer">Instalator</option>
                  <option value="owner">Co-proprietar</option>
                </select>
                <button
                  type="submit"
                  disabled={busy}
                  className="min-h-[38px] shrink-0 rounded-xl px-4 text-xs font-bold disabled:opacity-50"
                  style={{ background: 'var(--tint)', color: 'var(--tint-fg)' }}
                >
                  Invită
                </button>
              </div>
            </form>

            {modalErr && <p className="mt-2 text-xs font-semibold" style={{ color: 'var(--danger)' }}>{modalErr}</p>}

            {confirmRemoveDevice && (
              <div
                className="mt-3 rounded-xl border p-3 text-xs"
                style={{ background: 'rgba(239,68,68,0.08)', borderColor: 'var(--danger)' }}
              >
                <p className="font-semibold" style={{ color: 'var(--danger)' }}>
                  Elimini placa „{current.name}” ({current.serial}) din cont? Toți utilizatorii își pierd accesul Cloud. Placa funcționează în continuare local și poate fi asociată din nou.
                </p>
                <div className="mt-2 flex items-center gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleRemoveDevice()}
                    className="rounded-lg px-3 py-1.5 text-xs font-bold disabled:opacity-50"
                    style={{ background: 'var(--danger)', color: '#fff' }}
                  >
                    {busy ? 'Elimin…' : 'Da, elimină din cont'}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setConfirmRemoveDevice(false)}
                    className="rounded-lg border px-3 py-1.5 text-xs font-semibold"
                    style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
                  >
                    Anulează
                  </button>
                </div>
              </div>
            )}

            <div className="mt-4 flex items-center justify-between gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmRemoveDevice((v) => !v)}
                className="rounded-xl border px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
                style={{ background: 'var(--elev)', borderColor: 'var(--danger)', color: 'var(--danger)' }}
              >
                Elimină placa din cont
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmRemoveDevice(false);
                  setShareOpen(false);
                }}
                className="rounded-xl border px-3 py-1.5 text-xs font-semibold"
                style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
              >
                Închide
              </button>
            </div>
          </div>
        </div>
      )}

      {accountOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Contul meu"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
          onClick={(e) => { if (e.target === e.currentTarget) setAccountOpen(false); }}
        >
          <div className="sh-card max-h-[88vh] w-full max-w-md overflow-y-auto p-5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold">Contul meu Cloud</h2>
                <p className="text-xs" style={{ color: 'var(--muted)' }}>
                  {user.name ? `${user.name} · ` : ''}{user.email}
                </p>
              </div>
              <span
                className="rounded-full border px-2 py-0.5 text-[10.5px] font-semibold"
                style={{
                  background: 'var(--elev)',
                  borderColor: user.emailVerified ? 'var(--ok)' : 'var(--warn)',
                  color: user.emailVerified ? 'var(--ok)' : 'var(--warn)',
                }}
              >
                {user.emailVerified ? 'Email verificat' : 'Neverificat'}
              </span>
            </div>

            <form onSubmit={(e) => void handleAccountPasswordSubmit(e)} className="mt-4 space-y-2 border-t pt-3.5" style={{ borderColor: 'var(--border)' }}>
              <div className="text-xs font-bold">Schimbare parolă Cloud</div>
              <input
                type="password"
                required
                autoComplete="current-password"
                value={oldPw}
                onChange={(e) => setOldPw(e.target.value)}
                placeholder="Parola curentă"
                className="min-h-[38px] w-full rounded-xl border px-3 text-xs outline-none"
                style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--fg)' }}
              />
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <input
                  type="password"
                  required
                  minLength={8}
                  autoComplete="new-password"
                  value={newPw1}
                  onChange={(e) => setNewPw1(e.target.value)}
                  placeholder="Parolă nouă (min. 8)"
                  className="min-h-[38px] w-full rounded-xl border px-3 text-xs outline-none"
                  style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--fg)' }}
                />
                <input
                  type="password"
                  required
                  minLength={8}
                  autoComplete="new-password"
                  value={newPw2}
                  onChange={(e) => setNewPw2(e.target.value)}
                  placeholder="Confirmă parola"
                  className="min-h-[38px] w-full rounded-xl border px-3 text-xs outline-none"
                  style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--fg)' }}
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="min-h-[36px] rounded-xl px-4 text-xs font-bold disabled:opacity-50"
                style={{ background: 'var(--tint)', color: 'var(--tint-fg)' }}
              >
                {busy ? 'Se salvează…' : 'Actualizează parola'}
              </button>
              {pwMsg && (
                <p className="text-xs font-semibold" style={{ color: pwMsg.ok ? 'var(--ok)' : 'var(--danger)' }}>
                  {pwMsg.text}
                </p>
              )}
            </form>

            <div className="mt-4 space-y-2.5 border-t pt-3.5" style={{ borderColor: 'var(--border)' }}>
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-bold">Autentificare în 2 pași (2FA)</div>
                  <div className="text-[11px]" style={{ color: 'var(--muted)' }}>
                    {totpSt?.enabled
                      ? `Activă · ${totpSt.recoveryRemaining ?? 0} coduri de urgență rămase`
                      : 'Opțională · Google Authenticator / Authy'}
                  </div>
                </div>
                {totpSt && !totpSt.enabled && !totpSetupData && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleStartTotp()}
                    className="rounded-xl border px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
                    style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
                  >
                    Configurează 2FA
                  </button>
                )}
                {totpSt?.enabled && !totpDisableOpen && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setTotpDisableOpen(true)}
                    className="rounded-xl border px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
                    style={{ background: 'var(--elev)', borderColor: 'var(--danger)', color: 'var(--danger)' }}
                  >
                    Dezactivează
                  </button>
                )}
              </div>

              {totpSetupData && (
                <form onSubmit={(e) => void handleEnableTotp(e)} className="space-y-2 rounded-xl border p-3 text-xs" style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}>
                  <div
                    className="inline-block rounded-xl bg-white p-2.5"
                    dangerouslySetInnerHTML={{ __html: totpSetupData.qrSvg }}
                  />
                  <div className="text-[11px]" style={{ color: 'var(--muted)' }}>
                    Cheie manuală: <code className="font-code font-bold" style={{ color: 'var(--fg)' }}>{totpSetupData.secret}</code>
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      required
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      value={totpVerifyCode}
                      onChange={(e) => setTotpVerifyCode(e.target.value)}
                      placeholder="Cod 6 cifre"
                      className="font-code min-h-[36px] min-w-0 flex-1 rounded-lg border px-2.5 text-xs outline-none"
                      style={{ background: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--fg)' }}
                    />
                    <button
                      type="submit"
                      disabled={busy}
                      className="rounded-lg px-3 py-1.5 text-xs font-bold disabled:opacity-50"
                      style={{ background: 'var(--tint)', color: 'var(--tint-fg)' }}
                    >
                      Activează
                    </button>
                  </div>
                </form>
              )}

              {totpDisableOpen && (
                <form onSubmit={(e) => void handleDisableTotp(e)} className="flex flex-wrap items-center gap-2 rounded-xl border p-2.5 text-xs" style={{ background: 'var(--elev)', borderColor: 'var(--danger)' }}>
                  <input
                    type="text"
                    required
                    inputMode="text"
                    value={totpDisableCode}
                    onChange={(e) => setTotpDisableCode(e.target.value)}
                    placeholder="Cod 2FA sau recovery"
                    className="font-code min-h-[34px] min-w-0 flex-1 rounded-lg border px-2.5 text-xs outline-none"
                    style={{ background: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--fg)' }}
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="rounded-lg px-3 py-1.5 text-xs font-bold disabled:opacity-50"
                    style={{ background: 'var(--danger)', color: '#fff' }}
                  >
                    Confirmă
                  </button>
                  <button
                    type="button"
                    onClick={() => setTotpDisableOpen(false)}
                    className="rounded-lg border px-2.5 py-1.5 text-xs font-semibold"
                    style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
                  >
                    Anulează
                  </button>
                </form>
              )}

              {recoveryCodes && recoveryCodes.length > 0 && (
                <div className="rounded-xl border p-3 text-xs" style={{ background: 'var(--elev)', borderColor: 'var(--warn)' }}>
                  <div className="font-bold" style={{ color: 'var(--warn)' }}>
                    Salvează codurile de urgență (afișate o singură dată):
                  </div>
                  <pre className="font-code mt-1.5 rounded-lg p-2 text-[11px]" style={{ background: 'var(--surface)' }}>
                    {recoveryCodes.join('\n')}
                  </pre>
                </div>
              )}

              {totpMsg && (
                <p className="text-xs font-semibold" style={{ color: totpMsg.ok ? 'var(--ok)' : 'var(--danger)' }}>
                  {totpMsg.text}
                </p>
              )}
            </div>

            <div className="mt-4 flex justify-end border-t pt-3" style={{ borderColor: 'var(--border)' }}>
              <button
                type="button"
                onClick={() => setAccountOpen(false)}
                className="rounded-xl border px-4 py-1.5 text-xs font-semibold"
                style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
              >
                Închide
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

const NearbyBoardList: React.FC<{
  nearby: NearbyDevice[];
  scanning: boolean;
  busy: boolean;
  homeName: string;
  onHomeNameChange: (v: string) => void;
  onClaim: (code: string) => void;
}> = ({ nearby, scanning, busy, homeName, onHomeNameChange, onClaim }) => {
  if (scanning && nearby.length === 0) {
    return (
      <div
        className="mt-3 rounded-xl border px-3 py-2 text-xs"
        style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--muted)' }}
      >
        Caut controlere în rețeaua ta…
      </div>
    );
  }
  if (nearby.length === 0) return null;

  return (
    <div
      className="mt-3 space-y-2 rounded-xl border p-3 text-left"
      style={{ background: 'var(--elev)', borderColor: 'var(--tint)' }}
    >
      <div className="text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--tint-text)' }}>
        Plăci detectate în rețeaua ta ({nearby.length})
      </div>
      <input
        type="text"
        value={homeName}
        onChange={(e) => onHomeNameChange(e.target.value)}
        placeholder="Nume locuință (ex. Casa mea)"
        className="min-h-[36px] w-full rounded-lg border px-2.5 text-xs outline-none"
        style={{ background: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--fg)' }}
      />
      {nearby.map((d) => (
        <div
          key={d.serial || d.code}
          className="flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2"
          style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
        >
          <div className="min-w-0">
            <AutoScrollText as="div" className="text-xs font-bold">{d.name || 'MySmartHome'}</AutoScrollText>
            <AutoScrollText as="div" className="font-code text-[11px]" style={{ color: 'var(--muted)' }}>
              {d.serial}
              {d.lanIp ? ` • ${d.lanIp}` : ''}
            </AutoScrollText>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => onClaim(d.code)}
            className="shrink-0 rounded-lg px-3 py-1.5 text-xs font-bold disabled:opacity-50"
            style={{ background: 'var(--tint)', color: 'var(--tint-fg)', boxShadow: '0 1px 2px rgba(0,0,0,0.18)' }}
          >
            {busy ? 'Asociez…' : 'Asociază automat'}
          </button>
        </div>
      ))}
    </div>
  );
};

export const CloudEmptyDevices: React.FC<{ onClaimed: (dev: CloudDevice) => void }> = ({ onClaimed }) => {
  const [code, setCode] = useState(() => {
    try {
      const q = new URLSearchParams(window.location.search).get('claim') || '';
      return q.trim().toUpperCase().slice(0, 12);
    } catch {
      return '';
    }
  });
  const [name, setName] = useState('');
  const [nearby, setNearby] = useState<NearbyDevice[]>([]);
  const [scanBusy, setScanBusy] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const refreshNearby = useCallback(async () => {
    setScanBusy(true);
    try {
      setNearby(await cloudListNearby());
    } catch {
      setNearby([]);
    } finally {
      setScanBusy(false);
    }
  }, []);

  useEffect(() => {
    void refreshNearby();
  }, [refreshNearby]);

  const claimWithCode = async (targetCode: string) => {
    setBusy(true);
    setErr(null);
    try {
      const dev = await cloudClaimDevice(targetCode, name);
      if (window.location.search.includes('claim=')) {
        const u = new URL(window.location.href);
        u.searchParams.delete('claim');
        window.history.replaceState({}, '', u.toString());
      }
      onClaimed(dev);
    } catch (ex) {
      setErr(fmtErr(ex));
    } finally {
      setBusy(false);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    await claimWithCode(code);
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="sh-card mx-auto my-10 max-w-sm p-6 text-center">
      <RefreshCw className={`mx-auto h-6 w-6 opacity-70 ${scanBusy ? 'animate-spin' : ''}`} aria-hidden="true" />
      <h2 className="mt-2.5 text-base font-semibold tracking-[-0.015em]">Asociază primul controler</h2>
      <p className="mt-1 text-xs" style={{ color: 'var(--muted)' }}>
        Conectează unitatea la contul tău MySmartHome Cloud.
      </p>

      <NearbyBoardList
        nearby={nearby}
        scanning={scanBusy}
        busy={busy}
        homeName={name}
        onHomeNameChange={setName}
        onClaim={(c) => void claimWithCode(c)}
      />

      {err && <p className="mt-2 text-xs font-semibold" style={{ color: 'var(--danger)' }}>{err}</p>}

      <button
        type="button"
        disabled={scanBusy}
        onClick={() => void refreshNearby()}
        className="mt-3 text-[11px] font-semibold underline opacity-80 hover:opacity-100"
        style={{ color: 'var(--tint-text)' }}
      >
        {scanBusy ? 'Caut în rețea…' : 'Caută din nou în rețeaua mea'}
      </button>

      {nearby.length > 0 ? (
        <details className="mt-3 text-left">
          <summary className="cursor-pointer text-center text-[11px] font-medium opacity-75" style={{ color: 'var(--muted)' }}>
            Sau asociază manual cu codul plăcii (SH-XXXXXX)
          </summary>
          <div className="mt-2 space-y-2">
            <input
              type="text"
              required={nearby.length === 0}
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="Cod placă (ex. SH-A1B2C3)"
              className="font-code min-h-[40px] w-full rounded-xl border px-3 text-center text-sm font-semibold uppercase tracking-widest outline-none"
              style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--fg)' }}
            />
            <button
              type="submit"
              disabled={busy || !code.trim()}
              className="min-h-[38px] w-full rounded-xl border px-4 text-xs font-bold disabled:opacity-50"
              style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--fg)' }}
            >
              {busy ? 'Asociez…' : 'Asociază manual'}
            </button>
          </div>
        </details>
      ) : (
        <>
          <p className="mt-2 text-xs leading-relaxed" style={{ color: 'var(--muted)' }}>
            Introdu codul de asociere (6 caractere) sau serialul unității (<code className="font-code">SH-XXXXXX</code>) afișat în configurarea Wi-Fi (<code className="font-code">/wifi</code>) sau în <code className="font-code">http://smartheating.local</code> → Setări:
          </p>
          {!scanBusy && (
            <p className="mt-1 text-[11px] leading-relaxed opacity-80" style={{ color: 'var(--muted)' }}>
              Nu apare automat? Dezactivează datele mobile sau VPN-ul și asigură-te că telefonul este pe același Wi-Fi cu unitatea.
            </p>
          )}
          <input
            type="text"
            required
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            placeholder="Cod unitate (ex. SH-A1B2C3)"
            className="font-code mt-3 min-h-[42px] w-full rounded-xl border px-3 text-center text-base font-semibold uppercase tracking-widest outline-none"
            style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--fg)' }}
          />
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Nume locuință / etaj (ex. Parter, Etaj)"
            className="mt-2 min-h-[40px] w-full rounded-xl border px-3 text-sm outline-none"
            style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--fg)' }}
          />
          <button
            type="submit"
            disabled={busy}
            className="mt-3 min-h-[40px] w-full rounded-xl px-4 text-xs font-bold disabled:opacity-50"
            style={{ background: 'var(--tint)', color: 'var(--tint-fg)' }}
          >
            {busy ? 'Asociez…' : 'Asociază placa'}
          </button>
        </>
      )}

      <div className="mt-3 text-[11px]">
        <a href="/guide" target="_blank" rel="noopener noreferrer" className="font-semibold underline" style={{ color: 'var(--tint-text)' }}>
          Ghid de instalare pas cu pas
        </a>
      </div>
    </form>
  );
};
