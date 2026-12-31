import React, { useState } from 'react';
import { AlertTriangle, MapPin, RotateCcw } from 'lucide-react';
import type { HeatingSystemState, SystemParams } from '../../engine/types';

export interface AdminWeatherSafetyCardProps {
  state: HeatingSystemState;
  techMode: boolean;
  readOnly?: boolean;
  paramsLocked?: boolean;
  paramError: string | null;
  setParamError: React.Dispatch<React.SetStateAction<string | null>>;
  setParamDraft: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  onResetSafetyParams: () => void;
  onSetLocation?: (coords: string) => void;
  onToggleWindowGuard?: () => void;
  renderParamGrid: (keys: ReadonlyArray<keyof SystemParams>) => React.ReactNode;
  renderSwitch: (sw: {
    key: 'boilerLinkHeartbeat' | 'openLoopBypass' | 'pumpControlEnabled' | 'boilerRelayWired';
    label: string;
    val: boolean;
    disabled?: boolean;
    hint?: string;
  }) => React.ReactNode;
}

export const AdminWeatherSafetyCard: React.FC<AdminWeatherSafetyCardProps> = ({
  state,
  techMode,
  readOnly = false,
  paramsLocked = false,
  paramError,
  setParamError,
  setParamDraft,
  onResetSafetyParams,
  onSetLocation,
  onToggleWindowGuard,
  renderParamGrid,
  renderSwitch,
}) => {
  const [coordsDraft, setCoordsDraft] = useState<string | null>(null);
  const [showManualCoords, setShowManualCoords] = useState(false);
  const [cityQuery, setCityQuery] = useState('');
  const [cityLookupMsg, setCityLookupMsg] = useState<string | null>(null);
  const coordsDirty = coordsDraft !== null && coordsDraft.trim() !== state.weather.coords;

  const handleCitySearch = async () => {
    const q = cityQuery.trim();
    if (q.length < 2) {
      setCityLookupMsg('Introduceți minim 2 caractere.');
      return;
    }
    setCityLookupMsg('Caut...');
    try {
      const res = await fetch(
        `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=1&language=ro`,
        { signal: AbortSignal.timeout(4000) },
      );
      if (!res.ok) throw new Error('HTTP');
      const data = (await res.json()) as {
        results?: Array<{ name: string; country?: string; latitude: number; longitude: number }>;
      };
      const hit = data.results?.[0];
      if (!hit) {
        setCityLookupMsg(`Orașul „${q}” nu a fost găsit.`);
        return;
      }
      setCoordsDraft(`${hit.latitude.toFixed(4)},${hit.longitude.toFixed(4)}`);
      setCityLookupMsg(`Găsit: ${hit.name}${hit.country ? `, ${hit.country}` : ''}`);
    } catch {
      setCityLookupMsg('Eroare la căutarea orașului.');
    }
  };

  return (
    <section
      className="sh-card mt-4 p-4 sm:p-5"
      aria-label={techMode ? 'Locație meteo și protecție ferestre' : 'Locație meteo'}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <div>
          <h2 className="text-sm font-bold">
            {techMode ? 'Locație Meteo, Ferestre & Protecții Hidraulice' : 'Locație Meteo'}
          </h2>
          <p className="mt-0.5 text-xs" style={{ color: 'var(--muted)' }}>
            {techMode
              ? 'Valorile din afara limitelor de siguranță sunt respinse automat fără a modifica configurația activă.'
              : 'Stabilește localitatea pentru prognoza exterioară și compensarea meteo.'}
          </p>
        </div>
        {techMode && (
          <button
            type="button"
            disabled={paramsLocked}
            onClick={() => {
              setParamDraft({});
              setParamError(null);
              onResetSafetyParams();
            }}
            className="inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
            style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
          >
            <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Valori implicite §6</span>
          </button>
        )}
      </div>

      {paramError && (
        <div
          role="alert"
          className="mt-3 flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-semibold"
          style={{
            background: 'var(--elev)',
            borderColor: 'var(--danger)',
            color: 'var(--danger)',
          }}
        >
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{paramError}</span>
        </div>
      )}

      <div
        className="mt-3.5 space-y-2.5 rounded-2xl border p-3"
        style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
      >
        <div>
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0 flex-1 text-xs font-bold">
              {techMode ? 'Locație meteo (Open-Meteo · lat, lon)' : 'Locație meteo'}
            </div>
            {techMode ? (
              <span
                className="font-mono-tabular inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap"
                style={{ background: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--fg)' }}
              >
                <MapPin className="h-3 w-3 shrink-0" style={{ color: 'var(--heat)' }} aria-hidden="true" />
                <span>{state.weather.city || 'Activă'} · {state.weather.temp.toFixed(1)}°C</span>
              </span>
            ) : (
              <button
                type="button"
                aria-expanded={showManualCoords}
                title="Apasă pentru editare manuală coordonate"
                onClick={() => setShowManualCoords((v) => !v)}
                className="sh-spring-tap font-mono-tabular inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap"
                style={{
                  background: 'var(--surface)',
                  borderColor: showManualCoords ? 'var(--tint)' : 'var(--border)',
                  color: 'var(--fg)',
                }}
              >
                <MapPin className="h-3 w-3 shrink-0" style={{ color: 'var(--heat)' }} aria-hidden="true" />
                <span>{state.weather.city || 'Activă'} · {state.weather.temp.toFixed(1)}°C</span>
              </button>
            )}
          </div>
          <p className="mt-1 text-[11px]" style={{ color: 'var(--muted)' }}>
            Temperatură exterioară, tendință +2 h și prognoză pe 4 zile.
          </p>
        </div>

        <div className="flex items-center gap-1.5">
          <input
            type="text"
            aria-label="Caută oraș meteo"
            value={cityQuery}
            onChange={(e) => setCityQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void handleCitySearch();
              }
            }}
            placeholder="Caută oraș (ex. Cluj)"
            className="min-h-[36px] min-w-0 flex-1 rounded-lg border px-2.5 text-xs"
            style={{
              background: 'var(--surface)',
              borderColor: 'var(--border)',
              color: 'var(--fg)',
            }}
          />
          <button
            type="button"
            onClick={() => void handleCitySearch()}
            className="sh-spring-tap min-h-[36px] shrink-0 rounded-lg border px-3 text-xs font-semibold"
            style={{ background: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--fg)' }}
          >
            Caută
          </button>
          {typeof window !== 'undefined' && window.isSecureContext && 'geolocation' in navigator && (
            <button
              type="button"
              onClick={() => {
                navigator.geolocation.getCurrentPosition(
                  (pos) => {
                    setCoordsDraft(`${pos.coords.latitude.toFixed(4)},${pos.coords.longitude.toFixed(4)}`);
                    setCityLookupMsg('Coordonate GPS preluate');
                  },
                  () => {
                    setCityLookupMsg('GPS indisponibil; folosiți căutarea după oraș.');
                  },
                  { timeout: 5000 },
                );
              }}
              className="sh-spring-tap min-h-[36px] shrink-0 rounded-lg border px-3 text-xs font-semibold"
              style={{ background: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--fg)' }}
            >
              GPS
            </button>
          )}
        </div>

        {!techMode && coordsDirty && !showManualCoords && (
          <div
            className="flex flex-col gap-2 rounded-xl border px-3 py-2 text-xs sm:flex-row sm:items-center sm:justify-between"
            style={{ background: 'var(--surface)', borderColor: 'var(--tint)' }}
          >
            <span className="min-w-0 font-semibold" style={{ color: 'var(--fg)' }}>
              {cityLookupMsg ?? `Coordonate noi: ${coordsDraft?.trim()}`}
            </span>
            <div className="flex shrink-0 items-center justify-end gap-1.5">
              <button
                type="button"
                disabled={readOnly}
                onClick={() => {
                  const val = (coordsDraft ?? state.weather.coords).trim();
                  onSetLocation?.(val);
                  setCoordsDraft(null);
                  setCityLookupMsg(null);
                }}
                className="sh-spring-tap min-h-[32px] rounded-lg px-3 text-xs font-bold disabled:cursor-not-allowed disabled:opacity-45"
                style={{ background: 'var(--tint)', color: 'var(--tint-fg)' }}
              >
                Salvează locația
              </button>
              <button
                type="button"
                onClick={() => {
                  setCoordsDraft(null);
                  setCityLookupMsg(null);
                }}
                className="sh-spring-tap min-h-[32px] rounded-lg border px-2.5 text-xs font-semibold"
                style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--muted)' }}
              >
                Anulează
              </button>
            </div>
          </div>
        )}

        {(techMode || showManualCoords) && (
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              aria-label="Coordonate locație meteo (lat,lon)"
              value={coordsDraft ?? state.weather.coords}
              onChange={(e) => setCoordsDraft(e.target.value)}
              placeholder="44.43,26.10"
              className="font-mono-tabular min-h-[36px] min-w-0 flex-1 rounded-lg border px-2.5 text-xs font-bold"
              style={{
                background: 'var(--surface)',
                borderColor: coordsDirty ? 'var(--tint)' : 'var(--border)',
                color: 'var(--fg)',
              }}
            />
            <button
              type="button"
              disabled={readOnly || !coordsDirty}
              onClick={() => {
                const val = (coordsDraft ?? state.weather.coords).trim();
                onSetLocation?.(val);
                setCoordsDraft(null);
                setCityLookupMsg(null);
              }}
              className="sh-spring-tap min-h-[36px] shrink-0 rounded-lg px-3 text-xs font-bold transition-opacity disabled:opacity-45"
              style={
                coordsDirty
                  ? { background: 'var(--tint)', color: 'var(--tint-fg)' }
                  : { background: 'var(--surface)', color: 'var(--muted)', border: '1px solid var(--border)' }
              }
            >
              Salvează
            </button>
          </div>
        )}

        {cityLookupMsg && (!coordsDirty || techMode || showManualCoords) && (
          <p className="text-[11px] font-semibold" style={{ color: 'var(--heat)' }}>
            {cityLookupMsg}
          </p>
        )}
      </div>

      {techMode && onToggleWindowGuard && (
        <div className="mb-3">
          <button
            type="button"
            role="switch"
            aria-checked={state.schedule.windowGuard}
            disabled={readOnly || paramsLocked}
            onClick={onToggleWindowGuard}
            className="flex w-full items-center justify-between gap-2 rounded-xl border p-3 text-left text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-55"
            style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
          >
            <span className="flex flex-col">
              <span>Detecție geam deschis</span>
              <span className="mt-0.5 text-[10.5px] font-normal" style={{ color: 'var(--muted)' }}>
                Pune automat camera în pauză 30 min când temperatura scade brusc.
              </span>
            </span>
            <span
              className="relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors"
              style={{ background: state.schedule.windowGuard ? 'var(--ok)' : 'var(--border)' }}
            >
              <span
                className="inline-block h-3.5 w-3.5 rounded-full bg-white transition-transform"
                style={{ transform: state.schedule.windowGuard ? 'translateX(18px)' : 'translateX(3px)' }}
              />
            </span>
          </button>
        </div>
      )}

      {techMode &&
        renderParamGrid([
          'windowThreshold',
          'windowFloorPauseMin',
          'frostTemp',
          'interlockDelay',
          'overrun',
          'burnerMinRun',
          'burnerMinPause',
        ])}

      {techMode && (
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          {renderSwitch({
            key: 'openLoopBypass',
            label: 'Bypass buclă deschisă',
            val: state.params.openLoopBypass,
          })}
          {renderSwitch({
            key: 'pumpControlEnabled',
            label: 'Pompă auxiliară (Releu 4)',
            val: state.params.pumpControlEnabled,
            disabled: state.params.boilerRelayWired,
            hint: state.params.boilerRelayWired ? 'Blocat: Releul 4 este alocat centralei.' : undefined,
          })}
          <div className="sm:col-span-2 grid grid-cols-1">
            {renderSwitch({
              key: 'boilerRelayWired',
              label: 'Centrală pe ultimul releu (Releu 4 — contact uscat NO)',
              val: state.params.boilerRelayWired,
              hint: 'Când e activ, oprește RF 433 MHz și rezervă ultimul releu (GPIO26) pentru pornire/oprire centrală.',
            })}
          </div>
        </div>
      )}
    </section>
  );
};
