/**
 * 搜表 / 读 CCO 电表档案协议模块（功能码 0x6D）
 * 供 pages/handheld/meter-search.vue 复用
 *
 * 协议来源：《小程序开发说明_CCO检测与电表搜索.md》（版本 CJ-G-20261127 起）。
 * 通用帧沿用 V2.0 自定义帧：`[帧头55][通道CH][功能码FC][长度2B 高+低][数据N][CS]`，
 * CS = SUM(0x55..数据末尾) & 0xFF ^ 0xFF，组帧统一走 meter-protocol.js 的 buildV2Frame。
 *
 * ⚠️ 导出风格：统一 ESM 具名导出（与 common/parse-node-info.js 一致），
 *    禁止混用 module.exports / export default（会触发 mp-weixin 编译白屏）。
 *
 * ⚠️ 2026-11-27 协议更新（0x6D 05 带回三个数量）：
 *   0x6D 05 上行数据批(0x01)头部新增三个 2 字节大端字段：
 *   [01][status][原有档案数H][L][注册进来数H][L][新增数H][L][起始序号H][L][本批条数n] + n×7B
 *   - 原有档案数（基线数）= meter_search_archive_baseline_count()
 *   - 注册进来数 = s_arch.total（F6 报的总节点数）
 *   - 新增数 = meter_search_archive_new_count()
 */

import { buildV2Frame } from '@/common/meter-protocol.js';

// ========== 0x6D 下行子命令 ==========
export const SEARCH_SUBCMD = {
  READ_BASELINE:   0x01, // 读原档案存基线（读档，追加进基线）
  CLEAR_AND_REG:   0x02, // 清空 CCO 档案 + 启动主动注册
  PERIODIC_SCAN:   0x03, // 启动周期搜表（每10s发F6，120分钟自动停）
  STOP:            0x04, // 停止搜表/注册（状态机回空闲）
  QUERY_NEW:       0x05, // 查询新表（缺省从0；或带起始序号2B小端）
  INIT_CLEAR:      0x06, // 初始化清空所有档案（基线+新表+CCO档案）
  MANUAL_F7:       0x07, // 手动触发一次 F7 读第1个从节点模块ID
  QUERY_BASELINE:  0x08, // 查询基线（旧档案）清单
  CLEAR_BASELINE:  0x09, // 手动清空基线
  TERMINATE_REG:   0x0A, // 终止主动注册（AFN=11 FN=2000）
};

// 0x6D 上行报文类型（data 首字节）
export const SEARCH_UP_TYPE = {
  NEW_BATCH:  0x01, // 新表数据批
  SUMMARY:    0x02, // 汇总
  STATUS:     0x03, // 状态
  BASELINE:   0x04, // 基线（旧档案）清单
};

// 新表协议类型映射（0x6D 05 上行 7 字节节点里的第 7 字节）
// 0=台区载波 / 1=DL/T645-1997 / 2=DL/T645-2007 / 3=DL/T698.45
export const NEW_PROTO_MAP = {
  0: '台区载波',
  1: 'DL/T645-1997',
  2: 'DL/T645-2007',
  3: 'DL/T698.45',
};

// 状态码（0x6D 上行 status 字段）
export const SEARCH_STATUS_MAP = {
  0x00: '空闲',
  0x01: '忙',
  0x02: '运行中',
  0x03: '完成',
  0x05: '超时',
  0x06: '注册到期',
};

// ========== 组帧（下行） ==========

/** 读原档案存基线 0x6D 01 */
export function buildReadBaseline() {
  return buildV2Frame(0x6D, [SEARCH_SUBCMD.READ_BASELINE]);
}

/** 清空 CCO 档案 + 启动主动注册 0x6D 02 */
export function buildClearAndRegister() {
  return buildV2Frame(0x6D, [SEARCH_SUBCMD.CLEAR_AND_REG]);
}

/** 启动周期搜表 0x6D 03 */
export function buildPeriodicScan() {
  return buildV2Frame(0x6D, [SEARCH_SUBCMD.PERIODIC_SCAN]);
}

/** 停止搜表/注册 0x6D 04 */
export function buildStop() {
  return buildV2Frame(0x6D, [SEARCH_SUBCMD.STOP]);
}

/**
 * 查询新表 0x6D 05
 * @param {number|null} startIndex 起始序号（null/undefined 走缺省格式，固定从 0 开始）
 */
export function buildQueryNew(startIndex) {
  if (startIndex == null) {
    // 缺省格式：数据域仅 1 字节 05，起始序号固定 0
    return buildV2Frame(0x6D, [SEARCH_SUBCMD.QUERY_NEW]);
  }
  // 带起始序号格式：05 + 起始序号 2 字节小端
  const lo = startIndex & 0xFF;
  const hi = (startIndex >> 8) & 0xFF;
  return buildV2Frame(0x6D, [SEARCH_SUBCMD.QUERY_NEW, lo, hi]);
}

/** 查询基线（旧档案）清单 0x6D 08 */
export function buildQueryBaseline() {
  return buildV2Frame(0x6D, [SEARCH_SUBCMD.QUERY_BASELINE]);
}

