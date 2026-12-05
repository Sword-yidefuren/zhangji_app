// ============================================================
// 中继器 MX-01P 蓝牙协议层（GD32 命令帧）
// ============================================================
// 依据上位机「TYZJ 中继服务器」的 reg_protocol.py（v3 / v3.1）逐字段对齐，
// 不改动固件。帧外壳与小程序 buildV2Frame 完全一致，仅新写命令字与上行解析。
//
// 帧格式（len 大端）：
//   下行(主机→设备): 55 [port] [cmd] [len_H] [len_L] [data...] [cksum]
//   上行(设备→主机): AA [port] [cmd] [len_H] [len_L] [data...] [cksum]
//   校验和 cksum = (0xFF - sum(header..data)) & 0xFF
//
// 命令字（与 GD32 cmd_registry.h enum CMD_DEFINE 对齐）：
//   0x11 MQTT_REG     注册触发（HOST 空 / STA fmt_ver=0x03 含 6B 资产号）
//   0x12 METER_DETECT 电表探测（查询 空/0x00，触发 0x01）
//   0x13 REG_RESET    重置注册状态（★ v3.1 必须带确认载荷 AA 55）
//   0x14 RELAY_CTRL   中继开关（0x01 开 / 0x00 关）
//   0x15 ASSET_SET    写资产号（HOST，data=6B raw）
//   0x16 ASSET_GET    读资产号 + 时间戳（上行 10B）
//   0x34 BAND_SWITCH  频段设置（异步回 1B ack）
//   0x35 BAND_QUERY   频段查询（同步回 2B band+ack）
//   0xFB BLE_RENAME   重命名（ASCII 1~20 字节）
//
// ★ 关键约束：
//   1. 资产号 6 字节 raw（12 位 hex），可含 0x00，禁止当 C 字符串处理。
//   2. STA 注册 0x11 仅支持 fmt_ver=0x03，且必须至少 1 个电表号（≤16）。
//   3. 0x13 重置必须带确认载荷 [0xAA,0x55]，否则固件判失败。
// ============================================================

import { buildV2Frame } from './meter-protocol.js';

// ========== MX-01P 透传 UUID（含反转形式兼容） ==========
// 不同固件在 GATT 表里暴露的 UUID 可能是标准形式或「16 字节反转」形式，
// 两者是同一个 UUID，比对时必须兼容（上位机 uuid_matches 同时比 ba==bb 与 ba==ba[::-1]）。
export const RELAY_UUIDS = {
  service: '55535343-FE7D-4AE5-8FA9-9FAFD205E455',
  tx: '49535343-8841-43F4-A8D4-ECBE34729BB3', // NOTIFY 设备→主机
  rx: '49535343-1E4D-4BD9-BA61-23C647249616', // WRITE  主机→设备
};

// ========== 命令字常量 ==========
export const CMD = {
  MQTT_REG: 0x11,
  METER_DETECT: 0x12,
  REG_RESET: 0x13,
  RELAY_CTRL: 0x14,
  ASSET_SET: 0x15,
  ASSET_GET: 0x16,
  BAND_SWITCH: 0x34,
  BAND_QUERY: 0x35,
  BLE_RENAME: 0xFB,
};

// ========== 常量 ==========
export const ASSET_RAW_LEN = 6; // 资产号原始字节数
export const ASSET_HEX_LEN = 12; // 资产号 hex 字符数
export const STA_MAX_METERS = 16; // STA 注册电表号上限

// ========== 状态码 → 中文文案 ==========
// 0x11 注册触发
export const REG_STATUS_TEXT = {
  0x00: '已触发注册',
  0xF9: '未设置资产号',
  0xFC: 'MQTT未连接(4G未连服务器)',
  0xFD: '设备忙',
  0xFE: '参数非法',
  0xFF: '角色不支持',
};

// 0x13 重置
export const RESET_STATUS_TEXT = {
  0x01: '重置成功',
  0xFD: '设备忙(上一次重置未完成)',
  0xFE: '重置失败',
};

