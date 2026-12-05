/**
 * 路由冻结曲线协议模块（小程序端）
 * 由 PC 端 FreezeTool 的 backend/freeze_protocol.py 移植而来。
 *
 * 协议规范: 数据冻结功能码.docx + 冻结数据读取流程(部分).txt
 *
 * 功能码:
 *   0x5F 配置任务 (停止/启动/恢复/追加)
 *   0x5D 查询任务 (模式0=运行数据, 模式1=存储信息)
 *   0x5C 读取条目
 *   0x5E 删除数据
 *
 * ⚠️ 字节序约定 (实测帧背书, 与 PC 端完全一致):
 *   - 帧外壳: 55/AA 00 FC [data_len 大端 2B] [data N] [校验和 1B]
 *     完整帧总长 = 6 + data_len。发送复用 buildV2Frame, 接收由蓝牙管理器自动按大端长度拼帧。
 *   - 数据域内多字节字段: 全部【小端】(period/hours/段数/条目数/tei/entry_index/时间戳等)
 *   - 校验和: (0xFF - 所有字节累加和) & 0xFF, 等价 sum & 0xFF ^ 0xFF
 *
 * ⚠️ 导出风格: 统一 ESM 具名导出 (与 meter-protocol.js / parse-node-info.js 一致),
 *    禁止混用 module.exports / export default (会触发 mp-weixin 编译白屏)。
 */
import { buildV2Frame } from '@/common/meter-protocol.js';

// ========== 常量 ==========
export const FREEZE_ENTRY_SIZE = 36;   // 每条目 36 字节
export const FREEZE_FC_READ = 0x5C;    // 读取条目
export const FREEZE_FC_QUERY = 0x5D;   // 查询任务
export const FREEZE_FC_DELETE = 0x5E;  // 删除数据
export const FREEZE_FC_CONFIG = 0x5F;  // 配置任务

// 状态码字典 (与 PC 端 STATUS_NAMES 一致)
export const FREEZE_STATUS_NAMES = {
  0x01: '成功',
  0xF0: '偏移超出段条目总数',
  0xF1: '任务未停止',
  0xF2: '无效段索引',
  0xF3: '读取失败',
  0xF4: '参数错误',
  0xF5: '无有效任务(恢复失败)',
  0xF6: '任务正在运行(启动失败)',
  0xF7: '任务正在运行(重复操作)',
};

// ========== 字节序工具 ==========
function le16(bytes, off) {
  return (bytes[off] | (bytes[off + 1] << 8));
}
function le32(bytes, off) {
  return (bytes[off] | (bytes[off + 1] << 8) | (bytes[off + 2] << 16) | (bytes[off + 3] << 24)) >>> 0;
}

// hex 字符串(可带空格) → 字节数组; 非法返回 null
export function freezeHexToBytes(hexStr) {
  const s = String(hexStr || '').replace(/\s/g, '');
  if (!s || s.length % 2 !== 0) return null;
  const out = [];
  for (let i = 0; i < s.length; i += 2) {
    const b = parseInt(s.substr(i, 2), 16);
    if (isNaN(b)) return null;
    out.push(b);
  }
  return out;
}

// 字节数组 → 大写 hex 字符串(带空格, 供 sendCommandToDevice 直接使用)
export function freezeBytesToHexStr(bytes) {
  return Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join(' ').toUpperCase();
}

// 字节数组 → 无空格大写 hex
export function freezeBytesToHexNoSpace(bytes) {
  return Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase();
}

// 从完整响应帧中定位并截取数据域 (跳过 5 字节帧头 AA 00 FC len_hi len_lo)
// 返回数据域字节数组; 未找到帧头返回 null
export function freezeSliceData(bytes, fc) {
  if (!bytes || bytes.length < 6) return null;
  for (let i = 0; i + 5 <= bytes.length; i++) {
    if (bytes[i] === 0xAA && bytes[i + 1] === 0x00 && bytes[i + 2] === fc) {
      const dataLen = (bytes[i + 3] << 8) | bytes[i + 4];
      const end = i + 5 + dataLen;
      if (end > bytes.length) return bytes.slice(i + 5); // 数据域不完整, 返回已有部分
      return bytes.slice(i + 5, end);
    }
  }
  return null;
}

// ========== 命令构造 (均返回完整帧字节数组, 含校验和) ==========

/** 0x5F 停止任务: 55 00 5F 00 01 02 [cs] */
export function buildFreezeStop() {
  return buildV2Frame(FREEZE_FC_CONFIG, [0x02]);
}

