#ifndef CLOUD_CLIENT_H
#define CLOUD_CLIENT_H

#include <Arduino.h>
#include <stddef.h>
#include <stdint.h>

// Et. 3B-1: Outbound encrypted pairing (ECDH P-256 + AES-256-GCM) + 20s heartbeat to heating.mysmarthome.cc
struct CloudStatus {
  bool enabled;
  bool paired;
  char serial[12];
  char deviceId[24];
  char serverUrl[96];
  bool pairingActive;
  char pairCode[8];
  uint32_t pairExpiresSec;
  bool busy;
  bool syncedOnce;
  uint32_t lastSyncSecAgo;
  char lastError[128];
};

class CloudClient {
public:
  void begin();
  void update();
  void flushPendingSave();

  bool isEnabled() const { return _cloudEnabled; }
  void setEnabled(bool en);
  bool isPaired() const { return _paired; }
  bool isBusy() const { return _busy; }
  bool isPairingActive() const { return _pairingActive; }
  void getSerial(char* out, size_t cap) const;
  void setDeviceName(const char* name);
  void getDeviceName(char* out, size_t cap) const;
  bool getCustomDeviceName(char* out, size_t cap) const;

  bool startPairing(char* errBuf = nullptr, size_t errCap = 0, bool allowWhileAp = false, bool persist = true);
  bool unpair(char* errBuf = nullptr, size_t errCap = 0);
  void getStatus(CloudStatus& out) const;
  bool verifyLocalSecret(const char* candidate) const;
  void deferOtaCheck();
  void deferOtaPull();
  void markConfigDirty(uint8_t mask);
  bool consumeWifiRecoveryRequest();
  uint32_t getLastSyncOkMs() const { return _lastSyncOkMs; }

  // Exposed for background FreeRTOS tasks on Core 0 only
  void runPairStartTask();
  void runPairPollTask();
  void runHeartbeatTask();
  void runReleaseTask();

private:
  enum class DeferredOta : uint8_t { None = 0, Check = 1, Pull = 2 };

  bool _cloudEnabled = false;
  bool _paired = false;
  char _deviceId[24] = "";
  char _deviceName[36] = "";
  char _deviceToken[65] = "";
  char _localSecret[33] = "";
  bool _releasePending = false;
  char _releaseDeviceId[24] = "";
  char _releaseToken[65] = "";
  char _serverUrl[96] = "http://heating.mysmarthome.cc";

  bool _pairingActive = false;
  bool _persistPair = false;
  char _pairCode[8] = "";
  char _claimSecret[65] = "";
  uint32_t _pairExpiresMs = 0;
  uint32_t _lastPairPollMs = 0;
  uint32_t _lastAutoAnnounceMs = 0;

  volatile bool _busy = false;
  volatile bool _pendingSave = false;
  volatile bool _fastFollowupPending = false;
  volatile uint8_t _followupDirtyMask = 0;
  volatile bool _deviceNameDirty = false;
  bool _inFlightDeviceName = false;
  uint8_t _inFlightDirtyMask = 0;
  bool _pendingFollowup = false;
  volatile bool _wifiRecoveryRequested = false;
  volatile DeferredOta _deferredOta = DeferredOta::None;
  bool _syncedOnce = false;
  bool _pendingFullSync = false;
  uint8_t _consecNetFails = 0;
  uint8_t _consecAuthFails = 0;
  uint32_t _bootMs = 0;
  uint32_t _pollIntervalMs = 20000UL;
  uint32_t _lastSyncAttemptMs = 0;
  uint32_t _lastSyncOkMs = 0;
  uint32_t _lastSyncDoneMs = 0;
  uint32_t _lastFullSyncMs = 0;
  uint64_t _lastSentSeq = 0;
  uint32_t _hbSeqCounter = 0;
  char _lastError[128] = "";
  String _pendingPayload;

  void loadConfig();
  void saveConfig();
  void setError(const char* msg);
};

extern CloudClient cloudClient;

#endif // CLOUD_CLIENT_H