/** 清空所有档案（基线 + 新表 + CCO 白名单）0x6D 06 */
export function buildInitClear() {
  return buildV2Frame(0x6D, [SEARCH_SUBCMD.INIT_CLEAR]);
}

/** 停止自动注册 0x6D 0A */
export function buildTerminateReg() {
  return buildV2Frame(0x6D, [SEARCH_SUBCMD.TERMINATE_REG]);
}

// ========== 解析（上行） ==========

/** 6 字节大端/人读序表号 → 12 位大写 HEX 串（前导零保留） */
export function parseMeterNo6(bytes) {
  return Array.from(bytes || [])
    .map(b => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
}

/**
 * 解析 0x6D 上行新表数据批（data 首字节 0x01）
 * 报文 = [0x01][状态][原有档案数H][L][注册进来数H][L][新增数H][L][起始序号H][L][本批条数n] + n × 7 字节
 * 新表 7 字节：[表号 6 字节(大端/人读序)][协议类型 1 字节]
 */
export function parseNewMeterBatch(data) {
  if (!data || data.length < 11 || data[0] !== SEARCH_UP_TYPE.NEW_BATCH) {
    return { ok: false, error: '非新表数据批报文' };
  }
  const status = data[1];
  const baselineCount = (data[2] << 8) | data[3];   // 原有档案数（基线数）
  const registeredCount = (data[4] << 8) | data[5]; // 注册进来数（F6 报的总节点数）
  const newCount = (data[6] << 8) | data[7];        // 新增数
  const startIndex = (data[8] << 8) | data[9];      // 本批起始序号
  const count = data[10];                            // 本批条数
  const meters = [];
  let p = 11;
  for (let i = 0; i < count && p + 7 <= data.length; i++) {
    const addr = parseMeterNo6(data.slice(p, p + 6));
    const protoType = data[p + 6];
    meters.push({ addr, protoType, protoText: NEW_PROTO_MAP[protoType] || `0x${protoType.toString(16)}` });
    p += 7;
  }
  return {
    ok: true,
    status,
    statusText: SEARCH_STATUS_MAP[status] || `0x${status.toString(16)}`,
    baselineCount,      // 原有档案数
    registeredCount,    // 注册进来数
    newCount,           // 新增数
    total: newCount,    // 兼容字段：total = 新增数（分页拉取的"总数"以新增数为准）
    startIndex,
    count,
    meters,
  };
}

/**
 * 解析 0x6D 上行汇总（data 首字节 0x02）
 * 报文 = [0x02][状态][新增数H][L][保留 1 字节]（共 5 字节）
 */
export function parseSummary(data) {
  if (!data || data.length < 5 || data[0] !== SEARCH_UP_TYPE.SUMMARY) {
    return { ok: false, error: '非汇总报文' };
  }
  const status = data[1];
  const total = (data[2] << 8) | data[3]; // 新增数
  return { ok: true, status, statusText: SEARCH_STATUS_MAP[status] || `0x${status.toString(16)}`, total };
}

/**
 * 解析 0x6D 上行状态（data 首字节 0x03）
 * 报文 = [0x03][状态][新增数H][L]（共 4 字节）
 */
export function parseStatus(data) {
  if (!data || data.length < 4 || data[0] !== SEARCH_UP_TYPE.STATUS) {
    return { ok: false, error: '非状态报文' };
  }
  const status = data[1];
  const total = (data[2] << 8) | data[3]; // 新增数
  return { ok: true, status, statusText: SEARCH_STATUS_MAP[status] || `0x${status.toString(16)}`, total };
}

/**
 * 解析 0x6D 上行基线清单（data 首字节 0x04）
 * 报文 = [0x04][状态][基线总数H][L][起始序号H][L][本批条数n] + n × 6 字节表号
 */
export function parseBaselineList(data) {
  if (!data || data.length < 7 || data[0] !== SEARCH_UP_TYPE.BASELINE) {
    return { ok: false, error: '非基线清单报文' };
  }
  const status = data[1];
  const total = (data[2] << 8) | data[3];
  const startIndex = (data[4] << 8) | data[5];
  const count = data[6];
  const meters = [];
  let p = 7;
  for (let i = 0; i < count && p + 6 <= data.length; i++) {
    meters.push({ addr: parseMeterNo6(data.slice(p, p + 6)) });
    p += 6;
  }
  return { ok: true, status, statusText: SEARCH_STATUS_MAP[status] || `0x${status.toString(16)}`, total, startIndex, count, meters };
}

/**
 * 统一分发：按 data 首字节路由到对应解析器
 * @returns {object} 各解析器的返回结果
 */
export function parse0x6D(data) {
  if (!data || data.length < 1) return { ok: false, error: '空数据' };
  switch (data[0]) {
    case SEARCH_UP_TYPE.NEW_BATCH: return parseNewMeterBatch(data);
    case SEARCH_UP_TYPE.SUMMARY:   return parseSummary(data);
    case SEARCH_UP_TYPE.STATUS:    return parseStatus(data);
    case SEARCH_UP_TYPE.BASELINE:  return parseBaselineList(data);
    default: return { ok: false, error: `未知报文类型 0x${data[0].toString(16)}` };
  }
}
