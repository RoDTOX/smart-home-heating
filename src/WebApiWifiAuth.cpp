#include "WebApiInternal.h"
#include "Commands.h"
#include "WebApiValidators.h"
#include "App.h"
#include "BleSensorScanner.h"
#include "BoilerRadioTrigger.h"
#include "Config.h"
#include "ConfigTransfer.h"
#include "DiagnosticEngine.h"
#include "EventLog.h"
#include "NetworkConsole.h"
#include "ThermalZoneManager.h"
#include "TelemetryHistoryManager.h"
#include "TimeAndWeatherService.h"
#include "Version.h"
#include "FaultInjector.h"
#include "ZoneController.h"
#include "Maintenance.h"
#include "PlantMonitor.h"
#include "HeatUpModel.h"
#include "SolarThrottle.h"
#include "CycleAligner.h"
#include "HumidityComp.h"
#include "SmartWindow.h"
#include "StatusModel.h"
#include "CloudClient.h"
#include "OtaPullClient.h"
#include <ArduinoJson.h>
#include <WiFi.h>
#include <math.h>
#include <esp_heap_caps.h>
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>
#include <esp_ota_ops.h>
#include <esp_chip_info.h>
#include <nvs.h>

// FR-59: change credentials via API without re-flashing
void handleApiConfigCredentials() {
  if (!requireAuth()) return;
  sendCorsHeaders();
  if (!server.hasArg("user") || !server.hasArg("pass")) {
    server.send(400, "application/json", F("{\"status\":\"error\",\"error\":\"missing user or pass (FR-59)\"}"));
    return;
  }
  String user = server.arg("user");
  String pass = server.arg("pass");
  user.trim();
  pass.trim();
  if (!validLabel(user, 32, false) || pass.length() < 8 || pass.length() > 63) {
    server.send(400, "application/json", F("{\"status\":\"error\",\"error\":\"user must be 1-31 clean chars and pass 8-63 chars (FR-59)\"}"));
    return;
  }
  if (commands.setCredentials(user.c_str(), pass.c_str(), true)) {
#ifndef SH_DEV_OPEN
    httpUpdater.setup(&server, "/update", commands.getUser(), commands.getPass());
#endif
    server.send(200, "application/json", String("{\"status\":\"ok\",\"user\":\"") + user + "\"}");
  } else {
    server.send(500, "application/json", F("{\"status\":\"error\",\"error\":\"failed saving credentials\"}"));
  }
}

