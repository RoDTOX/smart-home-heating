#ifndef SH_CRYPTO_H
#define SH_CRYPTO_H

#include <stddef.h>
#include <stdint.h>

// Lightweight application-layer cryptography using built-in ESP-IDF mbedTLS
// (no WiFiClientSecure / TLS record buffers).
//
// - OTA manifest signature: ECDSA-P256-SHA256 (raw r[32] || s[32] hex128)
// - Cloud pairing: ephemeral ECDH P-256 + SHA-256 KDF + AES-256-GCM
// - Cloud heartbeat: SHA-256(token)-derived key + AES-256-GCM + AAD(device, seq)

constexpr size_t SH_PUB_KEY_LEN = 65;
constexpr size_t SH_AES_KEY_LEN = 32;
constexpr size_t SH_GCM_NONCE_LEN = 12;
constexpr size_t SH_GCM_TAG_LEN = 16;
constexpr size_t SH_GCM_OVERHEAD = SH_GCM_NONCE_LEN + SH_GCM_TAG_LEN;

bool shVerifyOtaManifestSig(const uint8_t* msg, size_t msgLen, const char* sigHex128);
bool shEcdhDerivePairKeys(uint8_t devPubOut[SH_PUB_KEY_LEN],
                          uint8_t reqKeyOut[SH_AES_KEY_LEN],
                          uint8_t respKeyOut[SH_AES_KEY_LEN]);
void shDeriveHeartbeatKey(const char* deviceToken, uint8_t hbKeyOut[SH_AES_KEY_LEN]);
bool shAes256GcmEncrypt(const uint8_t key[SH_AES_KEY_LEN],
                        const uint8_t* aad, size_t aadLen,
                        const uint8_t* plain, size_t plainLen,
                        uint8_t* outBuf);
bool shAes256GcmDecrypt(const uint8_t key[SH_AES_KEY_LEN],
                        const uint8_t* aad, size_t aadLen,
                        const uint8_t* inBuf, size_t inLen,
                        uint8_t* plainOut, size_t* plainLenOut);

bool shAes256GcmEncryptInPlace(const uint8_t key[SH_AES_KEY_LEN],
                               const uint8_t* aad, size_t aadLen,
                               uint8_t* wireBuf, size_t plainLen);
bool shAes256GcmDecryptInPlace(const uint8_t key[SH_AES_KEY_LEN],
                               const uint8_t* aad, size_t aadLen,
                               uint8_t* wireBuf, size_t inLen,
                               size_t* plainLenOut);

#endif  // SH_CRYPTO_H
