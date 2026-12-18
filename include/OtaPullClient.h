#ifndef OTA_PULL_CLIENT_H
#define OTA_PULL_CLIENT_H

#include <stddef.h>
#include <stdint.h>

// Et. 3A: Outbound Pull-OTA client (daily check + SHA-256 verified pull gated by Maintenance::canStartOta)
enum class OtaPullState : uint8_t {
  Idle = 0,
  Checking = 1,
  Downloading = 2,
  Rebooting = 3,
  Error = 4,
};

struct OtaPullStatus {
  char currentVersion[24];
  bool checkEnabled;
  char serverUrl[96];
  OtaPullState state;
  uint8_t progressPct;
  bool updateAvailable;
  char latestVersion[24];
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

  bool setConfig(bool checkEnabled, const char* serverUrl);
  bool triggerCheck(char* errBuf = nullptr, size_t errCap = 0);
  bool triggerPull(char* errBuf = nullptr, size_t errCap = 0);
  void getStatus(OtaPullStatus& out) const;
  bool isBusy() const { return _busy; }

  // Exposed for background FreeRTOS tasks only
  void runCheckTask();
  void runPullTask();

private:
  bool _checkEnabled = true;
  char _serverUrl[96] = "http://heating.mysmarthome.cc";

  volatile OtaPullState _state = OtaPullState::Idle;
  volatile uint8_t _progressPct = 0;
  volatile bool _busy = false;
  bool _bootCheckDone = false;
  uint32_t _bootMs = 0;
  uint32_t _lastCheckMs = 0;
  bool _hasChecked = false;

  bool _updateAvailable = false;
  char _latestVersion[24] = "";
  char _fwUrl[128] = "";
  char _fwSha256[65] = "";
  uint32_t _fwSize = 0;
  char _uiUrl[128] = "";
  char _uiSha256[65] = "";
  uint32_t _uiSize = 0;
  char _releaseNotes[128] = "";
  char _lastError[128] = "";

  void loadConfig();
  void saveConfig();
  bool resolveUrl(const char* urlOrPath, char* out, size_t cap) const;
  void setError(const char* msg);
};

extern OtaPullClient otaPull;

#endif // OTA_PULL_CLIENT_H
