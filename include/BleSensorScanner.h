#ifndef BLE_SENSOR_SCANNER_H
#define BLE_SENSOR_SCANNER_H

#include <Arduino.h>
#include <NimBLEDevice.h>
#include "Config.h"

// FR-11.5, FR-11.6: 12 static slots for assigned zone sensors + 32 dynamic slots allocated only during search (PB-134)
#define BLE_STATIC_SLOTS 12
#define BLE_SEARCH_MAX_UNASSIGNED 32
#define MAX_BLE_SENSORS (BLE_STATIC_SLOTS + BLE_SEARCH_MAX_UNASSIGNED)
#define BLE_MAX_BINDKEYS 12
#define BLE_SEARCH_MAX_MS (10UL * 60UL * 1000UL)       // a search ends after 10 min (FR-11.5)
#define BLE_DISCOVERED_GRACE_MS (30UL * 60UL * 1000UL) // keep discovered sensors 30 min after auto-expiry

// true when a zone uses this sensor (by MAC or by alias)
typedef bool (*SensorAssignedFn)(const char* mac, const char* name);

enum SensorSource {
    SRC_NONE = 0,
    SRC_BLE_DIRECT
};

enum SensorProtocol : uint8_t {
    PROTO_UNKNOWN = 0,
    PROTO_PVVX = 1,
    PROTO_BTHOME_V2 = 2,
    PROTO_MIBEACON = 3
};

struct BleSensorData {
    float temperature;
    float humidity;
    float pending;            // jump held until the next reading confirms it
    uint32_t lastSeenMs;      // last accepted temperature reading (drives FR-16.2 / DTC-101)
    uint32_t lastAdvMs;       // last RF advertisement seen (even if undecrypted or hum-only)
    uint32_t lastMiCnt;       // frame_cnt | (ext_cnt << 8) for MiBeacon RF duplicate dedup
    uint32_t packetCount;
    uint32_t discardWindowMs; // start of the 1 h window of discarded readings
    uint32_t lastDiscardMs;
    char name[32];
    char mac[18];
    uint16_t productId;       // MiBeacon PID (e.g. 0x5BEA MJWSD06MMC, 0x055B LYWSD03MMC)
    uint8_t battery;
    int8_t rssi;
    int8_t minRssi;
    int8_t maxRssi;
    uint8_t discardCount;
    SensorSource source;
    SensorProtocol protocol;
    bool valid;
    bool pendValid;
    bool suspect;             // DTC-104 raised for this sensor
    bool outOfBounds;         // last reading outside validMin..validMax (DTC-103)
    bool hasMiCnt;
    bool encrypted;
    bool hasBindKey;
    bool decryptFail;
};

class BleSensorScanner : public NimBLEScanCallbacks {
public:
    BleSensorScanner();

    void begin();
    void update();

    void onResult(const NimBLEAdvertisedDevice* advertisedDevice) override;

    size_t getSensorCount() const { return _sensorCount; }
    const BleSensorData* getSensor(size_t index) const;
    const BleSensorData* getSensorSlot(size_t index) const;
    const BleSensorData* findSensorByName(const char* name) const;
    const BleSensorData* findSensorByMac(const char* mac) const;
    float getTemperatureByName(const char* name, float fallback = -999.0f) const;

    // MiBeacon v4/v5 bindkey store (persisted in NVS blob "blekeys")
    void loadBindKeys();
    bool setBindKey(const char* mac, const char* hexKey32);
    bool removeBindKey(const char* mac);
    bool hasBindKey(const char* mac) const;
    size_t getBindKeyCount() const;
    bool getBindKeyMac(size_t index, char* outMac, size_t outLen) const;

    // Reading hook of the development build and the system tests (POST /api/dev/sensor)
    void ingestExternalReading(const char* mac, const char* name, float temp, float hum, uint8_t bat, int8_t rssi);

