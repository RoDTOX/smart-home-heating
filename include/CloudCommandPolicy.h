#ifndef CLOUD_COMMAND_POLICY_H
#define CLOUD_COMMAND_POLICY_H

#include <stddef.h>
#include <stdint.h>
#include <string.h>

// Shared pure-C++ policy helpers for Etapa 3B-2 remote Cloud commands (no Arduino dependencies).
inline bool shIsCloudCommandPathAllowed(const char* pathWithQuery) {
  if (!pathWithQuery) return false;
  static constexpr const char* kPrefix = "/api/";
  static constexpr size_t kPrefixLen = 5;
  static constexpr size_t kMaxLen = 160;

  if (strncmp(pathWithQuery, kPrefix, kPrefixLen) != 0) return false;
  size_t len = strlen(pathWithQuery);
  if (len <= kPrefixLen || len > kMaxLen) return false;

  size_t queryPos = len;
  for (size_t i = 0; i < len; i++) {
    unsigned char ch = static_cast<unsigned char>(pathWithQuery[i]);
    if (ch < 0x20 || ch >= 0x7F || ch == ' ' || ch == '#' || ch == '\\') return false;
    if (i + 1 < len && pathWithQuery[i] == '.' && pathWithQuery[i + 1] == '.') return false;
    if (i + 1 < len && pathWithQuery[i] == '/' && pathWithQuery[i + 1] == '/') return false;
    if (ch == '?' && queryPos == len) queryPos = i;
  }

  static constexpr const char* kAllowed[] = {
      // Member comfort & schedule
      "/api/zones/setpoint",
      "/api/zones/toggle",
      "/api/zones/hold/clear",
      "/api/zones/window/clear",
      "/api/zones/window/threshold",
      "/api/schedule/enable",
      "/api/schedule/level",
      "/api/schedule/slots",
      "/api/schedule/reset",
      "/api/schedule/mode",
      "/api/schedule/constant",
      "/api/schedule/moment",
      "/api/schedule/names",
      "/api/season",
      // Owner / installer controls
      "/api/mode",
      "/api/boiler/on",
      "/api/boiler/off",
      "/api/boiler/cancel",
      "/api/boiler/runtime/reset",
      "/api/boiler/gas-meter",
      "/api/boiler/gas-meter/delete",
      "/api/boiler/gas-meter/update",
      "/api/zones/sensor",
      "/api/zones/relay-test",
      "/api/ble/bindkey",
      "/api/setup/location",
      "/api/setup/map-zone",
      "/api/setup/zone-add",
      "/api/setup/zone-delete",
      "/api/setup/sensor-search",
      "/api/setup/actuator-type",
      "/api/setup/pump",
      "/api/setup/sensor-timeout",
      "/api/config/system",
      "/api/config/import",
      "/api/diag/clear",
      "/api/diag/events/clear",
      "/api/diag/log",
      "/api/diag/exercise",
      "/api/maint/selftest",
      "/api/maint/exercise",
      "/api/history/clear",
      "/api/ota/config",
      "/api/ota/check",
      "/api/ota/pull",
      "/api/ota/abort",
      "/api/console/tail",
      "/api/system/reboot",
      "/api/assistant/key",
      "/api/assistant/chat",
  };

  for (size_t i = 0; i < sizeof(kAllowed) / sizeof(kAllowed[0]); i++) {
    size_t aLen = strlen(kAllowed[i]);
    if (aLen == queryPos && memcmp(pathWithQuery, kAllowed[i], aLen) == 0) {
      return true;
    }
  }
  return false;
}

inline bool shCloudConstantTimeEq(const char* a, const char* b, size_t expectedLen) {
  if (!a || !b) return false;
  if (strlen(a) != expectedLen || strlen(b) != expectedLen) return false;
  uint8_t diff = 0;
  for (size_t i = 0; i < expectedLen; i++) {
    diff |= static_cast<uint8_t>(a[i] ^ b[i]);
  }
  return diff == 0;
}

inline uint32_t shClampCloudPollSec(int pollSec) {
  if (pollSec < 3) return 3;
  if (pollSec > 60) return 60;
  return static_cast<uint32_t>(pollSec);
}

#endif  // CLOUD_COMMAND_POLICY_H