static const char WIFI_PORTAL_HTML[] PROGMEM = R"rawliteral(<!doctype html><html lang="ro"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Configurare Wi-Fi · SmartHeating</title><style>body{margin:0;font-family:system-ui,-apple-system,sans-serif;background:#0f1117;color:#e5e7eb;display:flex;min-height:100vh;align-items:center;justify-content:center;padding:16px}main{width:100%;max-width:440px;background:#171a23;border:1px solid #2a3040;border-radius:16px;padding:20px;box-sizing:border-box}h1{margin:0 0 6px;font-size:18px}p{margin:0 0 14px;font-size:13px;color:#9ca3af;word-break:break-word}label{display:block;font-size:12px;font-weight:600;margin:12px 0 6px;color:#cbd5e1}select,input,button{width:100%;box-sizing:border-box;border-radius:10px;border:1px solid #334155;background:#0b0d13;color:#f1f5f9;padding:10px 12px;font-size:14px}button{margin-top:14px;background:#f59e0b;color:#111827;font-weight:700;border:none;cursor:pointer}button.sec{background:#1e293b;color:#e2e8f0;border:1px solid #334155;margin-top:0}button:disabled{opacity:.5;cursor:wait}.row{display:flex;gap:8px;align-items:center}.row button{width:auto;white-space:nowrap;padding:10px 14px}.msg{margin-top:12px;padding:12px;border-radius:10px;font-size:13px;display:none;line-height:1.45;word-break:break-word}.ok{display:block;background:#064e3b;color:#a7f3d0}.err{display:block;background:#7f1d1d;color:#fecaca}.inf{display:block;background:#1e293b;color:#cbd5e1}.code{margin:8px 0;padding:8px;border-radius:8px;background:rgba(0,0,0,.28);font-family:monospace;font-size:18px;font-weight:800;letter-spacing:.12em;text-align:center;color:#fde68a;user-select:all}.ipbox{display:flex;gap:8px;align-items:center;margin:8px 0}.ipbox .code{flex:1;margin:0;letter-spacing:.02em;font-size:15px}.ipbox button{width:auto;margin:0;white-space:nowrap;padding:9px 12px;font-size:12px}#manBox{display:none}a{display:inline-block;margin-top:14px;font-size:12px;color:#93c5fd;text-decoration:none}</style></head><body><main><h1>Configurare Wi-Fi</h1><p id="cur">Se incarca starea...</p><label for="net">Retea Wi-Fi</label><select id="net" style="margin-bottom:8px"><option value="">Se scaneaza retelele...</option></select><button type="button" class="sec" id="scanBtn" style="margin-bottom:4px">Scaneaza retele</button><div id="manBox"><label for="man">Nume retea (SSID manual)</label><input id="man" maxlength="32" placeholder="SSID Wi-Fi"></div><label for="pw">Parola Wi-Fi</label><div class="row"><input id="pw" type="password" maxlength="63" placeholder="Lasa gol doar pentru retea deschisa"><button type="button" class="sec" id="eye">Arata</button></div><label for="dname">Nume placa (optional)</label><input id="dname" maxlength="32" placeholder="ex: Casa Tata / Apartament"><div id="cldRow"><label style="display:flex;gap:8px;align-items:center;font-weight:500;cursor:pointer"><input id="cld" type="checkbox" checked style="width:auto"> Activeaza acces Cloud (heating.mysmarthome.cc)</label></div><div id="authBox" style="display:none"><label for="apw">Parola Admin SmartHeating (LAN)</label><input id="apw" type="password" placeholder="smarthome"></div><button type="button" id="saveBtn">Testeaza &amp; Salveaza</button><div id="msg" class="msg"></div><a id="backLink" href="./">&larr; Inapoi la panou</a></main><script>
const $=id=>document.getElementById(id);
function hdrs(){const h={'X-Requested-With':'XMLHttpRequest'};const p=localStorage.getItem('sh_admin_pass_v2')||$('apw').value.trim();if(p)h['X-SH-Pass']=p;return h;}
function show(cls,txt){const m=$('msg');m.className='msg '+cls;m.textContent=txt;}
function copyTxt(txt,btn){const done=()=>{const o=btn.textContent;btn.textContent='Copiat!';setTimeout(()=>btn.textContent=o,1600);};if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(txt).then(done).catch(()=>fallbackCopy(txt,done));}else{fallbackCopy(txt,done);}}
function fallbackCopy(txt,done){try{const t=document.createElement('textarea');t.value=txt;t.style.position='fixed';t.style.opacity='0';document.body.appendChild(t);t.focus();t.select();document.execCommand('copy');document.body.removeChild(t);done();}catch(_){}}
function showOkDone(d){
  const m=$('msg');m.className='msg ok';m.textContent='';
  const add=(t,cls)=>{const el=document.createElement('div');if(cls)el.className=cls;el.textContent=t;m.appendChild(el);return el;};
  add('Conectat la '+d.ssid+'! Placa asteapta sa termini (auto-restart de siguranta dupa 3 min).');
  const ipUrl='http://'+d.ip;
  add('Adresa locala (LAN):');
  const ipRow=document.createElement('div');ipRow.className='ipbox';
  const ipEl=document.createElement('div');ipEl.className='code';ipEl.textContent=ipUrl;
  const cpBtn=document.createElement('button');cpBtn.type='button';cpBtn.className='sec';cpBtn.textContent='Copiaza IP';cpBtn.onclick=()=>copyTxt(ipUrl,cpBtn);
  ipRow.appendChild(ipEl);ipRow.appendChild(cpBtn);m.appendChild(ipRow);
  add('mDNS: '+(d.mdns||'http://smartheating.local'));
  if(d.cloudEnabled&&(d.pairCode||d.serial)){
    if(d.pairCode){
      add('Cod asociere Cloud (6 caractere):');
      const pcRow=document.createElement('div');pcRow.className='ipbox';
      const pcEl=document.createElement('div');pcEl.className='code';pcEl.textContent=d.pairCode;
      const cpPc=document.createElement('button');cpPc.type='button';cpPc.className='sec';cpPc.textContent='Copiaza cod';cpPc.onclick=()=>copyTxt(d.pairCode,cpPc);
      pcRow.appendChild(pcEl);pcRow.appendChild(cpPc);m.appendChild(pcRow);
    }
    if(d.serial){
      add('Serial placa (alternativ):');
      const srRow=document.createElement('div');srRow.className='ipbox';
      const srEl=document.createElement('div');srEl.className='code';srEl.textContent=d.serial;
      const cpSr=document.createElement('button');cpSr.type='button';cpSr.className='sec';cpSr.textContent='Copiaza';cpSr.onclick=()=>copyTxt(d.serial,cpSr);
      srRow.appendChild(srEl);srRow.appendChild(cpSr);m.appendChild(srRow);
    }
    const claimCode=d.pairCode||d.serial;
    const a=document.createElement('a');
    a.href=d.claimUrl||('https://heating.mysmarthome.cc/?claim='+encodeURIComponent(claimCode));
    a.target='_blank';a.rel='noopener';
    a.textContent='Asociaza in Cloud (heating.mysmarthome.cc) ->';
    a.style.cssText='display:block;margin:8px 0;padding:10px;border-radius:10px;background:#f59e0b;color:#111827;font-weight:700;text-align:center;text-decoration:none';
    m.appendChild(a);
    add('Reconecteaza telefonul la Wi-Fi/4G inainte sa deschizi linkul de Cloud.');
  }
  const finBtn=document.createElement('button');
  finBtn.type='button';
  finBtn.textContent='Finalizeaza & Reporneste placa';
  finBtn.style.cssText='margin-top:10px;background:#10b981;color:#06281e;font-weight:700';
  finBtn.onclick=async()=>{
    finBtn.disabled=true;finBtn.textContent='Se reporneste placa...';
    try{await fetch('api/wifi/finish',{method:'POST',headers:hdrs()});}catch(_){}
    show('ok','Placa reporneste (~3s). Reconecteaza telefonul la '+d.ssid+' si deschide '+ipUrl+' !');
  };
  m.appendChild(finBtn);
  try{m.scrollIntoView({behavior:'smooth',block:'nearest'});}catch(_){}
}
async function scan(){
  $('scanBtn').disabled=true;show('inf','Scanez retelele Wi-Fi...');
  try{
    const r=await fetch('api/wifi/scan',{headers:hdrs()});
    if(r.status===401||r.status===403){$('authBox').style.display='block';show('err','Introdu parola Admin LAN si apasa Scaneaza retele.');return;}
    const d=await r.json();
    const ser=d.serial?(' · Serial: '+d.serial):'';
    const pc=(!d.cloudPaired&&d.pairCode)?(' · Cod asociere: '+d.pairCode):'';
    $('cur').textContent=(d.connected?('Conectat la: '+d.currentSsid+' ('+d.ip+')'):('Neconectat · SSID curent: '+(d.currentSsid||'—')))+ser+pc;
    if(d.cloudPaired)$('cldRow').style.display='none';
    const sel=$('net');sel.innerHTML='';
    (d.networks||[]).forEach(n=>{const o=document.createElement('option');o.value=n.ssid;o.textContent=n.ssid+' ('+n.rssi+' dBm'+(n.secure?' · WPA':'')+')';if(n.ssid===d.currentSsid)o.selected=true;sel.appendChild(o);});
    const m=document.createElement('option');m.value='__manual__';m.textContent='+ Introdu SSID manual...';sel.appendChild(m);
    if(!(d.networks||[]).length){sel.value='__manual__';$('manBox').style.display='block';}
    show('inf','Gasite '+(d.networks||[]).length+' retele.');
  }catch(e){show('err','Eroare scanare: '+e);}finally{$('scanBtn').disabled=false;}
}
$('net').onchange=()=>{$('manBox').style.display=$('net').value==='__manual__'?'block':'none';};
$('eye').onclick=()=>{const p=$('pw');p.type=p.type==='password'?'text':'password';$('eye').textContent=p.type==='password'?'Arata':'Ascunde';};
$('scanBtn').onclick=scan;
function waitOnline(ssid){
  $('saveBtn').disabled=true;$('scanBtn').disabled=true;
  const bl=$('backLink');bl.style.pointerEvents='none';bl.style.opacity='.4';
  show('inf','Salvat! Placa reporneste pe '+ssid+'... Se incarca pagina, asteapta (~10-15s) fara sa inchizi.');
  let left=10;
  const tick=async()=>{
    try{
      const r=await fetch('./api/diag/status',{cache:'no-store'});
      if(r.ok){show('ok','Placa este online! Redirectionez catre panou...');setTimeout(()=>location.href='./',600);return;}
    }catch(_){}
    if(--left>0){setTimeout(tick,2000);}
    else{bl.style.pointerEvents='';bl.style.opacity='';$('saveBtn').disabled=false;$('scanBtn').disabled=false;show('err','Placa nu a raspuns inca pe aceasta retea. Daca parola a fost gresita, conecteaza-te la hotspot-ul deschis SmartHeating-Setup (fara parola).');}
  };
  setTimeout(tick,4000);
}
$('saveBtn').onclick=async()=>{
  const ssid=$('net').value==='__manual__'?$('man').value.trim():$('net').value;
  if(!ssid){show('err','Selecteaza sau introdu un SSID.');return;}
  let keepLocked=false;
  $('saveBtn').disabled=true;show('inf','Testez conexiunea Wi-Fi (max 10s)...');
  try{
    const ap=$('apw').value.trim();if(ap)localStorage.setItem('sh_admin_pass_v2',ap);
    const body=new URLSearchParams({ssid,pass:$('pw').value,cloud:$('cld').checked?'1':'0',name:$('dname').value.trim()});
    const r=await fetch('api/wifi/setup',{method:'POST',headers:{...hdrs(),'Content-Type':'application/x-www-form-urlencoded'},body});
    if(r.status===401||r.status===403){$('authBox').style.display='block';show('err','Parola Admin gresita sau lipsa.');return;}
    const txt=await r.text();let d={};try{d=JSON.parse(txt);}catch(_){}
    if(!r.ok||d.status!=='ok'){show('err',d.error||('Eroare HTTP '+r.status+' — conexiune intrerupta.'));return;}
    keepLocked=true;
    if(d.deferred){waitOnline(d.ssid);return;}
    showOkDone(d);
  }catch(e){show('err','Eroare: '+e);}finally{if(!keepLocked)$('saveBtn').disabled=false;}
};
scan();
</script></body></html>)rawliteral";

