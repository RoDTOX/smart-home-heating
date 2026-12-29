import type { DtcItem, ZoneState } from './types';

export interface DtcGuide {
  title: string;
  summary: string;
  checks: string[];
  tone: 'warn' | 'critical';
  zoneBadges: string[];
  zoneIds: number[];
}

interface DtcTemplate {
  title: string;
  summary: string;
  checks: string[];
  tone: 'warn' | 'critical';
}

const DTC_TEMPLATES: Record<string, DtcTemplate> = {
  'DTC-101': {
    title: 'Senzor fără semnal',
    summary:
      'Senzorul camerei nu a mai trimis date recent. Pentru a evita răcirea camerei, sistemul continuă încălzirea în regim de rezervă sigur.',
    checks: [
      'Verifică bateria CR2032 a senzorului',
      'Apropie senzorul de unitate sau verifică dacă e ecranat de obiecte metalice',
      'Confirmă că senzorul este pornit și asociat cu zona corectă în Setări',
    ],
    tone: 'critical',
  },
  'DTC-102': {
    title: 'Baterie slabă la senzor',
    summary:
      'Bateria senzorului se apropie de descărcare. Încălzirea funcționează normal momentan, însă înlocuirea preventivă evită pierderea semnalului.',
    checks: [
      'Pregătește o baterie nouă CR2032 pentru senzorul indicat',
      'După schimbare, verifică dacă temperatura se actualizează în câteva minute',
    ],
    tone: 'warn',
  },
  'DTC-103': {
    title: 'Temperatură în afara limitelor',
    summary:
      'Senzorul a raportat o valoare neobișnuită (prea mică sau prea mare). Citirea a fost ignorată pentru a proteja camera.',
    checks: [
      'Verifică poziționarea senzorului (departe de surse directe de căldură, soare sau curent rece)',
      'Dacă problema persistă, reînlocuiește bateria sau testează senzorul',
    ],
    tone: 'warn',
  },
  'DTC-104': {
    title: 'Citiri instabile la senzor',
    summary:
      'Senzorul a raportat salturi bruște de temperatură. Valorile extreme sunt filtrate temporar până se stabilizează.',
    checks: [
      'Asigură-te că senzorul nu este plasat lângă geam, ușă sau calorifer/ușă de cuptor',
      'Verifică bateria și calitatea semnalului Bluetooth',
    ],
    tone: 'warn',
  },
  'DTC-105': {
    title: 'Semnal slab la senzor',
    summary:
      'Legătura Bluetooth cu senzorul este la limită, însă datele ajung încă. Poate apărea întârziere ocazională la actualizarea temperaturii.',
    checks: [
      'Mută senzorul ușor mai aproape de placă sau la o înălțime mai deschisă',
      'Evită montarea în spatele mobilei masive sau a dulapurilor metalice',
    ],
    tone: 'warn',
  },
  'DTC-201': {
    title: 'Pauză protecție centrală',
    summary:
      'O comandă manuală repetată a fost amânată temporar pentru a proteja arzătorul centralei de porniri și opriri prea dese.',
    checks: [
      'Așteaptă expirarea cronometrului afișat pe cardul centralei',
      'Lasă modul Automat activ pentru reglaj stabil fără cicluri scurte',
    ],
    tone: 'warn',
  },
  'DTC-202': {
    title: 'Zonă fără efect termic',
    summary:
      'Camera nu a câștigat temperatură în ultimele ore. Sistemul a limitat automat încălzirea la 20% (12 min/h) ca protecție și re-evaluează automat în 6 ore.',
    checks: [
      'Verifică geam întredeschis, ușă spre hol rece sau curenți de aer',
      'Verifică debitmetrul circuitului pe distribuitor și cursa actuatorului',
      'Verifică temperatura turului setată pe centrală sau aerisirea circuitului',
    ],
    tone: 'warn',
  },
  'DTC-203': {
    title: 'Supratemperatură cu valva oprită',
    summary:
      'Temperatura camerei a crescut semnificativ peste țintă deși circuitul ei este oprit. Posibil actuator blocat deschis sau căldură venită din altă zonă.',
    checks: [
      'Verifică dacă actuatorul de pe distribuitor închide complet circuitul',
      'Verifică asocierea corectă a releelor cu camerele din distribuitor',
      'Exclude surse locale de căldură (soare puternic pe senzor, aparate electrice)',
    ],
    tone: 'critical',
  },
  'DTC-204': {
    title: 'Centrala nu răspunde la cerere',
    summary:
      'Mai multe camere cer căldură simultan, dar nu cresc în temperatură. Verifică centrala termică și legătura de comandă.',
    checks: [
      'Verifică dacă centrala are alimentare, presiune normală (1–2 bar) și nu afișează eroare',
      'Verifică legătura radio/releu dintre controler și centrală',
      'Confirmă că temperatura pe tur este suficientă pentru pardoseală',
    ],
    tone: 'critical',
  },
  'DTC-301': {
    title: 'Calibrare termică resetată',
    summary:
      'Parametrii învățați anterior au fost readuși la valori sigure. Sistemul îi va recalibra automat pe măsură ce rulează cicluri noi.',
    checks: [
      'Nu este necesară nicio acțiune imediată; monitorizează confortul în primele 24–48 h',
    ],
    tone: 'warn',
  },
  'DTC-302': {
    title: 'Ceas nesincronizat',
    summary:
      'Controlerul nu a reușit să actualizeze ora de pe internet. Programul orar poate avea abateri până la restabilirea conexiunii.',
    checks: [
      'Verifică conexiunea Wi-Fi și accesul la internet al routerului',
      'Ora se sincronizează automat imediat ce revine conexiunea',
    ],
    tone: 'warn',
  },
  'DTC-303': {
    title: 'Revenire automată după actualizare',
    summary:
      'Ultima actualizare nu a pornit corect, așa că sistemul a revenit automat la versiunea anterioară stabilă pentru a păstra încălzirea activă.',
    checks: [
      'Încălzirea funcționează normal pe versiunea anterioară',
      'Reîncearcă actualizarea mai târziu sau verifică stabilitatea rețelei',
    ],
    tone: 'warn',
  },
  'DTC-304': {
    title: 'Autotest intern cu atenționare',
    summary:
      'Una dintre verificările interne de pornire nu a trecut complet. Recomandăm verificare în secțiunea de diagnoză.',
    checks: [
      'Repornește controlerul dintr-un interval fără încălzire activă',
      'Dacă atenționarea revine, verifică jurnalul de evenimente din Setări',
    ],
    tone: 'critical',
  },
  'DTC-401': {
    title: 'Semnal Wi-Fi slab',
    summary:
      'Conexiunea cu routerul este la limită. Încălzirea locală continuă normal și fără internet, dar sincronizarea cu aplicația poate întârzia.',
    checks: [
      'Verifică distanța dintre controler și routerul Wi-Fi',
      'Ia în calcul un repeater/mesh mai aproape de distribuitor',
    ],
    tone: 'warn',
  },
  'DTC-402': {
    title: 'Memorie temporar încărcată',
    summary:
      'Memoria internă a crescut temporar din cauza traficului intens. Se eliberează automat fără a afecta siguranța încălzirii.',
    checks: [
      'Nu este necesară intervenție; dacă persistă, o repornire controlată eliberează memoria',
    ],
    tone: 'warn',
  },
  'DTC-403': {
    title: 'Parolă implicită activă',
    summary:
      'Accesul local folosește încă parola implicită. Recomandăm schimbarea ei pentru siguranța rețelei din casă.',
    checks: [
      'Mergi la Setări → Camere & Casă → Securitate & Backup Configurație',
      'Alege o parolă nouă de cel puțin 8 caractere',
    ],
    tone: 'warn',
  },
};

