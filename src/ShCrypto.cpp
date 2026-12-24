#include "ShCrypto.h"
#include "ShCryptoKeys.h"

#include <esp_idf_version.h>
#include <esp_system.h>
#include <mbedtls/bignum.h>
#include <mbedtls/ecdh.h>
#include <mbedtls/ecdsa.h>
#include <mbedtls/ecp.h>
#include <mbedtls/gcm.h>
#include <mbedtls/sha256.h>
#include <string.h>

namespace {

int espRngCallback(void*, unsigned char* buf, size_t len) {
  esp_fill_random(buf, len);
  return 0;
}

void shaStarts(mbedtls_sha256_context* ctx) {
#if defined(ESP_IDF_VERSION_MAJOR) && (ESP_IDF_VERSION_MAJOR >= 5)
  mbedtls_sha256_starts(ctx, 0);
#else
  mbedtls_sha256_starts_ret(ctx, 0);
#endif
}

void shaUpdate(mbedtls_sha256_context* ctx, const uint8_t* data, size_t len) {
#if defined(ESP_IDF_VERSION_MAJOR) && (ESP_IDF_VERSION_MAJOR >= 5)
  mbedtls_sha256_update(ctx, data, len);
#else
  mbedtls_sha256_update_ret(ctx, data, len);
#endif
}

void shaFinish(mbedtls_sha256_context* ctx, uint8_t out[32]) {
#if defined(ESP_IDF_VERSION_MAJOR) && (ESP_IDF_VERSION_MAJOR >= 5)
  mbedtls_sha256_finish(ctx, out);
#else
  mbedtls_sha256_finish_ret(ctx, out);
#endif
}

void sha256Prefixed(const char* prefix, const uint8_t* data, size_t dataLen, uint8_t out[32]) {
  mbedtls_sha256_context ctx;
  mbedtls_sha256_init(&ctx);
  shaStarts(&ctx);
  if (prefix) shaUpdate(&ctx, reinterpret_cast<const uint8_t*>(prefix), strlen(prefix));
  if (data && dataLen > 0) shaUpdate(&ctx, data, dataLen);
  shaFinish(&ctx, out);
  mbedtls_sha256_free(&ctx);
}

int hexVal(char c) {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  if (c >= 'A' && c <= 'F') return c - 'A' + 10;
  return -1;
}

bool parseHexBytes(const char* hex, uint8_t* out, size_t outLen) {
  if (!hex || strlen(hex) != outLen * 2) return false;
  for (size_t i = 0; i < outLen; i++) {
    int hi = hexVal(hex[i * 2]);
    int lo = hexVal(hex[i * 2 + 1]);
    if (hi < 0 || lo < 0) return false;
    out[i] = static_cast<uint8_t>((hi << 4) | lo);
  }
  return true;
}

}  // namespace

bool shVerifyOtaManifestSig(const uint8_t* msg, size_t msgLen, const char* sigHex128) {
  if (!msg || !sigHex128) return false;
  uint8_t sigRaw[64];
  if (!parseHexBytes(sigHex128, sigRaw, sizeof(sigRaw))) return false;

  uint8_t hash[32];
  sha256Prefixed(nullptr, msg, msgLen, hash);

  mbedtls_ecp_group grp;
  mbedtls_ecp_point Q;
  mbedtls_mpi r, s;
  mbedtls_ecp_group_init(&grp);
  mbedtls_ecp_point_init(&Q);
  mbedtls_mpi_init(&r);
  mbedtls_mpi_init(&s);

  bool ok = false;
  if (mbedtls_ecp_group_load(&grp, MBEDTLS_ECP_DP_SECP256R1) == 0 &&
      mbedtls_ecp_point_read_binary(&grp, &Q, SH_OTA_PUB_KEY, sizeof(SH_OTA_PUB_KEY)) == 0 &&
      mbedtls_mpi_read_binary(&r, sigRaw, 32) == 0 &&
      mbedtls_mpi_read_binary(&s, sigRaw + 32, 32) == 0 &&
      mbedtls_ecdsa_verify(&grp, hash, sizeof(hash), &Q, &r, &s) == 0) {
    ok = true;
  }

  mbedtls_mpi_free(&s);
  mbedtls_mpi_free(&r);
  mbedtls_ecp_point_free(&Q);
  mbedtls_ecp_group_free(&grp);
  return ok;
}