void jsonEscapeInto(const char* src, char* dst, size_t cap) {
  size_t j = 0;
  for (size_t i = 0; src && src[i] && j + 2 < cap; i++) {
    unsigned char c = (unsigned char)src[i];
    if (c == '"' || c == '\\') {
      if (j + 3 >= cap) break;
      dst[j++] = '\\';
      dst[j++] = (char)c;
    } else if (c >= 0x20) {
      dst[j++] = (char)c;
    }
  }
  dst[j] = '\0';
}

void handleWifiPortal() {
  sendCorsHeaders();
  server.sendHeader("Cache-Control", "no-store");
  server.send_P(200, "text/html; charset=utf-8", WIFI_PORTAL_HTML);
}

void handleApiWifiScan() {
  if (!requireWifiPortalOrAuth()) return;
  if (WiFi.status() != WL_CONNECTED) {
    // Abort ongoing STA reconnect attempts before scanning in AP_STA mode so scanNetworks() succeeds.
    WiFi.disconnect(false, false);
    delay(100);
  }
  App::feedLoopWatchdog();
  int n = WiFi.scanNetworks(false, false);
  App::feedLoopWatchdog();
  struct NetEntry { String ssid; int32_t rssi; bool sec; };
  NetEntry best[20];
  int count = 0;
  for (int i = 0; i < n; i++) {
    String s = WiFi.SSID(i);
    if (s.length() == 0) continue;
    int32_t rssi = WiFi.RSSI(i);
    bool sec = (WiFi.encryptionType(i) != WIFI_AUTH_OPEN);
    int found = -1;
    for (int k = 0; k < count; k++) {
      if (best[k].ssid == s) { found = k; break; }
    }
    if (found >= 0) {
      if (rssi > best[found].rssi) { best[found].rssi = rssi; best[found].sec = sec; }
    } else if (count < 20) {
      best[count++] = {s, rssi, sec};
    } else {
      int weakest = 0;
      for (int k = 1; k < count; k++) if (best[k].rssi < best[weakest].rssi) weakest = k;
      if (rssi > best[weakest].rssi) best[weakest] = {s, rssi, sec};
    }
  }
  WiFi.scanDelete();
  for (int i = 0; i < count; i++) {
    for (int k = i + 1; k < count; k++) {
      if (best[k].rssi > best[i].rssi) { NetEntry tmp = best[i]; best[i] = best[k]; best[k] = tmp; }
    }
  }

  char curSsid[33], escSsid[72], ser[12], escSer[24], pairCode[8] = "", escCode[16];
  wifiGetActiveSsid(curSsid, sizeof(curSsid));
  jsonEscapeInto(curSsid, escSsid, sizeof(escSsid));
  cloudClient.getSerial(ser, sizeof(ser));
  jsonEscapeInto(ser, escSer, sizeof(escSer));
  if (!cloudClient.isPaired()) {
    CloudStatus cst;
    cloudClient.getStatus(cst);
    strlcpy(pairCode, cst.pairCode, sizeof(pairCode));
  }
  jsonEscapeInto(pairCode, escCode, sizeof(escCode));
  JsonOut o;
  o.put("{\"status\":\"ok\",\"currentSsid\":\"%s\",\"connected\":%s,\"ip\":\"%s\",\"serial\":\"%s\",\"cloudPaired\":%s,\"pairCode\":\"%s\",\"networks\":[",
        escSsid, tf(WiFi.status() == WL_CONNECTED),
        WiFi.status() == WL_CONNECTED ? WiFi.localIP().toString().c_str() : "",
        escSer, tf(cloudClient.isPaired()), escCode);
  for (int i = 0; i < count; i++) {
    char esc[72];
    jsonEscapeInto(best[i].ssid.c_str(), esc, sizeof(esc));
    o.put("%s{\"ssid\":\"%s\",\"rssi\":%ld,\"secure\":%s}",
          i > 0 ? "," : "", esc, (long)best[i].rssi, tf(best[i].sec));
  }
  o.put("]}");
  o.end();
}

