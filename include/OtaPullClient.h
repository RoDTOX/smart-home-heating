#ifndef OTA_PULL_CLIENT_H
#define OTA_PULL_CLIENT_H

#include <stddef.h>
#include <stdint.h>

// Parses up to 4 dot-separated numeric version parts (optional leading 'v'/'V').
// Returns false on null, empty, overflow, or invalid characters.
inline bool shParseVersionQuad(const char* s, uint32_t out[4]) {
  if (!s || !out) return false;
  if (*s == 'v' || *s == 'V') s++;
  if (!*s) return false;
  for (uint8_t i = 0; i < 4; i++) out[i] = 0;
  uint8_t part = 0;
  while (*s) {
    if (part >= 4) return false;
    if (*s < '0' || *s > '9') return false;
    uint32_t val = 0;
    while (*s >= '0' && *s <= '9') {
      if (val > 99999UL) return false;
      val = val * 10UL + static_cast<uint32_t>(*s - '0');
      s++;
    }
    out[part++] = val;
    if (*s == '.') {
      s++;
      if (!*s) return false; // trailing dot
    } else if (*s != '\0') {
      return false;
    }
  }
  return part > 0;
}

// Returns true iff candidate dotted numeric version (e.g. "26.12.27.01") is strictly newer than current.
inline bool shIsNewerVersion(const char* candidate, const char* current) {
  uint32_t a[4], b[4];
  if (!shParseVersionQuad(candidate, a) || !shParseVersionQuad(current, b)) return false;
  for (uint8_t i = 0; i < 4; i++) {
    if (a[i] != b[i]) return a[i] > b[i];
  }
  return false;
}

// Returns true iff candidate and current are valid dotted numeric versions with identical quads.
inline bool shIsEqualVersion(const char* candidate, const char* current) {
  uint32_t a[4], b[4];
  if (!shParseVersionQuad(candidate, a) || !shParseVersionQuad(current, b)) return false;
  for (uint8_t i = 0; i < 4; i++) {
    if (a[i] != b[i]) return false;
  }
  return true;
}

// UI-only OTA is permitted ONLY when manifest FW version equals installed FW (never downgrade),
// manifest carries a valid ECDSA-signed UI entry, and local LittleFS UI SHA-256 differs.
inline bool shShouldAllowUiOnlyOta(const char* candidateFw, const char* currentFw,
                                   bool hasValidUiManifest, bool localUiMatchesSha) {
  if (!hasValidUiManifest || localUiMatchesSha) return false;
  return shIsEqualVersion(candidateFw, currentFw);
}

// Auto-install policy:
// - Critical FW updates: install immediately when naturally idle (canStartOta == true),
//   or force safe quiesce once criticalAgeMs >= 3600000UL (max 1 hour after detection).
// - Non-critical FW or UI-only updates: auto-install ONLY when autoInstall is enabled,
//   within the overnight window (localHour in [0..5], NTP synced) AND naturally idle (canStartOta == true).
inline bool shShouldAutoInstallOta(bool autoInstall, bool critical,
                                   bool updateAvailable, bool uiOnlyUpdate,
                                   bool canStartOta, bool cooldownOk,
                                   bool timeValid, int localHour,
                                   uint32_t criticalAgeMs) {
  if (!cooldownOk) return false;
  if (critical && updateAvailable) {
    if (canStartOta) return true;
    return criticalAgeMs >= 3600000UL;
  }
  if (!autoInstall) return false;
  if (!updateAvailable && !uiOnlyUpdate) return false;
  if (!timeValid || localHour < 0 || localHour >= 6) return false;
  return canStartOta;
}

// Et. 3A: Outbound Pull-OTA client (daily check + SHA-256 verified pull gated by Maintenance::canStartOta)
enum class OtaPullState : uint8_t {
  Idle = 0,
  Checking = 1,
  Downloading = 2,
  Rebooting = 3,
  Error = 4,
  WaitingBoilerOff = 5,
};

struct OtaPullStatus {
  char currentVersion[24];
  bool checkEnabled;
  bool autoInstall;
  char serverUrl[96];
  OtaPullState state;
  uint8_t progressPct;
  bool updateAvailable;
  bool uiOnlyUpdate;
  bool critical;
  char latestVersion[24];
  char latestUiVersion[24];
  uint32_t fwSize;
  uint32_t uiSize;
  char releaseNotes[128];
  bool hasChecked;
  uint32_t lastCheckSecAgo;
  char lastError[128];
  bool canStartOta;
  char quietReason[64];
};

class OtaPullClient {
public:
  void begin();
  void update();

  bool setConfig(bool checkEnabled, const char* serverUrl, int8_t autoInstall = -1);
  bool preflightCheck(char* errBuf = nullptr, size_t errCap = 0, bool ignoreCloudBusy = false) const;
  bool preflightPull(char* errBuf = nullptr, size_t errCap = 0, bool ignoreCloudBusy = false, bool allowQuiesce = false) const;
  bool triggerCheck(char* errBuf = nullptr, size_t errCap = 0);
  bool triggerPull(char* errBuf = nullptr, size_t errCap = 0);
  bool triggerAbort(char* errBuf = nullptr, size_t errCap = 0);
  void getStatus(OtaPullStatus& out) const;
  bool isBusy() const { return _busy; }

  // Exposed for background FreeRTOS tasks only
  void runCheckTask();
  void runPullTask();

private:
  bool _checkEnabled = true;
  bool _autoInstall = true;
  char _serverUrl[96] = "http://heating.mysmarthome.cc";

  volatile OtaPullState _state = OtaPullState::Idle;
  volatile uint8_t _progressPct = 0;
  volatile bool _busy = false;
  volatile bool _abortRequested = false;
  bool _quiescePending = false;
  uint32_t _quiesceStartMs = 0;
  bool _bootCheckDone = false;
  uint32_t _bootMs = 0;
  uint32_t _lastCheckMs = 0;
  bool _hasChecked = false;

  bool _updateAvailable = false;
  bool _uiOnlyUpdate = false;
  bool _critical = false;
  uint32_t _criticalDetectedMs = 0;
  char _criticalDetectedVer[24] = "";
  char _autoAttemptedTag[32] = "";
  uint32_t _lastAutoAttemptMs = 0;
  char _latestVersion[24] = "";
  char _fwUrl[128] = "";
  char _fwSha256[65] = "";
  uint32_t _fwSize = 0;
  char _uiUrl[128] = "";
  char _uiSha256[65] = "";
  char _uiVersion[24] = "";
  uint32_t _uiSize = 0;
  char _releaseNotes[128] = "";
  char _lastError[128] = "";

  void loadConfig();
  void saveConfig();
  bool fetchAndVerifyManifest();
  bool resolveUrl(const char* urlOrPath, char* out, size_t cap) const;
  void setError(const char* msg);
};

extern OtaPullClient otaPull;

#endif // OTA_PULL_CLIENT_H