bool shEcdhDerivePairKeys(uint8_t devPubOut[SH_PUB_KEY_LEN],
                          uint8_t reqKeyOut[SH_AES_KEY_LEN],
                          uint8_t respKeyOut[SH_AES_KEY_LEN]) {
  if (!devPubOut || !reqKeyOut || !respKeyOut) return false;

  mbedtls_ecp_group grp;
  mbedtls_ecp_point devQ, hubQ;
  mbedtls_mpi d, z;
  mbedtls_ecp_group_init(&grp);
  mbedtls_ecp_point_init(&devQ);
  mbedtls_ecp_point_init(&hubQ);
  mbedtls_mpi_init(&d);
  mbedtls_mpi_init(&z);

  uint8_t shared[32];
  memset(shared, 0, sizeof(shared));
  size_t olen = 0;
  bool ok = false;

  if (mbedtls_ecp_group_load(&grp, MBEDTLS_ECP_DP_SECP256R1) == 0 &&
      mbedtls_ecp_gen_keypair(&grp, &d, &devQ, espRngCallback, nullptr) == 0 &&
      mbedtls_ecp_point_write_binary(&grp, &devQ, MBEDTLS_ECP_PF_UNCOMPRESSED, &olen, devPubOut, SH_PUB_KEY_LEN) == 0 &&
      olen == SH_PUB_KEY_LEN &&
      mbedtls_ecp_point_read_binary(&grp, &hubQ, SH_HUB_PUB_KEY, sizeof(SH_HUB_PUB_KEY)) == 0 &&
      mbedtls_ecdh_compute_shared(&grp, &z, &hubQ, &d, espRngCallback, nullptr) == 0 &&
      mbedtls_mpi_write_binary(&z, shared, sizeof(shared)) == 0) {
    sha256Prefixed("sh-pair-req-v1:", shared, sizeof(shared), reqKeyOut);
    sha256Prefixed("sh-pair-resp-v1:", shared, sizeof(shared), respKeyOut);
    ok = true;
  }

  memset(shared, 0, sizeof(shared));
  mbedtls_mpi_free(&z);
  mbedtls_mpi_free(&d);
  mbedtls_ecp_point_free(&hubQ);
  mbedtls_ecp_point_free(&devQ);
  mbedtls_ecp_group_free(&grp);
  return ok;
}

void shDeriveHeartbeatKey(const char* deviceToken, uint8_t hbKeyOut[SH_AES_KEY_LEN]) {
  const uint8_t* tok = reinterpret_cast<const uint8_t*>(deviceToken ? deviceToken : "");
  size_t tokLen = deviceToken ? strlen(deviceToken) : 0;
  sha256Prefixed("sh-hb-v1:", tok, tokLen, hbKeyOut);
}

bool shAes256GcmEncrypt(const uint8_t key[SH_AES_KEY_LEN],
                        const uint8_t* aad, size_t aadLen,
                        const uint8_t* plain, size_t plainLen,
                        uint8_t* outBuf) {
  if (!key || !outBuf || (plainLen > 0 && !plain) || (aadLen > 0 && !aad)) return false;

  esp_fill_random(outBuf, SH_GCM_NONCE_LEN);

  mbedtls_gcm_context gcm;
  mbedtls_gcm_init(&gcm);
  bool ok = false;
  if (mbedtls_gcm_setkey(&gcm, MBEDTLS_CIPHER_ID_AES, key, 256) == 0 &&
      mbedtls_gcm_crypt_and_tag(&gcm, MBEDTLS_GCM_ENCRYPT, plainLen,
                                outBuf, SH_GCM_NONCE_LEN,
                                aad, aadLen,
                                plain, outBuf + SH_GCM_NONCE_LEN,
                                SH_GCM_TAG_LEN, outBuf + SH_GCM_NONCE_LEN + plainLen) == 0) {
    ok = true;
  }
  mbedtls_gcm_free(&gcm);
  return ok;
}