void handleApiWifiSetup() {
  if (!requireWifiPortalOrAuth()) return;
  sendCorsHeaders();
  if (!server.hasArg("ssid")) {
    server.send(400, "application/json", F("{\"status\":\"error\",\"error\":\"Lipseste parametrul ssid\"}"));
    return;
  }
  String ssid = server.arg("ssid");
  String pass = server.hasArg("pass") ? server.arg("pass") : "";
  ssid.trim();
  if (ssid.length() == 0 || ssid.length() > 32 || pass.length() > 63) {
    server.send(400, "application/json", F("{\"status\":\"error\",\"error\":\"SSID (1-32) sau parola (max 63) invalida\"}"));
    return;
  }

  // When accessed over LAN/reverse proxy, respond before resetting STA Wi-Fi so the proxy does not emit HTTP 502.
  if (!isWifiPortalClient()) {
    wifiSaveCredentials(ssid.c_str(), pass.c_str());
    char esc[72];
    jsonEscapeInto(ssid.c_str(), esc, sizeof(esc));
    char resp[192];
    snprintf(resp, sizeof(resp), "{\"status\":\"ok\",\"deferred\":true,\"ssid\":\"%s\"}", esc);
    server.send(200, "application/json", resp);
    wifiScheduleReboot(1500);
    return;
  }

  // Keep AP active during STA test so captive clients keep the connection
  WiFi.mode(wifiIsSoftApActive() ? WIFI_AP_STA : WIFI_STA);
  WiFi.begin(ssid.c_str(), pass.c_str());
  uint32_t t0 = millis();
  while (WiFi.status() != WL_CONNECTED && (millis() - t0) < 10000UL) {
    App::feedLoopWatchdog();
    delay(250);
  }

  if (WiFi.status() == WL_CONNECTED) {
    WiFi.setAutoReconnect(true);
    wifiSaveCredentials(ssid.c_str(), pass.c_str());
    if (server.hasArg("name")) {
      String devName = server.arg("name");
      devName.trim();
      if (devName.length() > 0) {
        cloudClient.setDeviceName(devName.c_str());
      }
    }
    bool wantCloud = !server.hasArg("cloud") || server.arg("cloud") != "0";
    cloudClient.setEnabled(wantCloud);
    char pairCode[8] = "";
    char cloudErr[128] = "";
    if (wantCloud && !cloudClient.isPaired()) {
      if (cloudClient.startPairing(cloudErr, sizeof(cloudErr), true)) {
        uint32_t waitStart = millis();
        while (cloudClient.isBusy() && (millis() - waitStart) < 7000UL) {
          App::feedLoopWatchdog();
          delay(100);
        }
        cloudClient.flushPendingSave();
        CloudStatus cst;
        cloudClient.getStatus(cst);
        strlcpy(pairCode, cst.pairCode, sizeof(pairCode));
        if (!pairCode[0] && cst.lastError[0]) {
          strlcpy(cloudErr, cst.lastError, sizeof(cloudErr));
        }
      }
    }
    wifiRestartMdns();
    char ser[12] = "";
    cloudClient.getSerial(ser, sizeof(ser));
    char esc[72], escSer[24], escCode[16], escCloudErr[192], escMdns[48];
    jsonEscapeInto(ssid.c_str(), esc, sizeof(esc));
    jsonEscapeInto(ser, escSer, sizeof(escSer));
    jsonEscapeInto(pairCode, escCode, sizeof(escCode));
    jsonEscapeInto(cloudErr, escCloudErr, sizeof(escCloudErr));
    jsonEscapeInto(wifiGetMdnsHost(), escMdns, sizeof(escMdns));
    char resp[576];
    snprintf(resp, sizeof(resp),
             "{\"status\":\"ok\",\"ssid\":\"%s\",\"ip\":\"%s\",\"mdns\":\"http://%s.local\",\"serial\":\"%s\",\"cloudEnabled\":%s,\"claimUrl\":\"https://heating.mysmarthome.cc/?claim=%s\",\"pairCode\":\"%s\",\"cloudError\":\"%s\"}",
             esc, WiFi.localIP().toString().c_str(), escMdns, escSer, tf(wantCloud),
             pairCode[0] ? escCode : escSer, escCode, escCloudErr);
    server.send(200, "application/json", resp);
    wifiScheduleReboot(180000);
    return;
  }

  wifiReconnectSaved();
  server.send(400, "application/json",
              F("{\"status\":\"error\",\"error\":\"Conectare esuata in 10s. Verifica parola sau semnalul Wi-Fi.\"}"));
}

