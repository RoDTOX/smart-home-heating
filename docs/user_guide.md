# SmartHeating — Ghid Rapid de Instalare (60 secunde)

Ghid oficial de instalare si utilizare pentru controlerul **SmartHeating** (`ESP32-WROOM-32E`, ESP32-Relay X4).

## 1. Conectarea la Wi-Fi (Primul pas)

1. Alimenteaza controlerul SmartHeating la priza.
2. De pe telefon sau laptop, conecteaza-te la reteaua Wi-Fi deschisa **`SmartHeating-Setup`** (fara parola).
3. Se va deschide automat pagina de configurare (sau acceseaza `http://192.168.4.1/wifi`).
4. Alege reteaua Wi-Fi a casei (2.4 GHz), introdu parola Wi-Fi si alege modul dorit:
   - **Doar acasa (Local 100% offline):** debifeaza *Acces de la distanta (Cloud)* -> apasa **Salveaza**.
   - **Acasa + de pe telefon de oriunde (Cloud):** lasa bifat *Acces de la distanta (Cloud)* -> apasa **Salveaza**.

## 2. Accesarea aplicatiei

### Modul Local (fara cont, 100% offline)
1. Reconecteaza telefonul la Wi-Fi-ul casei.
2. Deschide **`http://smartheating.local`** (sau adresa IP afisata la pasul anterior).
3. Intri **direct, fara parola**, si iti poti adauga camerele si senzorii de temperatura.
   *(Optional: poti activa ulterior o parola locala din **Admin -> Securitate LAN**.)*

### Modul Cloud (control de oriunde)
1. Dupa salvarea Wi-Fi, portalul afiseaza un **link direct** catre **`https://heating.mysmarthome.cc/?claim=SH-XXXXXX`** (unde `SH-XXXXXX` este codul unic al placii, afisat in portal si in panoul local `http://smartheating.local`).
2. Reconecteaza telefonul la Wi-Fi/4G si deschide linkul.
3. Creeaza un cont (email + parola) sau autentifica-te — **placa se asociaza automat la contul tau**, fara coduri temporare. Emailul **nu blocheaza** nimic: placa merge imediat; confirma-l din linkul primit (valabil 24h, retrimitere din bannerul din aplicatie) pentru a putea recupera parola. Dupa asociere primesti si un email *Dispozitiv activat*.
4. *(Fallback manual)* Poti adauga placa oricand si din butonul **`+ Adauga placa`** introducand codul **`SH-XXXXXX`** (sau alegand-o cu 1 click din lista *Placi gasite in retea*, vizibila de pe acelasi Wi-Fi).

### Acces pentru familie si instalator

Din bara **Cloud** -> **Partajare** poti invita un utilizator care are deja cont: *Member* (vede si regleaza), *Installer* (configurare) sau *Co-Owner*. Doar proprietarul poate invita sau elimina oameni.

### Schimbi proprietarul sau vinzi placa

O placa asociata nu poate fi preluata de alt cont. Proprietarul apasa **Elimina placa din cont** (Partajare), apoi noul utilizator o asociaza normal cu `SH-XXXXXX`. Placa functioneaza local pe toata durata.

Dupa prea multe incercari gresite (autentificare, cod de resetare, cod placa) accesul este blocat cateva minute.

## 3. Case cu 2 sau mai multe distribuitoare (Etaje)

Un singur cont Cloud poate gestiona oricate placi SmartHeating (ex: **Parter**, **Etaj**, **Casa de vacanta**):
- Fiecare placa are propriul cod unic `SH-XXXXXX` si functioneaza complet autonom cu toate protectiile locale.
- Adauga fiecare placa in acelasi cont si comuta intre ele dintr-un click din bara de sus.
- Daca doua distribuitoare folosesc aceeasi centrala termica, contactele uscate ale releelor de centrala se leaga in paralel (OR electric) — fara dependenta de Wi-Fi intre placi.

## 4. Senzori de temperatura in camere (BLE)

SmartHeating citeste pasiv senzorii de camera fara a le consuma bateria:
- **Senzori suportati:** Xiaomi Mijia Temperature & Humidity Monitor 2 (`LYWSD03MMC`) cu firmware open-source **pvvx / ATC** (BTHome v2 / ATC).
- **Tool de flash (direct din Chrome/Edge/Android):** [Telink MiFlasher](https://pvvx.github.io/ATC_MiThermometer/TelinkMiFlasher.html).
- **Asociere in camere:** Deschide **Admin -> Senzori BLE -> Scan** si atribuie fiecare senzor camerei corespunzatoare.

## 5. Protectii de siguranta integrate (active mereu)

Indiferent daca folosesti placa local sau prin Cloud, firmware-ul aplica permanent protectiile hidraulice:
- **Interlock deschidere vane (`FR-2`):** Centrala porneste doar dupa ce cel putin o vana s-a deschis complet.
- **Overrun racire (`FR-3`):** Ultima vana ramane deschisa cat timp centrala arde si in perioada de racire de dupa oprire.
- **Anti-short-cycling (`FR-4`):** Respecta timpii minimi de pornire si pauza ai arzatorului.
- **Protectie anti-inghet (`FR-16.1`):** Porneste automat incalzirea daca o camera scade sub pragul de inghet, in orice mod.
- **Fallback pierdere senzor (`FR-51`):** Daca un senzor ramane fara baterie, camera continua incalzirea pe un duty sigur si raporteaza `DTC-101`.

## 6. Resetare parola

- **Parola cont Cloud:** Apasa *Ai uitat parola?* pe `https://heating.mysmarthome.cc/` pentru a primi un cod de resetare pe email.
- **Parola locala LAN (daca ai activat-o):** Tine apasat butonul fizic **`BOOT`** de pe placa timp de **10 secunde** (LED-ul clipeste de 3 ori) — dezactiveaza blocarea pe LAN fara sa stearga zonele, programul sau reteaua Wi-Fi.