bool shAes256GcmDecrypt(const uint8_t key[SH_AES_KEY_LEN],
                        const uint8_t* aad, size_t aadLen,
                        const uint8_t* inBuf, size_t inLen,
                        uint8_t* plainOut, size_t* plainLenOut) {
  if (!key || !inBuf || !plainOut || !plainLenOut || inLen < SH_GCM_OVERHEAD) return false;
  if (aadLen > 0 && !aad) return false;

  size_t ctLen = inLen - SH_GCM_OVERHEAD;
  mbedtls_gcm_context gcm;
  mbedtls_gcm_init(&gcm);
  bool ok = false;
  if (mbedtls_gcm_setkey(&gcm, MBEDTLS_CIPHER_ID_AES, key, 256) == 0 &&
      mbedtls_gcm_auth_decrypt(&gcm, ctLen,
                               inBuf, SH_GCM_NONCE_LEN,
                               aad, aadLen,
                               inBuf + SH_GCM_NONCE_LEN + ctLen, SH_GCM_TAG_LEN,
                               inBuf + SH_GCM_NONCE_LEN, plainOut) == 0) {
    *plainLenOut = ctLen;
    ok = true;
  }
  mbedtls_gcm_free(&gcm);
  return ok;
}

bool shAes256GcmEncryptInPlace(const uint8_t key[SH_AES_KEY_LEN],
                               const uint8_t* aad, size_t aadLen,
                               uint8_t* wireBuf, size_t plainLen) {
  if (!key || !wireBuf || (aadLen > 0 && !aad)) return false;

  esp_fill_random(wireBuf, SH_GCM_NONCE_LEN);

  mbedtls_gcm_context gcm;
  mbedtls_gcm_init(&gcm);
  bool ok = false;
  uint8_t* dataPtr = wireBuf + SH_GCM_NONCE_LEN;
  if (mbedtls_gcm_setkey(&gcm, MBEDTLS_CIPHER_ID_AES, key, 256) == 0 &&
      mbedtls_gcm_crypt_and_tag(&gcm, MBEDTLS_GCM_ENCRYPT, plainLen,
                                wireBuf, SH_GCM_NONCE_LEN,
                                aad, aadLen,
                                dataPtr, dataPtr,
                                SH_GCM_TAG_LEN, dataPtr + plainLen) == 0) {
    ok = true;
  }
  mbedtls_gcm_free(&gcm);
  return ok;
}

bool shAes256GcmDecryptInPlace(const uint8_t key[SH_AES_KEY_LEN],
                               const uint8_t* aad, size_t aadLen,
                               uint8_t* wireBuf, size_t inLen,
                               size_t* plainLenOut) {
  if (!key || !wireBuf || !plainLenOut || inLen < SH_GCM_OVERHEAD) return false;
  if (aadLen > 0 && !aad) return false;

  size_t ctLen = inLen - SH_GCM_OVERHEAD;
  uint8_t* dataPtr = wireBuf + SH_GCM_NONCE_LEN;
  mbedtls_gcm_context gcm;
  mbedtls_gcm_init(&gcm);
  bool ok = false;
  if (mbedtls_gcm_setkey(&gcm, MBEDTLS_CIPHER_ID_AES, key, 256) == 0 &&
      mbedtls_gcm_auth_decrypt(&gcm, ctLen,
                               wireBuf, SH_GCM_NONCE_LEN,
                               aad, aadLen,
                               dataPtr + ctLen, SH_GCM_TAG_LEN,
                               dataPtr, dataPtr) == 0) {
    *plainLenOut = ctLen;
    ok = true;
  }
  mbedtls_gcm_free(&gcm);
  return ok;
}