void handleApiWifiFinish() {
  if (!requireWifiPortalOrAuth()) return;
  sendCorsHeaders();
  server.send(200, "application/json", F("{\"status\":\"ok\",\"rebooting\":true}"));
  wifiScheduleReboot(600);
}

void handleApiConsoleTail() {
  if (!requireAuth()) return;
  sendCorsHeaders();
  String full = netConsole.getLogsSince(0);
  const size_t kMaxRaw = 1350;
  size_t total = full.length();
  bool truncated = total > kMaxRaw;
  size_t start = truncated ? (total - kMaxRaw) : 0;
  if (truncated) {
    int nl = full.indexOf('\n', (unsigned int)start);
    if (nl >= 0 && (size_t)nl + 1 < total) {
      start = (size_t)nl + 1;
    }
  }

  String out;
  while (true) {
    JsonDocument doc;
    doc["status"] = "ok";
    doc["truncated"] = truncated;
    doc["logs"] = full.substring((unsigned int)start);
    out = "";
    serializeJson(doc, out);
    if (out.length() <= 1980 || start + 64 >= total) break;
    truncated = true;
    start += 128;
    int nl = full.indexOf('\n', (unsigned int)start);
    if (nl >= 0 && (size_t)nl + 1 < total) start = (size_t)nl + 1;
  }
  server.send(200, "application/json", out);
}

