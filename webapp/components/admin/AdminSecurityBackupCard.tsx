import React from 'react';
import { Download, FileJson, Power, RotateCcw, Upload, Wifi } from 'lucide-react';
import { clearAllHistoryData, triggerFactoryReset } from '../../engine/esp32Api';

interface ImportReport {
  ok: boolean;
  error?: string;
  applied: string[];
  skipped: Array<{ name: string; reason: string }>;
}

interface AdminSecurityBackupCardProps {
  techMode: boolean;
  liveMode: boolean;
  isCloudMode: boolean;
  readOnly?: boolean;
  onLogout?: () => void;
  onRebootBoard?: () => Promise<void> | void;
  onChangeAdminPassword?: (oldPass: string, newPass: string) => Promise<{ ok: boolean; error?: string }>;
  onImportConfig: (json: string) => ImportReport;
  handleExportDownload: () => void;
  handleLoadExportIntoEditor: () => void;
  showJsonImport: boolean;
  setShowJsonImport: React.Dispatch<React.SetStateAction<boolean>>;
  importText: string;
  setImportText: (v: string) => void;
  importReport: ImportReport | null;
  setImportReport: (r: ImportReport | null) => void;
  rebootConfirm: boolean;
  setRebootConfirm: (v: boolean) => void;
  rebootBusy: boolean;
  setRebootBusy: (v: boolean) => void;
  dataResetStep: 0 | 1;
  setDataResetStep: React.Dispatch<React.SetStateAction<0 | 1>>;
  dataResetBusy: boolean;
  setDataResetBusy: (v: boolean) => void;
  dataResetMsg: { ok: boolean; text: string } | null;
  setDataResetMsg: (m: { ok: boolean; text: string } | null) => void;
  factoryStep: 0 | 1 | 2;
  setFactoryStep: React.Dispatch<React.SetStateAction<0 | 1 | 2>>;
  factoryBusy: boolean;
  setFactoryBusy: (v: boolean) => void;
  factoryMsg: { ok: boolean; text: string } | null;
  setFactoryMsg: (m: { ok: boolean; text: string } | null) => void;
  lanLockEnabled: boolean;
  setLanLockEnabled: (v: boolean) => void;
  lanLockBusy: boolean;
  setLanLockBusy: (v: boolean) => void;
  showLanPassForm: boolean;
  setShowLanPassForm: React.Dispatch<React.SetStateAction<boolean>>;
  lanNewPass: string;
  setLanNewPass: (v: string) => void;
  oldPass: string;
  setOldPass: (v: string) => void;
  newPass1: string;
  setNewPass1: (v: string) => void;
  newPass2: string;
  setNewPass2: (v: string) => void;
  passBusy: boolean;
  setPassBusy: (v: boolean) => void;
  passMsg: { ok: boolean; text: string } | null;
  setPassMsg: (m: { ok: boolean; text: string } | null) => void;
}

