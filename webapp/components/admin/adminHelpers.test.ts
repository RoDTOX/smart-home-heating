import assert from 'node:assert/strict';
import test from 'node:test';
import { formatSensorShortTag, isMi3Mini } from './AdminBleTab';
import type { BleSensorInfo } from '../../engine/types';

function makeSensor(overrides: Partial<BleSensorInfo>): BleSensorInfo {
  return {
    mac: 'A4:C1:38:00:00:01',
    name: 'TestSensor',
    temp: 22.1,
    hum: 45,
    bat: 80,
    rssi: -68,
    ageSec: 12,
    zoneId: 0,
    ...overrides,
  };
}

test('isMi3Mini detects only mibeacon MJWSD06MMC / 0x5bea / 0x55b5 variants', () => {
  assert.equal(isMi3Mini(makeSensor({ protocol: 'mibeacon', productId: 0x5bea })), true);
  assert.equal(isMi3Mini(makeSensor({ protocol: 'mibeacon', productId: 0x55b5 })), true);
  assert.equal(isMi3Mini(makeSensor({ protocol: 'mibeacon', model: 'MJWSD06MMC' })), true);

  assert.equal(isMi3Mini(makeSensor({ protocol: 'mibeacon', productId: 0x055b, model: 'LYWSD03MMC' })), false);
  assert.equal(isMi3Mini(makeSensor({ protocol: 'pvvx', productId: 0x5bea })), false);
  assert.equal(isMi3Mini(makeSensor({ protocol: 'bthome2', model: 'MJWSD06MMC' })), false);
  assert.equal(isMi3Mini(makeSensor({ protocol: 'mibeacon', productId: 0x0b4b })), false);
});

test('formatSensorShortTag maps protocols correctly for both normal and technical modes', () => {
  const pvvx = makeSensor({ protocol: 'pvvx' });
  const bthome = makeSensor({ protocol: 'bthome2' });
  const mi3 = makeSensor({ protocol: 'mibeacon', productId: 0x5bea });
  const mi2 = makeSensor({ protocol: 'mibeacon', productId: 0x055b });
  const miOther = makeSensor({ protocol: 'mibeacon', productId: 0x1234 });
  const unknown = makeSensor({ protocol: undefined });

  assert.equal(formatSensorShortTag(pvvx, true), 'PVVX');
  assert.equal(formatSensorShortTag(pvvx, false), 'Deschis');

  assert.equal(formatSensorShortTag(bthome, true), 'BTHome');
  assert.equal(formatSensorShortTag(bthome, false), 'Shelly BLU');

  assert.equal(formatSensorShortTag(mi3, true), '3 Mini');
  assert.equal(formatSensorShortTag(mi3, false), '3 Mini');

  assert.equal(formatSensorShortTag(mi2, true), 'Mi2 Stock');
  assert.equal(formatSensorShortTag(mi2, false), 'Mi2');

  assert.equal(formatSensorShortTag(miOther, true), 'MiBeacon');
  assert.equal(formatSensorShortTag(miOther, false), 'Xiaomi');

  assert.equal(formatSensorShortTag(unknown, true), 'BLE');
  assert.equal(formatSensorShortTag(unknown, false), 'Wireless');
});