/** 0x5F 启动新任务 (模式 0x00, 自动清除旧数据)
 *  nidBytes: 3 字节 NID; periodMin: 冻结周期(分钟); hours: 冻结总时长(小时) */
export function buildFreezeStartNew(nidBytes, periodMin, hours) {
  const nid = nidBytes && nidBytes.length >= 3 ? nidBytes.slice(0, 3) : [0, 0, 0];
  const data = [
    0x00,
    nid[0], nid[1], nid[2],
    (periodMin >> 8) & 0xFF, periodMin & 0xFF,      // 下行大端
    (hours >> 8) & 0xFF, hours & 0xFF,
  ];
  return buildV2Frame(FREEZE_FC_CONFIG, data);
}

/** 0x5F 恢复任务 (模式 0x01, 自动读取旧任务参数): 55 00 5F 00 01 01 [cs] */
export function buildFreezeResume() {
  return buildV2Frame(FREEZE_FC_CONFIG, [0x01]);
}

/** 0x5F 追加任务 (模式 0x03, 不清除旧数据) */
export function buildFreezeStartAppend(nidBytes, periodMin, hours) {
  const nid = nidBytes && nidBytes.length >= 3 ? nidBytes.slice(0, 3) : [0, 0, 0];
  const data = [
    0x03,
    nid[0], nid[1], nid[2],
    (periodMin >> 8) & 0xFF, periodMin & 0xFF,
    (hours >> 8) & 0xFF, hours & 0xFF,
  ];
  return buildV2Frame(FREEZE_FC_CONFIG, data);
}

/** 0x5D 查询运行数据 (模式 0): 55 00 5D 00 01 00 [cs] */
export function buildFreezeQueryRunning() {
  return buildV2Frame(FREEZE_FC_QUERY, [0x00]);
}

/** 0x5D 查询存储信息 (模式 1): 55 00 5D 00 01 01 [cs] */
export function buildFreezeQueryStorage() {
  return buildV2Frame(FREEZE_FC_QUERY, [0x01]);
}

/** 0x5E 删除所有冻结数据: 55 00 5E 00 01 00 [cs] */
export function buildFreezeDelete() {
  return buildV2Frame(FREEZE_FC_DELETE, [0x00]);
}

/** 0x5C 读取条目: 55 00 5C 00 05 [seg_BE] [offset_BE] [count] [cs]
 *  下行多字节字段为大端 */
export function buildFreezeRead(segmentIdx, startOffset, count) {
  const data = [
    (segmentIdx >> 8) & 0xFF, segmentIdx & 0xFF,
    (startOffset >> 8) & 0xFF, startOffset & 0xFF,
    count & 0xFF,
  ];
  return buildV2Frame(FREEZE_FC_READ, data);
}

// ========== 时间戳解析 ==========

/** 解析 4 字节压缩时间戳 → "YYYY-MM-DD HH:MM"
 *  位布局: 年8(偏移24,+2000) 月4(20) 日5(15) 时5(10) 分6(4) 保留4(0) */
export function parseFreezeTimestamp(bytes) {
  const val = le32(bytes, 0);
  const minute = (val >> 4) & 0x3F;
  const hour = (val >> 10) & 0x1F;
  const day = (val >> 15) & 0x1F;
  const month = (val >> 20) & 0x0F;
  const year = ((val >> 24) & 0xFF) + 2000;
  const pad = n => (n < 10 ? '0' + n : '' + n);
  return `${year}-${pad(month)}-${pad(day)} ${pad(hour)}:${pad(minute)}`;
}

// ========== 条目解析 ==========

/** 解析单个 36 字节冻结条目
 *  返回 { entry, next }, entry 为 null 表示字节不足 */
export function parseFreezeEntry(data, offset) {
  if (offset + FREEZE_ENTRY_SIZE > data.length) return { entry: null, next: offset };

  const mac = freezeBytesToHexNoSpace(data.slice(offset, offset + 6)); // 6B MAC 展开为 12 位 hex
  const nodeTei = le16(data, offset + 6);
  const proxyTei = le16(data, offset + 8);
  const nid = freezeBytesToHexNoSpace(data.slice(offset + 10, offset + 13));
  const level = data[offset + 13];
  const entryIndex = le16(data, offset + 14);
  const freezeTs = parseFreezeTimestamp(data.slice(offset + 16, offset + 20));
  const rssi = data[offset + 20];
  const snr = data[offset + 21];

  const candidateTeis = [];
  for (let i = 0; i < 5; i++) candidateTeis.push(le16(data, offset + 22 + i * 2));

  const hbProxy = data[offset + 32];
  const heartbeat = (hbProxy & 0x80) ? 1 : 0;
  const proxyChanges = hbProxy & 0x7F;

  const uplinkRate = data[offset + 33] === 0xFF ? null : data[offset + 33];
  const downlinkRate = data[offset + 34] === 0xFF ? null : data[offset + 34];
  const pathRate = data[offset + 35] === 0xFF ? null : data[offset + 35];

  return {
    entry: {
      mac, nodeTei, proxyTei, nid, level, entryIndex,
      freezeTimestamp: freezeTs,
      rssi, snr,
      candidateTeis, heartbeat, proxyChanges,
      uplinkRate, downlinkRate, pathRate,
    },
    next: offset + FREEZE_ENTRY_SIZE,
  };
}