void handleApiSystemReboot() {
  if (!requireAuth()) return;
  sendCorsHeaders();
  // FR-3 safety gate: refuse reboot while boiler is ON or in overrun PENDING_OFF
  if ((boilerRadio.hasTransmittedOnce() && boilerRadio.isLastCommandOn()) ||
      boilerRadio.getPendingAction() == PENDING_OFF) {
    server.send(409, "application/json",
                F("{\"status\":\"error\",\"error\":\"Centrala este pornita sau in oprire intarziata; asteapta oprirea inainte de restart.\"}"));
    return;
  }
  netConsole.println(F("[SYSTEM] Remote reboot scheduled (4.5s)"));
  server.send(200, "application/json", F("{\"status\":\"ok\",\"rebooting\":true,\"delayMs\":4500}"));
  wifiScheduleReboot(4500);
}

void handleApiSystemFactoryReset() {
  if (!requireAuth()) return;
  sendCorsHeaders();
  // FR-3 safety gate: refuse factory reset while boiler is ON or in overrun PENDING_OFF
  if ((boilerRadio.hasTransmittedOnce() && boilerRadio.isLastCommandOn()) ||
      boilerRadio.getPendingAction() == PENDING_OFF) {
    server.send(409, "application/json",
                F("{\"status\":\"error\",\"error\":\"Centrala este pornita sau in oprire intarziata; asteapta oprirea inainte de resetare la fabrica.\"}"));
    return;
  }
  String confirm = server.arg("confirm");
  if (confirm.length() == 0 && server.hasArg("plain")) {
    JsonDocument doc;
    if (deserializeJson(doc, server.arg("plain")) == DeserializationError::Ok) {
      confirm = doc["confirm"] | "";
    }
  }
  if (confirm != "FACTORY_RESET") {
    server.send(400, "application/json",
                F("{\"status\":\"error\",\"error\":\"Confirmare invalida. Trimite confirm=FACTORY_RESET.\"}"));
    return;
  }
  netConsole.println(F("[SYSTEM] Remote factory reset scheduled (2.5s)"));
  server.send(200, "application/json",
              F("{\"status\":\"ok\",\"factoryResetting\":true,\"delayMs\":2500}"));
  systemScheduleFactoryReset(2500);
}