// 0x15 写资产号
export const ASSET_STATUS_TEXT = {
  0x00: '写入成功',
  0xFC: 'Flash写入/校验失败',
  0xFD: '与当前资产号相同(不重连)',
  0xFE: '参数非法',
  0xFF: '角色不支持(STA)',
};

// 0x12 电表探测状态码（★ v3.1：0x00=进行中 / 0x01=完成）
export const MDETECT_STATUS_TEXT = {
  0x00: '探测进行中',
  0x01: '探测完成',
  0x02: '有电表未探测',
  0x03: '无电表号(未配网)',
  0xF8: '未在线,无法触发探测',
  0xFE: '参数非法',
  0xFF: '角色不支持(HOST)',
};

// 0x34/0x35 频段 ack
export const BAND_ACK_TEXT = {
  0x01: '成功',
  0xFB: '切换超时',
  0xFC: '初始化/切换中',
  0xFE: '频段不存在',
  0xFF: '参数错误',
};

// 探测条目：波特率 / 协议掩码
export const BAUD_BITS = [
  { mask: 0x01, name: '2400' },
  { mask: 0x02, name: '9600' },
  { mask: 0x04, name: '115200' },
  { mask: 0x08, name: '4800' },
];
export const PROTO_BITS = [
  { mask: 0x01, name: 'DL/T645-2007' },
  { mask: 0x02, name: 'DL/T698.45' },
];
export const BEST_BAUD_TEXT = { 0: '2400', 1: '9600', 2: '115200', 3: '4800', 0xFF: '未探测到' };

// ========== 字节工具 ==========
export function hexToBytes(hex) {
  const s = String(hex || '').replace(/\s/g, '');
  if (!s || s.length % 2 !== 0) return [];
  const bytes = [];
  for (let i = 0; i < s.length; i += 2) {
    const b = parseInt(s.substr(i, 2), 16);
    if (isNaN(b)) return [];
    bytes.push(b);
  }
  return bytes;
}

export function bytesToHex(bytes) {
  return Array.from(bytes).map(b => b.toString(16).padStart(2, '0').toUpperCase()).join(' ');
}

// 校验 12 位 hex 字符串 → 6 字节 Uint8Array；非法返回 null
export function parseAssetHex(hex) {
  const bytes = hexToBytes(hex);
  if (bytes.length !== ASSET_RAW_LEN) return null;
  return Uint8Array.from(bytes);
}

// 校验 12 位 hex 电表号 → 6 字节 Uint8Array；非法返回 null
export function parseMeterHex(hex) {
  return parseAssetHex(hex); // 同为 6 字节
}

// ========== 帧构建（返回含 CS 的完整帧字节数组，帧头 0x55） ==========

// 0x11 HOST 触发注册（data=[0x00]）
export function buildRegHost() {
  return buildV2Frame(CMD.MQTT_REG, [0x00], 0);
}

// 0x11 STA 触发注册
// hostAssetHex: 主机资产号 12 位 hex；hostTs: 主机时间戳(上电秒数)；
// meterHexList: 电表号 12 位 hex 数组（必须 ≥1 且 ≤16）
// 下行: 55 00 11 lenH lenL 03 [6B资产号][4B ts LE][1B cnt][N×6B电表号] cksum
export function buildRegSta(hostAssetHex, hostTs, meterHexList) {
  const asset = parseAssetHex(hostAssetHex);
  if (!asset) throw new Error('主机资产号必须 12 位 hex');
  const meters = (meterHexList || []).map(m => parseMeterHex(m));
  if (meters.length < 1) throw new Error('STA 注册必须至少 1 个电表号');
  if (meters.some(m => !m)) throw new Error('电表号必须 12 位 hex');
  const cnt = Math.min(meters.length, STA_MAX_METERS);
  const ts = (hostTs >>> 0) & 0xFFFFFFFF;
  const data = [0x03];
  for (let i = 0; i < ASSET_RAW_LEN; i++) data.push(asset[i]);
  data.push(ts & 0xFF, (ts >>> 8) & 0xFF, (ts >>> 16) & 0xFF, (ts >>> 24) & 0xFF); // 4B LE
  data.push(cnt);
  for (let i = 0; i < cnt; i++) for (let j = 0; j < 6; j++) data.push(meters[i][j]);
  return buildV2Frame(CMD.MQTT_REG, data, 0);
}

