import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { AutoScrollText } from './controls';
import {
  AlertTriangle,
  BookOpen,
  CalendarClock,
  Check,
  Clock,
  ExternalLink,
  Flame,
  Home,
  MessageSquare,
  Power,
  Search,
  Snowflake,
  Thermometer,
  Wind,
  X,
} from 'lucide-react';

interface UserGuideModalProps {
  open: boolean;
  onClose: () => void;
  isCloudMode?: boolean;
}

const DIAL_LEGEND: Array<{
  color: string;
  dashed?: boolean;
  icon: React.ReactNode;
  title: string;
  desc: string;
}> = [
  {
    color: 'var(--heat)',
    icon: <Flame className="h-4 w-4" strokeWidth={1.85} aria-hidden="true" />,
    title: 'Încălzire activă',
    desc: 'Robinetul camerei este deschis și centrala arde acum. Sub nume vezi ciclul (%) și timpul estimat până la țintă.',
  },
  {
    color: 'color-mix(in srgb, var(--warn) 82%, var(--fg))',
    dashed: true,
    icon: <Clock className="h-4 w-4" strokeWidth={1.85} aria-hidden="true" />,
    title: 'Pauză TPI / așteptare centrală',
    desc: 'Camera este în pauză între cicluri (galben pal, inclusiv fail-safe 20%) sau așteaptă pornirea centralei. Repornește singură la ora afișată.',
  },
  {
    color: 'var(--ok)',
    dashed: true,
    icon: <Check className="h-4 w-4" strokeWidth={2.25} aria-hidden="true" />,
    title: 'Temperatură atinsă',
    desc: 'Este deja suficient de cald în cameră (verde calm). Sistemul veghează și repornește singur când se răcește.',
  },
  {
    color: 'var(--muted)',
    dashed: true,
    icon: <Power className="h-4 w-4" strokeWidth={2} aria-hidden="true" />,
    title: 'Zonă oprită manual',
    desc: 'Camera nu se mai încălzește la comanda ta. Rămâne activă doar protecția automată contra înghețului.',
  },
  {
    color: 'var(--warn)',
    icon: <Wind className="h-4 w-4" strokeWidth={1.85} aria-hidden="true" />,
    title: 'Fereastră deschisă',
    desc: 'Temperatura a scăzut brusc (aerisire). Camera ia pauză temporar ca să nu risipești gaz și revine singură.',
  },
  {
    color: 'var(--frost)',
    icon: <Snowflake className="h-4 w-4" strokeWidth={1.85} aria-hidden="true" />,
    title: 'Protecție anti-îngheț',
    desc: 'Activă automat în orice mod dacă temperatura scade periculos de mult, ca să protejeze instalația.',
  },
];

const FAQ_ITEMS: Array<{ q: string; a: string }> = [
  {
    q: 'De ce nu pornește centrala în secunda în care ridic temperatura?',
    a: 'Întâi se deschid încet robineții din distribuitor (câteva minute) ca să circule apa fără efort, apoi pornește centrala. La oprire, apa mai circulă puțin pentru răcire sigură. Între porniri există și o pauză scurtă ca să protejeze centrala.',
  },
  {
    q: 'Am oprit o cameră (Zonă oprită), dar în cerc mai apărea un timp de pauză.',
    a: 'Când camera este oprită manual, robinetul ei se închide și nu mai încălzește (apare OFF și „Oprită”). Rămâne deschis doar dacă tocmai s-a oprit centrala și trebuie să răcească apa câteva minute.',
  },
  {
    q: 'Care este diferența dintre „Acasă” și „Plecat”?',
    a: 'Când apeși butonul din bara de sus pe „Plecat”, toate camerele coboară la o temperatură de economie. Când revii și apeși din nou (sau la ora de întoarcere din Program), casa revine automat la căldura normală.',
  },
  {
    q: 'Se strică ceva dacă schimb temperatura manual peste Program?',
    a: 'Nu. Schimbarea manuală este valabilă temporar și apoi sistemul revine singur la programul zilnic. Nu trebuie să refaci programul.',
  },
  {
    q: 'Ce fac dacă apare „Senzor lipsă”?',
    a: 'Bateria senzorului de perete din acea cameră s-ar putea să fie descărcată. Până îl verifici, sistemul încălzește singur în regim de rezervă ca să nu rămână camera rece.',
  },
  {
    q: 'Cum funcționează dacă pică internetul?',
    a: 'Încălzirea și programul continuă să meargă normal direct din unitatea din casă. Pe internet (Cloud) revine automat imediat ce revine conexiunea. Doar Asistentul are nevoie de internet.',
  },
];

