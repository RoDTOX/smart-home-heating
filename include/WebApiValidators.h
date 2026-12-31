#ifndef WEB_API_VALIDATORS_H
#define WEB_API_VALIDATORS_H

#include <ctype.h>
#include <math.h>
#include <stddef.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

inline bool shSanitizeUiVersion(const char* raw, char* out, size_t cap) {
  if (!raw || !out || cap < 2) return false;
  size_t n = 0;
  for (const char* p = raw; *p != '\0' && n + 1 < cap; ++p) {
    char c = *p;
    bool ok = (c >= '0' && c <= '9') || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
              c == '.' || c == '-' || c == '_' || c == '+' || c == '(' || c == ')' || c == ' ';
    if (!ok) continue;
    out[n++] = c;
  }
  while (n > 0 && out[n - 1] == ' ') --n;
  out[n] = '\0';
  return n > 0;
}

inline bool shParseStrictFloat(const char* raw, float& out) {
  if (!raw) return false;
  const char* start = raw;
  while (*start != '\0' && isspace((unsigned char)*start)) ++start;
  if (*start == '\0') return false;
  char* end = nullptr;
  float v = strtof(start, &end);
  if (!end || end == start || !isfinite(v)) return false;
  while (*end != '\0' && isspace((unsigned char)*end)) ++end;
  if (*end != '\0') return false;
  out = v;
  return true;
}

inline bool shValidHexKey32(const char* s) {
  if (!s) return false;
  size_t len = strlen(s);
  if (len != 32) return false;
  for (size_t i = 0; i < 32; ++i) {
    if (!isxdigit((unsigned char)s[i])) return false;
  }
  return true;
}

inline bool shValidLabel(const char* s, size_t capacity, bool allowEmpty) {
  if (!s) return false;
  size_t len = strlen(s);
  if (len >= capacity || (!allowEmpty && len == 0)) return false;
  for (size_t i = 0; i < len; ++i) {
    char c = s[i];
    if ((uint8_t)c < 0x20 || c == '"' || c == '\\') return false;
  }
  return true;
}

inline bool shValidMac(const char* s) {
  if (!s) return false;
  size_t len = strlen(s);
  if (len == 0) return true;
  if (len != 17) return false;
  for (size_t i = 0; i < 17; ++i) {
    char c = s[i];
    if (i % 3 == 2 ? c != ':' : !isxdigit((unsigned char)c)) return false;
  }
  return true;
}

// RFC 9110 §13.1.2 If-None-Match comparison (weak W/, exact quoted, CSV list, wildcard *).
inline bool shEtagMatches(const char* ifNoneMatch, const char* etag) {
  if (!ifNoneMatch || !etag || ifNoneMatch[0] == '\0' || etag[0] == '\0') return false;
  // Normalize target etag by stripping optional weak prefix W/
  const char* target = etag;
  if ((target[0] == 'W' || target[0] == 'w') && target[1] == '/') target += 2;
  size_t targetLen = strlen(target);
  if (targetLen == 0) return false;

  const char* p = ifNoneMatch;
  while (*p != '\0') {
    while (*p == ' ' || *p == '\t' || *p == ',') ++p;
    if (*p == '\0') break;

    const char* start = p;
    bool inQuotes = false;
    while (*p != '\0') {
      if (*p == '"') inQuotes = !inQuotes;
      else if (*p == ',' && !inQuotes) break;
      ++p;
    }
    const char* end = p;
    while (end > start && (end[-1] == ' ' || end[-1] == '\t')) --end;
    size_t tokLen = (size_t)(end - start);
    if (tokLen == 1 && start[0] == '*') return true;
    if (tokLen >= 2 && (start[0] == 'W' || start[0] == 'w') && start[1] == '/') {
      start += 2;
      tokLen -= 2;
    }
    if (tokLen == targetLen && memcmp(start, target, targetLen) == 0) return true;
    if (*p == ',') ++p;
  }
  return false;
}

#endif // WEB_API_VALIDATORS_H