// 0x12 电表探测（trigger=false 查询；true 触发，data=[0x01]）
export function buildMeterDetect(trigger = false) {
  return buildV2Frame(CMD.METER_DETECT, trigger ? [0x01] : [], 0);
}

// 0x13 重置注册（★ v3.1 必须带确认载荷 [0xAA,0x55]）
export function buildRegReset() {
  return buildV2Frame(CMD.REG_RESET, [0xAA, 0x55], 0);
}

// 0x14 中继开关（enable=true 开 [0x01]；false 关 [0x00]）
export function buildRelayCtrl(enable) {
  return buildV2Frame(CMD.RELAY_CTRL, [enable ? 0x01 : 0x00], 0);
}

// 0x15 写资产号（HOST，data=6B raw）
export function buildAssetSet(assetHex) {
  const asset = parseAssetHex(assetHex);
  if (!asset) throw new Error('资产号必须 12 位 hex');
  return buildV2Frame(CMD.ASSET_SET, Array.from(asset), 0);
}

// 0x16 读资产号 + 时间戳（空输入）
export function buildAssetGet() {
  return buildV2Frame(CMD.ASSET_GET, [], 0);
}

// 0x34 频段设置（data=[band]）
export function buildBandSwitch(band) {
  return buildV2Frame(CMD.BAND_SWITCH, [band & 0xFF], 0);
}

// 0x35 频段查询（空输入）
export function buildBandQuery() {
  return buildV2Frame(CMD.BAND_QUERY, [], 0);
}

// 0xFB 蓝牙重命名（ASCII 1~20 字节；含非 ASCII 返回 null）
export function buildBleRename(name) {
  if (!name) return null;
  const str = String(name);
  if (str.length < 1 || str.length > 20) return null;
  const bytes = [];
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    if (c > 0x7F) return null; // 非 ASCII
    bytes.push(c);
  }
  return buildV2Frame(CMD.BLE_RENAME, bytes, 0);
}

// ========== 上行解析 ==========

// 0x11 注册触发上行：首字节状态码
export function parseRegAck(data) {
  if (!data || data.length < 1) return null;
  const status = data[0];
  return { status, text: REG_STATUS_TEXT[status] || ('未知状态 0x' + status.toString(16).toUpperCase().padStart(2, '0')) };
}

// 0x13 重置上行：首字节状态码
export function parseResetAck(data) {
  if (!data || data.length < 1) return null;
  const status = data[0];
  return { status, text: RESET_STATUS_TEXT[status] || ('未知状态 0x' + status.toString(16).toUpperCase().padStart(2, '0')) };
}

// 0x15 写资产号上行（19B）：[status][uuid 12B][asset 6B]
export function parseAssetSet(data) {
  if (!data || data.length < 19) return null;
  const status = data[0];
  const uuidRaw = data.slice(1, 13);
  const assetRaw = data.slice(13, 19);
  return {
    status,
    text: ASSET_STATUS_TEXT[status] || ('未知状态 0x' + status.toString(16).toUpperCase().padStart(2, '0')),
    uuidHex: bytesToHex(uuidRaw).replace(/\s/g, ''),
    assetHex: bytesToHex(assetRaw).replace(/\s/g, '').toUpperCase(),
  };
}

// 0x16 读资产号上行（10B）：[asset 6B][ts 4B LE]，asset 全 0 = 未设置
export function parseAssetGet(data) {
  if (!data || data.length < 10) return null;
  const assetRaw = data.slice(0, 6);
  const ts = (data[6] | (data[7] << 8) | (data[8] << 16) | (data[9] << 24)) >>> 0;
  const isSet = assetRaw.some(b => b !== 0);
  return {
    assetHex: bytesToHex(assetRaw).replace(/\s/g, '').toUpperCase(),
    hostTs: ts,
    isSet,
  };
}