export const UserGuideModal: React.FC<UserGuideModalProps> = ({
  open,
  onClose,
  isCloudMode = false,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const modalContent = (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-2 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:p-4"
      style={{ background: 'rgba(6, 10, 18, 0.72)', backdropFilter: 'blur(6px)' }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="sh-guide-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="sh-card flex max-h-full w-full max-w-[680px] flex-col overflow-hidden p-0"
        style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
      >
        <div
          className="flex shrink-0 items-center justify-between gap-3 border-b px-4 py-3.5 sm:px-5"
          style={{ borderColor: 'var(--border)' }}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
              style={{ background: 'var(--elev)', color: 'var(--tint)' }}
            >
              <BookOpen className="h-4 w-4" strokeWidth={1.9} aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2 id="sh-guide-title" className="text-[16px] font-bold tracking-[-0.015em]">
                <AutoScrollText>Ghid simplu de utilizare</AutoScrollText>
              </h2>
              <p className="text-[11.5px]" style={{ color: 'var(--muted)' }}>
                Tot ce ai nevoie pentru folosirea de zi cu zi, pe înțelesul tuturor.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Închide ghidul"
            className="sh-spring-tap flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border"
            style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--fg)' }}
          >
            <X className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4 text-[13.5px] leading-relaxed sm:px-5">
          {/* 1. Cum reglez o cameră */}
          <section
            className="rounded-2xl border p-3.5"
            style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
          >
            <h3 className="mb-2 flex items-center gap-2 text-[14px] font-semibold">
              <Thermometer className="h-4 w-4 shrink-0" style={{ color: 'var(--heat)' }} aria-hidden="true" />
              1. Cum schimb temperatura într-o cameră
            </h3>
            <ol className="list-decimal space-y-1.5 pl-5 text-[13px]" style={{ color: 'var(--fg)' }}>
              <li>Apasă pe cardul camerei (de exemplu <strong>Z1 Dormitor mic</strong>) ca să se deschidă.</li>
              <li>Folosește butoanele <strong>−</strong> și <strong>+</strong> (pas de 0.1°) pentru a alege temperatura țintă.</li>
              <li>În stânga vezi timpul de funcționare de azi (<strong>Azi</strong>) și butonul discret <strong>Oprește / Pornește</strong> pentru o cameră nefolosită.</li>
              <li>Apasă <strong>Grafic 24 h ▾</strong> din partea de jos a cardului dacă vrei să vezi evoluția temperaturii și valul de încălzire.</li>
            </ol>
          </section>

          {/* 2. Legendă cercuri */}
          <section>
            <h3 className="mb-2 text-[14px] font-semibold">
              2. Ce înseamnă cercurile din stânga camerelor
            </h3>
            <div className="grid gap-2 sm:grid-cols-2">
              {DIAL_LEGEND.map((item) => (
                <div
                  key={item.title}
                  className="flex items-start gap-2.5 rounded-xl border p-2.5"
                  style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
                >
                  <div
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border-2"
                    style={{
                      borderColor: item.color,
                      borderStyle: item.dashed ? 'dashed' : 'solid',
                      color: item.color,
                      background: 'var(--surface)',
                    }}
                  >
                    {item.icon}
                  </div>
                  <div className="min-w-0">
                    <div className="text-[12.5px] font-semibold">{item.title}</div>
                    <p className="mt-0.5 text-[11.5px] leading-snug" style={{ color: 'var(--muted)' }}>
                      {item.desc}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* 3. Meniurile principale */}
          <section
            className="rounded-2xl border p-3.5"
            style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
          >
            <h3 className="mb-2 text-[14px] font-semibold">3. Unde găsești restul lucrurilor</h3>
            <ul className="space-y-2 text-[13px]">
              <li className="flex items-start gap-2">
                <Home className="mt-0.5 h-3.5 w-3.5 shrink-0" style={{ color: 'var(--tint)' }} aria-hidden="true" />
                <span>
                  <strong>Panou:</strong> vezi toate camerele, starea reală a centralei (<strong>ON</strong> când arde, <strong>AȘTEPTARE</strong>, <strong>PAUZĂ</strong> la ciclu TPI/fail-safe sau <strong>OFF</strong>), vremea, gazul și <strong>Comparație &amp; istoric 5 zile</strong>.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <CalendarClock className="mt-0.5 h-3.5 w-3.5 shrink-0" style={{ color: 'var(--tint)' }} aria-hidden="true" />
                <span>
                  <strong>Program:</strong> stabilești orele de zi și de noapte sau perioada cât ești plecat în concediu.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" style={{ color: 'var(--ok)' }} aria-hidden="true" />
                <span>
                  <strong>Stare sistem vs Feedback inteligent:</strong> în <em>Stare sistem</em> apar alertele active explicate calm cu pași de verificare (ce zonă și cum se rezolvă). În <em>Feedback inteligent</em> apar sfaturi de confort și eficiență, plus buton pentru analiză cu Asistentul AI.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <Search className="mt-0.5 h-3.5 w-3.5 shrink-0" style={{ color: 'var(--tint)' }} aria-hidden="true" />
                <span>
                  <strong>Setări:</strong> în <em>Camere &amp; Casă</em> poți schimba rapid <strong>Nume locuință / placă</strong> (afișat sub MySmartHome). Folosește bara de căutare de sus pentru orice opțiune (Wi-Fi, senzori, relee, actualizări).
                </span>
              </li>
              <li className="flex items-start gap-2">
                <MessageSquare className="mt-0.5 h-3.5 w-3.5 shrink-0" style={{ color: 'var(--tint)' }} aria-hidden="true" />
                <span>
                  <strong>Asistent:</strong> poți întreba simplu în română (ex: <em>„E cald în sufragerie?”</em> sau <em>„Pune dormitorul la 22°”</em>). Necesită internet.
                </span>
              </li>
            </ul>
          </section>

          {/* 4. Întrebări frecvente */}
          <section>
            <h3 className="mb-2 text-[14px] font-semibold">4. Întrebări frecvente</h3>
            <div className="space-y-2">
              {FAQ_ITEMS.map((item) => (
                <details
                  key={item.q}
                  className="group rounded-xl border px-3 py-2.5"
                  style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
                >
                  <summary className="cursor-pointer list-none text-[13px] font-semibold">
                    {item.q}
                  </summary>
                  <p className="mt-1.5 text-[12.5px] leading-relaxed" style={{ color: 'var(--muted)' }}>
                    {item.a}
                  </p>
                </details>
              ))}
            </div>
          </section>
        </div>

        <div
          className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t px-4 py-3 sm:px-5"
          style={{ borderColor: 'var(--border)' }}
        >
          {isCloudMode ? (
            <a
              href="/guide"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-[12px] font-semibold hover:underline"
              style={{ color: 'var(--tint)' }}
            >
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              Ghid complet de instalare &amp; Wi-Fi
            </a>
          ) : (
            <span className="text-[11.5px]" style={{ color: 'var(--muted)' }}>
              Mod local · ghid disponibil și fără internet
            </span>
          )}
          <button
            type="button"
            onClick={onClose}
            className="sh-spring-tap rounded-xl px-4 py-2 text-[12.5px] font-semibold"
            style={{ background: 'var(--tint)', color: 'var(--tint-fg)' }}
          >
            Am înțeles
          </button>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};