export const AdminSecurityBackupCard: React.FC<AdminSecurityBackupCardProps> = ({
  techMode,
  liveMode,
  isCloudMode,
  readOnly = false,
  onLogout,
  onRebootBoard,
  onChangeAdminPassword,
  onImportConfig,
  handleExportDownload,
  handleLoadExportIntoEditor,
  showJsonImport,
  setShowJsonImport,
  importText,
  setImportText,
  importReport,
  setImportReport,
  rebootConfirm,
  setRebootConfirm,
  rebootBusy,
  setRebootBusy,
  dataResetStep,
  setDataResetStep,
  dataResetBusy,
  setDataResetBusy,
  dataResetMsg,
  setDataResetMsg,
  factoryStep,
  setFactoryStep,
  factoryBusy,
  setFactoryBusy,
  factoryMsg,
  setFactoryMsg,
  lanLockEnabled,
  setLanLockEnabled,
  lanLockBusy,
  setLanLockBusy,
  showLanPassForm,
  setShowLanPassForm,
  lanNewPass,
  setLanNewPass,
  oldPass,
  setOldPass,
  newPass1,
  setNewPass1,
  newPass2,
  setNewPass2,
  passBusy,
  setPassBusy,
  passMsg,
  setPassMsg,
}) => (
  <section className="sh-card p-4" aria-label="Securitate și backup configurație">
    <div>
      <h2 className="text-sm font-bold">
        {techMode ? 'Securitate & Backup Configurație' : 'Dispozitiv, Backup & Acces'}
      </h2>
      <p className="mt-0.5 text-[11px]" style={{ color: 'var(--muted)' }}>
        {techMode ? (
          <>
            Parolă acces local (fallback: buton fizic <strong>BOOT</strong> 10s pe ESP32) și export/import rapid JSON.
          </>
        ) : (
          'Copie de siguranță a setărilor și administrare conexiune locală.'
        )}
      </p>
    </div>

    <div
      className={`mt-3 grid gap-2 ${
        !isCloudMode && onLogout
          ? 'grid-cols-2 sm:grid-cols-4'
          : !isCloudMode || onLogout
            ? 'grid-cols-3'
            : 'grid-cols-2'
      }`}
    >
      {!isCloudMode && (
        <a
          href="wifi"
          target="_blank"
          rel="noopener noreferrer"
          className="sh-spring-tap inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-xl border px-2 py-1.5 text-center text-[11px] font-semibold leading-tight sm:text-xs"
          style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
        >
          <Wifi className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Configurare Wi-Fi</span>
        </a>
      )}
      <button
        type="button"
        onClick={handleExportDownload}
        className="sh-spring-tap inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-xl border px-2 py-1.5 text-center text-[11px] font-semibold leading-tight sm:text-xs"
        style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
      >
        <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>{techMode ? 'Export JSON' : 'Salvează backup'}</span>
      </button>
      <button
        type="button"
        disabled={readOnly}
        onClick={() => setShowJsonImport((v) => !v)}
        className="sh-spring-tap inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-xl border px-2 py-1.5 text-center text-[11px] font-semibold leading-tight disabled:cursor-not-allowed disabled:opacity-50 sm:text-xs"
        style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
      >
        <FileJson className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>{techMode ? 'Import JSON' : 'Încarcă backup'}</span>
      </button>
      {onLogout && (
        <button
          type="button"
          onClick={onLogout}
          className="sh-spring-tap inline-flex min-h-[38px] w-full items-center justify-center rounded-xl border px-2 py-1.5 text-center text-[11px] font-semibold leading-tight sm:text-xs"
          style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--danger)' }}
        >
          Deconectare
        </button>
      )}
    </div>

    {liveMode && onRebootBoard && (
      <div
        className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t pt-3 sm:flex-nowrap sm:gap-3"
        style={{ borderColor: 'var(--border)' }}
      >
        <span className="min-w-0 text-[11px]" style={{ color: 'var(--muted)' }}>
          Repornire controler (permisă doar cu centrala oprită)
        </span>
        {!rebootConfirm ? (
          <button
            type="button"
            disabled={readOnly || rebootBusy}
            onClick={() => setRebootConfirm(true)}
            className="sh-spring-tap inline-flex min-h-[34px] shrink-0 items-center justify-center gap-1.5 rounded-xl border px-3 py-1 text-[11px] font-semibold whitespace-nowrap disabled:opacity-50"
            style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
          >
            <Power className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Repornește placa</span>
          </button>
        ) : (
          <div className="inline-flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              disabled={rebootBusy}
              onClick={() => {
                setRebootBusy(true);
                void Promise.resolve(onRebootBoard()).finally(() => {
                  setRebootBusy(false);
                  setRebootConfirm(false);
                });
              }}
              className="min-h-[32px] rounded-lg px-2.5 py-1 text-[11px] font-bold disabled:opacity-50"
              style={{ background: 'var(--warn)', color: '#111' }}
            >
              {rebootBusy ? 'Repornesc…' : 'Da, repornește'}
            </button>
            <button
              type="button"
              disabled={rebootBusy}
              onClick={() => setRebootConfirm(false)}
              className="min-h-[32px] rounded-lg border px-2.5 py-1 text-[11px] font-semibold"
              style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
            >
              Anulează
            </button>
          </div>
        )}
      </div>
    )}

    {liveMode && (
      <div
        className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t pt-3 sm:flex-nowrap sm:gap-3"
        style={{ borderColor: 'var(--border)' }}
      >
        <span className="min-w-0 text-[11px]" style={{ color: 'var(--muted)' }}>
          Grafice, gaz, index și evenimente
        </span>
        <button
          type="button"
          disabled={readOnly || dataResetBusy}
          onClick={() => {
            setDataResetMsg(null);
            setDataResetStep((s) => (s === 0 ? 1 : 0));
          }}
          className="sh-spring-tap inline-flex min-h-[34px] shrink-0 items-center justify-center gap-1.5 rounded-xl border px-3 py-1 text-[11px] font-semibold whitespace-nowrap disabled:opacity-50"
          style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--warn)' }}
        >
          <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Resetează date</span>
        </button>
      </div>
    )}

    {liveMode && dataResetStep === 1 && (
      <div
        className="mt-3 rounded-xl border p-3 text-xs"
        style={{ background: 'rgba(245,158,11,0.08)', borderColor: 'var(--warn)' }}
      >
        <p className="font-semibold" style={{ color: 'var(--warn)' }}>
          Șterge istoricul de temperaturi (24h/5d), citirile și indexul contorului de gaz, timpii de ardere, calibrările și evenimentele. Zonele, senzorii, Wi-Fi-ul și contul Cloud rămân intacte.
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={dataResetBusy}
            onClick={() => {
              setDataResetBusy(true);
              setDataResetMsg(null);
              void clearAllHistoryData()
                .then((r) => {
                  if (r?.status === 'ok') {
                    setDataResetMsg({
                      ok: true,
                      text:
                        r.scope === 'all'
                          ? 'Istoricul, consumul, indexul de gaz și calibrările au fost resetate.'
                          : 'Graficele și istoricul cloud au fost șterse. Pentru ștergerea completă a indexului de gaz și a calibrărilor este necesar update de firmware.',
                    });
                    setDataResetStep(0);
                  } else {
                    setDataResetMsg({
                      ok: false,
                      text: r?.error || 'Eroare la resetarea istoricului.',
                    });
                  }
                })
                .catch((e: unknown) => {
                  setDataResetMsg({
                    ok: false,
                    text: e instanceof Error ? e.message : 'Eroare de rețea.',
                  });
                })
                .finally(() => setDataResetBusy(false));
            }}
            className="min-h-[32px] rounded-lg px-3 py-1 text-[11px] font-bold disabled:opacity-50"
            style={{ background: 'var(--warn)', color: '#111' }}
          >
            {dataResetBusy ? 'Se resetează...' : 'Da, resetează datele'}
          </button>
          <button
            type="button"
            disabled={dataResetBusy}
            onClick={() => setDataResetStep(0)}
            className="min-h-[32px] rounded-lg border px-3 py-1 text-[11px] font-semibold"
            style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
          >
            Anulează
          </button>
        </div>
      </div>
    )}

    {dataResetMsg && (
      <p
        className="mt-2 text-[11px] font-semibold"
        style={{ color: dataResetMsg.ok ? 'var(--ok)' : 'var(--danger)' }}
      >
        {dataResetMsg.text}
      </p>
    )}

    {liveMode && (
      <div
        className="mt-3 flex items-center justify-between gap-3 border-t pt-3"
        style={{ borderColor: 'var(--border)' }}
      >
        <span className="min-w-0 text-[11px]" style={{ color: 'var(--muted)' }}>
          Ștergere completă setări și Wi-Fi
        </span>
        <button
          type="button"
          disabled={readOnly || factoryBusy}
          onClick={() => {
            setFactoryMsg(null);
            setFactoryStep((s) => (s === 0 ? 1 : 0));
          }}
          className="sh-spring-tap inline-flex min-h-[34px] shrink-0 items-center justify-center gap-1.5 rounded-xl border px-3 py-1 text-[11px] font-semibold whitespace-nowrap disabled:opacity-50"
          style={{ background: 'var(--elev)', borderColor: 'var(--danger)', color: 'var(--danger)' }}
        >
          <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Resetare la fabrică</span>
        </button>
      </div>
    )}

    {liveMode && factoryStep > 0 && (
      <div
        className="mt-3 rounded-xl border p-3 text-xs"
        style={{ background: 'rgba(239,68,68,0.08)', borderColor: 'var(--danger)' }}
      >
        <p className="font-semibold" style={{ color: 'var(--danger)' }}>
          {factoryStep === 1
            ? isCloudMode
              ? 'ATENȚIE (Acces Cloud): șterge definitiv Wi-Fi-ul și deconectează placa din Cloud! Vei avea nevoie de acces fizic lângă placă (rețeaua Wi-Fi SmartHeating-Setup) pentru reconectare.'
              : 'Atenție: șterge definitiv Wi-Fi, Cloud, zone, senzori, cheile senzorilor și istoricul. Pagina locală rămâne intactă.'
            : 'Confirmare finală: placa va intra în modul SmartHeating-Setup după restart.'}
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {factoryStep === 1 ? (
            <button
              type="button"
              disabled={factoryBusy}
              onClick={() => setFactoryStep(2)}
              className="min-h-[32px] rounded-lg px-3 py-1 text-[11px] font-bold"
              style={{ background: 'var(--danger)', color: '#fff' }}
            >
              Da, continuă
            </button>
          ) : (
            <button
              type="button"
              disabled={factoryBusy}
              onClick={() => {
                setFactoryBusy(true);
                setFactoryMsg(null);
                void triggerFactoryReset()
                  .then((r) => {
                    if (r?.status === 'ok') {
                      setFactoryMsg({
                        ok: true,
                        text: 'Resetare la fabrică pornită. Placa repornește în modul SmartHeating-Setup.',
                      });
                      setFactoryStep(0);
                    } else {
                      setFactoryMsg({
                        ok: false,
                        text: r?.error || 'Eroare la resetarea la fabrică.',
                      });
                    }
                  })
                  .catch((e: unknown) => {
                    setFactoryMsg({
                      ok: false,
                      text: e instanceof Error ? e.message : 'Eroare de rețea.',
                    });
                  })
                  .finally(() => setFactoryBusy(false));
              }}
              className="min-h-[32px] rounded-lg px-3 py-1 text-[11px] font-bold disabled:opacity-50"
              style={{ background: 'var(--danger)', color: '#fff' }}
            >
              {factoryBusy ? 'Se resetează...' : 'ȘTERGE DEFINITIV'}
            </button>
          )}
          <button
            type="button"
            disabled={factoryBusy}
            onClick={() => setFactoryStep(0)}
            className="min-h-[32px] rounded-lg border px-3 py-1 text-[11px] font-semibold"
            style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
          >
            Anulează
          </button>
        </div>
      </div>
    )}

    {factoryMsg && (
      <p
        className="mt-2 text-[11px] font-semibold"
        style={{ color: factoryMsg.ok ? 'var(--ok)' : 'var(--danger)' }}
      >
        {factoryMsg.text}
      </p>
    )}

    {!isCloudMode && liveMode && (
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2" style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}>
        <div className="text-xs">
          <span className="font-semibold">Acces LAN: </span>
          <span style={{ color: lanLockEnabled ? 'var(--tint)' : 'var(--ok)' }}>
            {lanLockEnabled ? 'Protejat cu parolă' : 'Deschis în rețeaua locală (fără parolă)'}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {!lanLockEnabled ? (
            <button
              type="button"
              disabled={readOnly || lanLockBusy}
              onClick={() => {
                setShowLanPassForm((v) => !v);
                setPassMsg(null);
              }}
              className="min-h-[32px] rounded-lg border px-2.5 py-1 text-[11px] font-semibold disabled:opacity-50"
              style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
            >
              {showLanPassForm ? 'Anulează' : 'Activează parolă LAN (opțional)'}
            </button>
          ) : (
            <>
              <button
                type="button"
                disabled={readOnly || lanLockBusy}
                onClick={() => {
                  setShowLanPassForm((v) => !v);
                  setPassMsg(null);
                }}
                className="min-h-[32px] rounded-lg border px-2.5 py-1 text-[11px] font-semibold disabled:opacity-50"
                style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
              >
                {showLanPassForm ? 'Ascunde formular' : 'Schimbă parola'}
              </button>
              <button
                type="button"
                disabled={readOnly || lanLockBusy}
                onClick={async () => {
                  setLanLockBusy(true);
                  setPassMsg(null);
                  try {
                    const headers: Record<string, string> = {
                      'Content-Type': 'application/x-www-form-urlencoded',
                      'X-Requested-With': 'fetch',
                    };
                    const saved = localStorage.getItem('sh_admin_pass_v2');
                    if (saved) headers['X-SH-Pass'] = saved;
                    const r = await fetch('api/auth/lan-lock', {
                      method: 'POST',
                      headers,
                      body: 'enabled=0',
                    });
                    const d = await r.json().catch(() => ({}));
                    if (r.ok) {
                      setLanLockEnabled(false);
                      setShowLanPassForm(false);
                      setPassMsg({ ok: true, text: 'Parola LAN a fost dezactivată (acces liber în rețeaua locală).' });
                    } else {
                      setPassMsg({ ok: false, text: d.error || 'Nu s-a putut dezactiva parola LAN.' });
                    }
                  } catch {
                    setPassMsg({ ok: false, text: 'Eroare de rețea.' });
                  } finally {
                    setLanLockBusy(false);
                  }
                }}
                className="min-h-[32px] rounded-lg border px-2.5 py-1 text-[11px] font-semibold disabled:opacity-50"
                style={{ background: 'var(--surface)', borderColor: 'var(--danger)', color: 'var(--danger)' }}
              >
                Dezactivează parola LAN
              </button>
            </>
          )}
        </div>
      </div>
    )}

    {!isCloudMode && liveMode && !lanLockEnabled && showLanPassForm && (
      <form
        className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-3"
        onSubmit={async (e) => {
          e.preventDefault();
          const pw = lanNewPass.trim();
          if (pw.length < 8) {
            setPassMsg({ ok: false, text: 'Parola LAN trebuie să aibă minim 8 caractere.' });
            return;
          }
          setLanLockBusy(true);
          setPassMsg(null);
          try {
            const body = new URLSearchParams({ enabled: '1', pass: pw }).toString();
            const r = await fetch('api/auth/lan-lock', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
                'X-Requested-With': 'fetch',
              },
              body,
            });
            const d = await r.json().catch(() => ({}));
            if (r.ok) {
              try {
                localStorage.setItem('sh_admin_pass_v2', pw);
              } catch {
                // ignore storage error
              }
              setLanLockEnabled(true);
              setLanNewPass('');
              setShowLanPassForm(false);
              setPassMsg({ ok: true, text: 'Parola LAN a fost activată și salvată pe controler.' });
            } else {
              setPassMsg({ ok: false, text: d.error || 'Eroare la activare.' });
            }
          } catch {
            setPassMsg({ ok: false, text: 'Eroare de rețea.' });
          } finally {
            setLanLockBusy(false);
          }
        }}
      >
        <input
          type="password"
          autoComplete="new-password"
          value={lanNewPass}
          onChange={(e) => setLanNewPass(e.target.value)}
          placeholder="Parolă nouă LAN (min. 8 caractere)"
          className="min-h-[38px] rounded-lg border px-2.5 py-1.5 text-xs font-medium sm:col-span-2"
          style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--fg)' }}
        />
        <button
          type="submit"
          disabled={lanLockBusy}
          className="min-h-[38px] rounded-lg px-3 py-1.5 text-xs font-bold disabled:opacity-50"
          style={{ background: 'var(--tint)', color: 'var(--tint-fg)' }}
        >
          {lanLockBusy ? 'Salvez…' : 'Activează & salvează'}
        </button>
      </form>
    )}

    {onChangeAdminPassword && lanLockEnabled && showLanPassForm && (
      <form
        className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!oldPass.trim()) {
            setPassMsg({ ok: false, text: 'Introdu parola curentă.' });
            return;
          }
          if (newPass1.trim().length < 8) {
            setPassMsg({ ok: false, text: 'Parola nouă: minim 8 caractere.' });
            return;
          }
          if (newPass1 !== newPass2) {
            setPassMsg({ ok: false, text: 'Parolele noi nu coincid.' });
            return;
          }
          setPassBusy(true);
          setPassMsg(null);
          const r = await onChangeAdminPassword(oldPass, newPass1);
          setPassBusy(false);
          if (r.ok) {
            setOldPass('');
            setNewPass1('');
            setNewPass2('');
            setShowLanPassForm(false);
            setPassMsg({ ok: true, text: 'Parolă actualizată pe controler.' });
          } else {
            setPassMsg({ ok: false, text: r.error ?? 'Eroare.' });
          }
        }}
      >
        <input
          type="password"
          autoComplete="current-password"
          value={oldPass}
          onChange={(e) => setOldPass(e.target.value)}
          placeholder="Parola curentă"
          className="min-h-[38px] rounded-lg border px-2.5 py-1.5 text-xs font-medium"
          style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--fg)' }}
        />
        <input
          type="password"
          autoComplete="new-password"
          value={newPass1}
          onChange={(e) => setNewPass1(e.target.value)}
          placeholder="Parolă nouă (min. 8)"
          className="min-h-[38px] rounded-lg border px-2.5 py-1.5 text-xs font-medium"
          style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--fg)' }}
        />
        <input
          type="password"
          autoComplete="new-password"
          value={newPass2}
          onChange={(e) => setNewPass2(e.target.value)}
          placeholder="Confirmă parola nouă"
          className="min-h-[38px] rounded-lg border px-2.5 py-1.5 text-xs font-medium"
          style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--fg)' }}
        />
        <button
          type="submit"
          disabled={readOnly || passBusy}
          className="min-h-[38px] rounded-lg px-3 py-1.5 text-xs font-bold disabled:opacity-50"
          style={{ background: 'var(--tint)', color: 'var(--tint-fg)' }}
        >
          {passBusy ? 'Verific…' : 'Schimbă parola'}
        </button>
      </form>
    )}
    {passMsg && (
      <p className="mt-2 text-xs font-semibold" style={{ color: passMsg.ok ? 'var(--ok)' : 'var(--danger)' }}>
        {passMsg.text}
      </p>
    )}

    {showJsonImport && (
      <div className="mt-3 border-t pt-3" style={{ borderColor: 'var(--border)' }}>
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="text-xs font-semibold">
            {techMode ? 'Import Configurație JSON (format 1)' : 'Import configurație JSON'}
          </span>
          <button
            type="button"
            onClick={handleLoadExportIntoEditor}
            className="rounded-lg border px-2.5 py-1 text-[11px] font-semibold"
            style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
          >
            Încarcă curent
          </button>
        </div>
        <textarea
          rows={6}
          value={importText}
          onChange={(e) => setImportText(e.target.value)}
          placeholder='Lipește aici un fișier JSON format 1...'
          className="font-code w-full rounded-xl border p-2.5 text-xs"
          style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--fg)' }}
        />
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={readOnly}
            onClick={() => setImportReport(onImportConfig(importText))}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold disabled:cursor-not-allowed disabled:opacity-50"
            style={{ background: 'var(--tint)', color: 'var(--tint-fg)' }}
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Aplică importul</span>
          </button>
          {importReport && (
            <span className="text-xs font-semibold" style={{ color: importReport.ok ? 'var(--ok)' : 'var(--danger)' }}>
              {importReport.ok
                ? `Import aplicat: ${importReport.applied.length} setări actualizate.`
                : importReport.error}
            </span>
          )}
        </div>
      </div>
    )}
  </section>
);