function resolveAffectedZoneIds(dtc: DtcItem, zones: ZoneState[]): number[] {
  const ids = new Set<number>();
  if (Array.isArray(dtc.zoneIds)) {
    for (const id of dtc.zoneIds) {
      if (Number.isFinite(id) && id > 0) ids.add(id);
    }
  }
  if (dtc.zoneId && Number.isFinite(dtc.zoneId) && dtc.zoneId > 0) {
    ids.add(dtc.zoneId);
  }
  if (ids.size === 0 && dtc.freezeFrame) {
    const ff = dtc.freezeFrame;
    for (const z of zones) {
      if ((z.name && ff.includes(z.name)) || new RegExp(`\\bZ${z.id}\\b`).test(ff)) {
        ids.add(z.id);
      }
    }
  }
  return Array.from(ids).sort((a, b) => a - b);
}

export function getDtcGuide(dtc: DtcItem, zones: ZoneState[]): DtcGuide {
  const zoneIds = resolveAffectedZoneIds(dtc, zones);
  const zoneBadges = zoneIds.map((id) => {
    const z = zones.find((item) => item.id === id);
    return z ? `Z${z.id} · ${z.name}` : `Z${id}`;
  });
  const tpl = DTC_TEMPLATES[dtc.code];
  if (tpl) {
    return {
      title: tpl.title,
      summary: tpl.summary,
      checks: tpl.checks,
      tone: tpl.tone,
      zoneBadges,
      zoneIds,
    };
  }
  return {
    title: dtc.name || dtc.code,
    summary:
      dtc.message ||
      'A fost înregistrată o atenționare a sistemului. Încălzirea aplică automat protecțiile active.',
    checks: ['Monitorizează starea camerei și verifică jurnalul de evenimente din Setări'],
    tone: dtc.severity === 'danger' ? 'critical' : 'warn',
    zoneBadges,
    zoneIds,
  };
}