// 0x12 电表探测上行：[status][total][done][entry×9B]
// entry = meter_id[6] + baud_mask + proto_mask + best_baud；错误/HOST 仅 1B
export function parseMeterDetect(data) {
  if (!data || data.length < 1) return null;
  const status = data[0];
  const total = data.length > 1 ? data[1] : 0;
  const done = data.length > 2 ? data[2] : 0;
  const meters = [];
  let pos = 3;
  const maxEntries = Math.min(done, Math.max(0, Math.floor((data.length - 3) / 9)));
  for (let k = 0; k < maxEntries; k++) {
    if (pos + 9 > data.length) break;
    meters.push({
      meterId: bytesToHex(data.slice(pos, pos + 6)).replace(/\s/g, '').toUpperCase(),
      baudMask: data[pos + 6],
      protoMask: data[pos + 7],
      bestBaud: data[pos + 8],
      baudText: baudMaskText(data[pos + 6]),
      protoText: protoMaskText(data[pos + 7]),
      bestBaudText: BEST_BAUD_TEXT[data[pos + 8]] || '未知',
    });
    pos += 9;
  }
  return {
    status,
    text: MDETECT_STATUS_TEXT[status] || ('未知状态 0x' + status.toString(16).toUpperCase().padStart(2, '0')),
    total,
    done,
    meters,
  };
}

// 0x34 频段设置上行 ack（1B）
export function parseBandSwitchAck(data) {
  if (!data || data.length < 1) return null;
  const ack = data[0];
  return { ack, ok: ack === 0x01, text: BAND_ACK_TEXT[ack] || ('0x' + ack.toString(16).toUpperCase().padStart(2, '0')) };
}

// 0x35 频段查询上行（2B）：[band][ack]，ack=0x01 时 band 有效
export function parseBandQuery(data) {
  if (!data || data.length < 2) return null;
  const band = data[0];
  const ack = data[1];
  return {
    band,
    bandText: band === 0xFF ? '未知/无效' : ('频段' + band),
    ack,
    ok: ack === 0x01,
    text: BAND_ACK_TEXT[ack] || ('0x' + ack.toString(16).toUpperCase().padStart(2, '0')),
  };
}

// 波特率掩码 → 文案（2400|9600|... 或 '无'）
export function baudMaskText(mask) {
  return BAUD_BITS.filter(b => mask & b.mask).map(b => b.name).join('|') || '无';
}

// 协议掩码 → 文案
export function protoMaskText(mask) {
  return PROTO_BITS.filter(b => mask & b.mask).map(b => b.name).join('|') || '无';
}

// ========== UUID 匹配工具（含反转兼容） ==========

// 去连字符 + 大写 + 去空格，统一比对形态
export function normalizeUuid(uuid) {
  return String(uuid || '').replace(/[\s-]/g, '').toUpperCase();
}

// 反转 16 进制字节串（如 16B UUID 的反转形式）
function reverseHex(hex) {
  const out = [];
  for (let i = hex.length - 2; i >= 0; i -= 2) out.push(hex.substr(i, 2));
  return out.join('');
}

// 两个 UUID 是否相等（兼容标准 / 反转两种表示）
export function uuidMatches(a, b) {
  const na = normalizeUuid(a);
  const nb = normalizeUuid(b);
  if (!na || !nb) return false;
  return na === nb || na === reverseHex(nb) || reverseHex(na) === nb;
}

export function isRelayService(uuid) {
  return uuidMatches(uuid, RELAY_UUIDS.service);
}
export function isRelayRx(uuid) {
  return uuidMatches(uuid, RELAY_UUIDS.rx);
}
export function isRelayTx(uuid) {
  return uuidMatches(uuid, RELAY_UUIDS.tx);
}
