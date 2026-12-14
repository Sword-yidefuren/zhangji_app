import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// 项目由 uni-app 打包（根 package.json 无 type:module）；测试把纯 ESM 源码按数据 URL 加载。
async function loadModule(path) {
  const source = await readFile(new URL(path, import.meta.url), 'utf8');
  return import('data:text/javascript;charset=utf-8,' + encodeURIComponent(source));
}

const { extract645Frames } = await loadModule('../common/app-645-bundle.js');
const { lookupMeta645, bytesToHexNoSpace } = await loadModule('../common/meter-protocol.js');

// 2026-12-08 15:27:31 真机日志：0x52/FF 数据域含两帧 645（电压+电流）。
const raw = 'AA 00 52 00 36 00 15 81 91 40 64 FF 68 64 40 91 81 15 00 68 91 0A 33 32 34 35 CA 55 32 32 32 32 EB 16 68 64 40 91 81 15 00 68 91 0D 33 32 35 35 33 33 33 32 32 32 32 32 32 CD 16 67';
const packet = raw.split(' ').map(hex => Number.parseInt(hex, 16));
const envelope = packet.slice(5, -1);
assert.equal(envelope[6], 0xFF);
const frames = extract645Frames(envelope.slice(7));
assert.deepEqual(frames.map(frame => frame.length), [22, 25]);
assert.deepEqual(frames.map(frame => lookupMeta645(frame)?.key), ['voltage', 'current']);
assert.ok(frames.every(frame => bytesToHexNoSpace(frame.slice(1, 7).reverse()) === '001581914064'));
const corrupt = envelope.slice(7);
corrupt[20] ^= 1; // 第一帧 CS 故意错一位，仍应找到第二帧
assert.deepEqual(extract645Frames(corrupt).map(frame => lookupMeta645(frame)?.key), ['current']);

// 模拟手机 BLE 写回调，确认 29B 请求按 20+9 分包且留出间隔。
const managerSource = (await readFile(new URL('../api/bluetooth-manager.js', import.meta.url), 'utf8'))
  .replace(/^import .*?;\s*$/gm, '').replace(/export \{ BluetoothManager \};/, '');
const writes = [];
const uni = { writeBLECharacteristicValue({ value, success }) { writes.push({ length: value.byteLength, at: Date.now() }); success(); } };
const Manager = new Function('uni', 'rtlog', managerSource + '\nreturn BluetoothManager;')(uni, () => {});
const manager = Object.create(Manager.prototype);
await new Promise((resolve, reject) => manager.writeBLECharacteristicValueWithSplit(
  'device', 'service', 'characteristic', new Uint8Array(29).buffer, resolve, reject
));
assert.deepEqual(writes.map(write => write.length), [20, 9]);
assert.ok(writes[1].at - writes[0].at >= 90, `分包间隔过短：${writes[1].at - writes[0].at}ms`);
// 直接运行独立 App 页面的方法，验证 FF 回包落入 645 分支，且只取当前所读数据项。
const vue = await readFile(new URL('../pages/handheld/meter-reading.vue', import.meta.url), 'utf8');
const script = vue.match(/<script>([\s\S]*?)<\/script>/)?.[1]
  .replace(/^import[\s\S]*?from ['"][^'"]+['"];?\s*$/gm, '')
  .replace('export default {', 'return {');
assert.ok(script, '未读取到抄表页脚本');
const page = new Function('authCheck', 'extract645Frames', 'bytesToHexNoSpace', 'stripWakeupFE', 'lookupMeta645', script)(
  {}, extract645Frames, bytesToHexNoSpace, (await loadModule('../common/meter-protocol.js')).stripWakeupFE, lookupMeta645
);
const consumed = [];
const context = {
  meterNumbers: [{ addr: '001581914064', protocol: '645' }],
  _currentMeterReq: { key: 'current' },
  addMeterLog() {},
  _handle645Response: page.methods._handle645Response,
  _parseMeterValue645(frame, dataLen, address, meta) { consumed.push({ frame, dataLen, address, meta }); }
};
page.methods.parseMeterResponseSmart.call(context, raw, envelope);
assert.equal(consumed.length, 1);
assert.equal(consumed[0].meta.key, 'current');
assert.equal(consumed[0].address, '001581914064');
assert.equal(consumed[0].dataLen, 13);
context._currentMeterReq = { key: 'voltage' };
page.methods.parseMeterResponseSmart.call(context, '', [...envelope.slice(0, 6), 0x02, ...frames[0]]);
assert.equal(consumed[1].meta.key, 'voltage', '普通 02 类型的 645 回包仍能按原分支解析');

console.log('真机 FF 回包双帧、普通 645 页面分支、损坏帧过滤及 BLE 写入间隔验证通过');

// 12-14 现场：系统 2A05 先出现，另一个可写服务也可能先于掌机返回。
const service = '55E405D2-AF9F-A98F-E54A-7DFE43535355';
const rx = 'B39B7234-BEEC-D4A8-F443-418843535349';
const tx = '16962447-C623-61BA-D94B-4D1E43535349';
const gatt = {
  '1801': [{ uuid: '2A05', properties: { indicate: true } }],
  '1800': [],
  other: [{ uuid: 'otherTx', properties: { write: true } }, { uuid: 'otherRx', properties: { notify: true } }],
  [service]: [{ uuid: rx, properties: { notify: true } }, { uuid: tx, properties: { write: true } }]
};
const subscriptions = [], sent = [];
Object.assign(manager, { connectedDevice: 'device', addPacketLog() {} });
manager.clearAllDeviceCache();
Object.assign(uni, {
  getBLEDeviceServices({ success }) { success({ services: Object.keys(gatt).map(uuid => ({ uuid })) }); },
  getBLEDeviceCharacteristics({ serviceId, success }) { success({ characteristics: gatt[serviceId] }); },
  notifyBLECharacteristicValueChange({ serviceId, characteristicId, success }) {
    subscriptions.push([serviceId, characteristicId, Date.now()]); success();
  },
  writeBLECharacteristicValue({ serviceId, characteristicId, value, success }) {
    assert.equal(serviceId, service); assert.equal(characteristicId, tx);
    sent.push([value.byteLength, Date.now()]); success();
  }
});
manager.enableNotifications('device', service, gatt[service]);
const short = '55 00 20 00 01 00 89';
await manager.sendCommandToDevice('device', short);
await manager.sendCommandToDevice('device', '55 00 52 00 17 00 15 81 91 40 64 02 68 64 40 91 81 15 00 68 11 04 33 32 34 35 7E 16 62');
assert.deepEqual(subscriptions.map(s => s.slice(0, 2)), [[service, rx]]);
assert.deepEqual(sent.map(s => s[0]), [7, 20, 9]);
assert.ok(sent[0][1] - subscriptions[0][2] >= 480);
manager.clearAllDeviceCache();
const pending = manager.sendCommandToDevice('device', short);
manager.clearAllDeviceCache();
await assert.rejects(pending, /连接已变更/);
assert.equal(subscriptions.length, 2);
assert.equal(sent.length, 3);
console.log('同服务收发、订阅复用、首写等待及断线取消验证通过');