void handleCaptiveProbe() {
  if (isWifiPortalClient()) {
    sendCaptiveRedirect();
    return;
  }
  server.send(404, "application/json", F("{\"status\":\"error\",\"error\":\"not_found\"}"));
}

void handleApiAuthVerify() {
  if (!requireAuth()) return;
  sendCorsHeaders();
  char resp[96];
  snprintf(resp, sizeof(resp), "{\"status\":\"ok\",\"authenticated\":true,\"lanAuthEnabled\":%s}",
           tf(commands.isLanAuthEnabled()));
  server.send(200, "application/json", resp);
}

void handleApiAuthLanLock() {
  if (!requireAuth()) return;
  sendCorsHeaders();
  if (!server.hasArg("enabled")) {
    server.send(400, "application/json", F("{\"status\":\"error\",\"error\":\"missing enabled\"}"));
    return;
  }
  bool en = (server.arg("enabled") == "1" || server.arg("enabled") == "true");
  if (en && server.hasArg("pass")) {
    String pass = server.arg("pass");
    pass.trim();
    if (pass.length() < 8 || pass.length() > 63) {
      server.send(400, "application/json", F("{\"status\":\"error\",\"error\":\"Parola trebuie sa aiba 8-63 caractere\"}"));
      return;
    }
    if (!commands.setCredentials(commands.getUser(), pass.c_str(), true)) {
      server.send(500, "application/json", F("{\"status\":\"error\",\"error\":\"failed saving credentials\"}"));
      return;
    }
#ifndef SH_DEV_OPEN
    httpUpdater.setup(&server, "/update", commands.getUser(), commands.getPass());
#endif
  }
  if (!commands.setLanAuthEnabled(en)) {
    server.send(500, "application/json", F("{\"status\":\"error\",\"error\":\"failed saving lanAuthEnabled\"}"));
    return;
  }
  char resp[96];
  snprintf(resp, sizeof(resp), "{\"status\":\"ok\",\"lanAuthEnabled\":%s}", tf(commands.isLanAuthEnabled()));
  server.send(200, "application/json", resp);
}


