import React, { useCallback, useEffect, useState } from 'react';
import { HelpCircle, Layers, LogOut, Plus, RefreshCw, Settings, Trash2, WifiOff } from 'lucide-react';
import {
  cloudAddMember,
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
  type CloudDevice,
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
};

export function fmtErr(e: unknown): string {
  const raw = e instanceof Error ? e.message : 'Eroare necunoscută';
  return ERR_LABELS[raw] ?? raw;
}

export const CloudAuthScreen: React.FC<{ onAuthed: (u: CloudUser) => void }> = ({ onAuthed }) => {
  const [mode, setMode] = useState<'login' | 'register' | 'reset'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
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
        const u = await cloudLogin(email, password);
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
      setErr(fmtErr(ex));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto my-10 w-full max-w-sm px-3">
      <div className="sh-card sh-modal-in p-6">
        <div className="text-center">
          <div className="text-[11px] font-semibold uppercase tracking-[0.12em]" style={{ color: 'var(--tint-text)' }}>
            SmartHeat Cloud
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

export const CloudTopBar: React.FC<{
  user: CloudUser;
  devices: CloudDevice[];
  selectedId: string | null;
  onSelectDevice: (id: string) => void;
  onDevicesChanged: (devs: CloudDevice[], selectId?: string) => void;
  onLogout: () => void;
  onToast: (msg: string) => void;
}> = ({ user, devices, selectedId, onSelectDevice, onDevicesChanged, onLogout, onToast }) => {
  const [claimOpen, setClaimOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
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
    const ok = window.confirm(
      `Elimini placa „${current.name}” (${current.serial}) din cont? Toți utilizatorii își pierd accesul Cloud. Placa funcționează în continuare local și poate fi asociată din nou.`,
    );
    if (!ok) return;
    setBusy(true);
    setModalErr(null);
    try {
      await cloudRemoveDevice(current.id);
      const rest = devices.filter((d) => d.id !== current.id);
      setShareOpen(false);
      onDevicesChanged(rest, rest[0]?.id);
      onToast('Placa a fost eliminată din cont.');
    } catch (ex) {
      setModalErr(fmtErr(ex));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div
        className="border-b px-2.5 py-1.5 text-xs"
        style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
        data-testid="cloud-header-bar"
      >
        <div className="mx-auto flex max-w-[1440px] flex-nowrap items-center justify-between gap-1.5">
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <span className="hidden items-center gap-1 font-bold sm:inline-flex" style={{ color: 'var(--tint-text)' }}>
              <Layers className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              Cloud
            </span>
            {devices.length > 0 && (
              <select
                aria-label="Selectează locuința"
                value={current?.id ?? ''}
                onChange={(e) => onSelectDevice(e.target.value)}
                className="min-h-[32px] min-w-0 flex-1 truncate rounded-lg border px-2 py-0.5 text-xs font-semibold outline-none sm:max-w-[260px] sm:flex-initial"
                style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--fg)' }}
              >
                {devices.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.online ? '● ' : '○ '}
                    {d.name} ({formatSeenAgo(d.online, d.lastSeenSecAgo)})
                  </option>
                ))}
              </select>
            )}
            {current && !current.supportsCommands && (
              <span
                className="shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] font-semibold"
                style={{ borderColor: 'var(--warn)', color: 'var(--warn)' }}
                title="Placa rulează o versiune anterioară (doar citire). Actualizează software-ul pentru control de la distanță."
              >
                Doar citire
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
            <button
              type="button"
              aria-label="Adaugă placă"
              title="Adaugă placă"
              onClick={() => { setModalErr(null); setClaimOpen(true); }}
              className="inline-flex h-8 w-8 items-center justify-center gap-1 rounded-lg border font-semibold sm:w-auto sm:px-2.5"
              style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
            >
              <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline">Adaugă placă</span>
            </button>
            {current && current.role === 'owner' && (
              <button
                type="button"
                aria-label="Setări placă / Partajare"
                title="Setări placă / Partajare"
                onClick={() => {
                  setModalErr(null);
                  setRenameDraft(current.name);
                  setShareOpen(true);
                }}
                className="inline-flex h-8 w-8 items-center justify-center gap-1 rounded-lg border font-semibold sm:w-auto sm:px-2.5"
                style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
              >
                <Settings className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="hidden sm:inline">Setări</span>
              </button>
            )}
            <a
              href="/guide"
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Ghid"
              title="Ghid"
              className="inline-flex h-8 w-8 items-center justify-center gap-1 rounded-lg border font-semibold sm:w-auto sm:px-2.5"
              style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--fg)' }}
            >
              <HelpCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline">Ghid</span>
            </a>
            <span className="hidden lg:inline" style={{ color: 'var(--muted)' }}>
              {user.email}
            </span>
            <button
              type="button"
              aria-label="Deconectare"
              title="Deconectare"
              onClick={onLogout}
              className="inline-flex h-8 w-8 items-center justify-center gap-1 rounded-lg border font-semibold sm:w-auto sm:px-2.5"
              style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--muted)' }}
            >
              <LogOut className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline">Deconectare</span>
            </button>
          </div>
        </div>
      </div>

      {current && !current.online && (
        <div
          className="border-b px-3 py-2 text-xs"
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
              <strong>Placa „{current.name}” este OFFLINE</strong>
              {' '}
              ({current.lastSeenSecAgo === null
                ? 'niciun heartbeat primit'
                : current.lastSeenSecAgo >= 3600
                  ? `ultimul contact acum ${Math.floor(current.lastSeenSecAgo / 3600)}h ${Math.floor((current.lastSeenSecAgo % 3600) / 60)}m`
                  : current.lastSeenSecAgo >= 60
                    ? `ultimul contact acum ${Math.floor(current.lastSeenSecAgo / 60)} min`
                    : `ultimul contact acum ${current.lastSeenSecAgo}s`}).
              {' '}
              Datele afișate sunt din ultima sincronizare; comenzile remote sunt indisponibile până revine online.
            </span>
          </div>
        </div>
      )}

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
              <h2 className="text-base font-bold">Adaugă placă SmartHeating</h2>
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

            <div className="mt-4 flex items-center justify-between gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRemoveDevice()}
                className="rounded-xl border px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
                style={{ background: 'var(--elev)', borderColor: 'var(--danger)', color: 'var(--danger)' }}
              >
                Elimină placa din cont
              </button>
              <button
                type="button"
                onClick={() => setShareOpen(false)}
                className="rounded-xl border px-3 py-1.5 text-xs font-semibold"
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
        Caut plăci SmartHeating în rețeaua ta…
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
            <div className="truncate text-xs font-bold">{d.name || 'SmartHeating'}</div>
            <div className="font-code truncate text-[11px]" style={{ color: 'var(--muted)' }}>
              {d.serial}
              {d.lanIp ? ` • ${d.lanIp}` : ''}
            </div>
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
        Conectează unitatea la contul tău SmartHeat Cloud.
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