    // Sensor search (FR-11.5): outside a search only the sensors assigned to zones are kept (FR-11.6)
    void setAssignedFn(SensorAssignedFn fn) { _assigned = fn; }
    void startSearch();
    void stopSearch(bool pruneNow = true);
    bool isSearching() const { return _searching; }
    uint32_t searchRemainingSec() const;
    void prune();  // outside a search (and after grace window): drops sensors no zone uses (FR-11.6)
    bool isAssignedSensor(const BleSensorData* s) const { return isAssigned(s->mac, s->name); }

    bool isScanning() const { return _isScanning; }
    bool isPaused() const { return _paused; }
    void setSoftApCoex(bool active, bool allowScan);
    void restartScan();

    const char* getSourceStr(SensorSource src) const;
    static const char* getProtocolStr(SensorProtocol proto);
    static const char* getModelStr(SensorProtocol proto, uint16_t productId);

private:
    struct BleBindKeyEntry {
        uint8_t mac[6];
        uint8_t key[16];
        uint8_t used;
        uint8_t pad;
    };
    struct BleBindKeyStore {
        uint8_t magic;    // 0x5B
        uint8_t version;  // 1
        uint8_t count;
        uint8_t reserved;
        BleBindKeyEntry entries[BLE_MAX_BINDKEYS];
    };

    NimBLEScan* _pBLEScan;
    BleSensorData _sensors[BLE_STATIC_SLOTS];
    BleSensorData* _searchSensors = nullptr;  // allocated only during 10-min search (saves ~3 KB DRAM)
    size_t _sensorCount;
    BleBindKeyStore _keyStore;
    BleSensorData* slotPtr(size_t i);
    const BleSensorData* slotPtr(size_t i) const;
    size_t slotCapacity() const { return _searchSensors ? MAX_BLE_SENSORS : BLE_STATIC_SLOTS; }
    bool _isScanning;
    bool _paused = false;
    bool _softApCoex = false;
    bool _softApAllowScan = true;
    uint32_t _lastScanCheckMs;
    SensorAssignedFn _assigned = nullptr;
    bool _searching = false;
    bool _inGrace = false;
    uint32_t _searchStartMs = 0;
    uint32_t _graceStartMs = 0;
    uint32_t _lastPruneMs = 0;
    uint32_t _lastSuspectCheckMs = 0;
    bool noteDiscard(BleSensorData* s);
    // DTC work is handed from the BLE task to update() in loop() (the DTC and log rings are not thread-safe)
    volatile bool _raise103 = false, _raise104 = false;
    bool _dtc103Active = false, _dtc104Active = false;
    char _evtName[32] = "";
    float _evtTemp = 0;
    bool isAssigned(const char* mac, const char* name) const { return _assigned && _assigned(mac, name); }

    static bool parseMacBytes(const char* macStr, uint8_t outBe[6]);
    static void formatMacStr(const uint8_t macBe[6], char outStr[18]);
    bool lookupBindKeyBytes(const uint8_t macBe[6], uint8_t outKey[16]) const;
    bool saveBindKeys();
    void syncSlotKeyState(const char* mac, bool hasKey);
    void updateOrAddSensor(const char* mac, const char* advName, bool hasTemp, float temp,
                           bool hasHum, float hum, bool hasBat, uint8_t bat, int8_t rssi,
                           SensorSource src, SensorProtocol proto, uint16_t productId,
                           bool encrypted, bool hasKey, bool decryptFail,
                           bool setMiCnt = false, uint32_t miCnt = 0);
    const char* resolveNameForMac(const char* mac, const char* advName, uint16_t productId, char* outBuf, size_t bufLen);
    bool parsePayload(const uint8_t* payload, size_t length, float& outTemp, float& outHum, uint8_t& outBat,
                      SensorProtocol& outProto, const uint8_t*& outMiData, size_t& outMiLen);
    bool handleMiBeacon(const char* mac, const char* advName, const uint8_t* data, size_t len, int8_t rssi);
    static bool decodeMiBeaconObjects(const uint8_t* buf, size_t len,
                                      bool& hasTemp, float& outTemp,
                                      bool& hasHum, float& outHum,
                                      bool& hasBat, uint8_t& outBat);
};

extern BleSensorScanner bleScanner;

#endif // BLE_SENSOR_SCANNER_H