// ========== 响应解析 (入参为完整响应帧字节数组 AA 00 FC ...) ==========

/** 解析 0x5D 查询运行数据响应 (模式 0) */
export function parse5dRunning(bytes) {
  const data = freezeSliceData(bytes, FREEZE_FC_QUERY);
  if (!data || data.length < 17) return null;
  return {
    type: 'running',
    status: data[0],
    statusName: FREEZE_STATUS_NAMES[data[0]] || `未知(${data[0].toString(16).toUpperCase()})`,
    nid: freezeBytesToHexNoSpace(data.slice(1, 4)),
    periodMin: le16(data, 4),
    totalHours: le16(data, 6),
    totalSegments: le16(data, 8),
    currentSegment: le16(data, 10),
    maxEntries: le16(data, 12),
    activeEntries: le16(data, 14),
    nextFreezeSeconds: (data.length >= 20) ? le32(data, 16) : 0,
  };
}

/** 解析 0x5D 查询存储信息响应 (模式 1) */
export function parse5dStorage(bytes) {
  const data = freezeSliceData(bytes, FREEZE_FC_QUERY);
  if (!data || data.length < 5) return null;
  const status = data[0];
  if (status !== 0x01) {
    return { type: 'storage', status, statusName: FREEZE_STATUS_NAMES[status] || `未知(${status.toString(16).toUpperCase()})` };
  }
  const totalSegs = le16(data, 1);
  const activeSegs = le16(data, 3);
  const segCounts = [];
  for (let i = 0; i < totalSegs; i++) {
    if (5 + i * 2 + 2 <= data.length) segCounts.push(le16(data, 5 + i * 2));
    else segCounts.push(0);
  }
  return { type: 'storage', status, totalSegments: totalSegs, activeSegments: activeSegs, segmentEntryCounts: segCounts };
}

/** 解析 0x5C 读取条目响应
 *  返回 { status, totalInSeg, declared, entries }
 *  status=0x00 → 空段; 0x01 → 正常; 其他 → 读取失败 */
export function parse5cResponse(bytes) {
  const data = freezeSliceData(bytes, FREEZE_FC_READ);
  if (!data || data.length < 4) return { status: 0xF3, totalInSeg: 0, declared: 0, entries: [] };

  const status = data[0];
  if (status === 0x00) return { status, totalInSeg: 0, declared: 0, entries: [] };
  if (status !== 0x01) return { status, totalInSeg: 0, declared: 0, entries: [] };

  const totalInSeg = le16(data, 1);
  const declared = data[3];

  const entries = [];
  let offset = 4;
  for (let i = 0; i < declared; i++) {
    if (offset + FREEZE_ENTRY_SIZE > data.length) break; // 部分响应, 停止
    const r = parseFreezeEntry(data, offset);
    if (!r.entry) break;
    entries.push(r.entry);
    offset = r.next;
  }
  return { status, totalInSeg, declared, entries };
}

/** 解析 0x5F 配置响应 → { status, ok, msg } */
export function parse5fResponse(bytes) {
  const data = freezeSliceData(bytes, FREEZE_FC_CONFIG);
  if (!data || data.length < 1) return { status: 0, ok: false, msg: '响应数据不足' };
  const status = data[0];
  return { status, ok: status === 0x01, msg: FREEZE_STATUS_NAMES[status] || `未知状态(${status.toString(16).toUpperCase()})` };
}

/** 解析 0x5E 删除响应 → { status, ok, msg } */
export function parse5eResponse(bytes) {
  const data = freezeSliceData(bytes, FREEZE_FC_DELETE);
  if (!data || data.length < 1) return { status: 0, ok: false, msg: '响应数据不足' };
  const status = data[0];
  return { status, ok: status === 0x01, msg: FREEZE_STATUS_NAMES[status] || `未知状态(${status.toString(16).toUpperCase()})` };
}
