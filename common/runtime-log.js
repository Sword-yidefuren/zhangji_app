/**
 * 运行日志（runtime log）—— 小程序侧的「黑匣子 + 一键导出」
 *
 * 定位：记录**软件运行轨迹**（启动、页面切换、蓝牙收发、用户操作、异常），
 * 出问题时导出 txt 转发到微信，直接贴给开发分析。与「抓包日志」互补：
 *   抓包日志 = 当前页面的报文流水（业务视角，页面级、可开关）；
 *   运行日志 = 全应用的时间线（系统视角，常开、跨页面、带异常与拒绝原因）。
 *
 * ── 设计要点 ──
 *   1. 常开、低开销：环形缓冲 800 条，单条截断到 300 字符；写盘 debounce 1.5s，
 *      避免蓝牙高频收发把 setStorageSync 打成性能瓶颈。
 *   2. 落盘可恢复：小程序被系统回收后重进，仍能看到上一段运行日志（关键！现场问题往往
 *      发生在 App 被切后台之后）。
 *   3. 异常自动关联上下文：错误条目带上「当时在哪个页面」，并单独计数，导出时置顶摘要。
 *   4. 导出复用 common/log-export.js（写文件 + wx.shareFileMessage 转发 + 剪贴板兜底），
 *      不重复实现文件/转发逻辑。
 *
 * ── 用法 ──
 *   import { rtlog, rtError, buildRuntimeLogText, getRuntimeLog, clearRuntimeLog } from '@/common/runtime-log.js';
 *   rtlog('UI', '点击全量抄读');
 *   rtlog('BLE', 'TX 55005300...');
 *   rtError(err, 'handleDeviceData');
 */

const STORAGE_KEY = 'app-runtime-log-v1';
const MAX_ENTRIES = 1200;          // 环形缓冲：蓝牙高频收发时约能覆盖十几分钟现场操作
const MAX_MSG_CHARS = 300;
const PERSIST_DEBOUNCE_MS = 4000;  // 写盘 debounce：蓝牙密集收发时不把 setStorageSync 打成瓶颈
const HEADER_TAIL_ENTRIES = 600;   // 导出时最多带多少条明细（文本太大不好转发）

/** 正式版解锁「运行日志」入口的本地开关键（首页长按版本号切换），runtime-log 与 hub 共用 */
export const RUNTIME_LOG_UNLOCK_KEY = 'debug-runtime-log-unlocked';

/** 分类：APP 生命周期 / UI 页面与操作 / BLE 蓝牙收发 / BIZ 业务结果 / ERR 异常 / SYS 系统自检 */
export const CATS = ['APP', 'UI', 'BLE', 'BIZ', 'ERR', 'SYS'];

let _entries = [];        // 新的在后（便于尾部截断）
let _loaded = false;
let _persistTimer = null;
let _lastRoute = '';
let _errCount = 0;
/** 记录级别：full=开发/体验版全量；lite=正式版只记异常与业务（不记每帧蓝牙，省电省存储） */
let _level = 'full';

/**
 * 当前小程序运行版本：'develop'（开发版）/ 'trial'（体验版）/ 'release'（正式版）
 * 取不到时返回 ''，按「内部」处理（开发者工具/异常环境）。
 */
export function getEnvVersion() {
  try {
    const info = uni.getAccountInfoSync && uni.getAccountInfoSync();
    const v = info && info.miniProgram && info.miniProgram.envVersion;
    if (v) return v;
  } catch (e) {}
  return '';
}

/** 是否内部版本（开发版/体验版）—— 运行日志入口只对内部版本默认可见 */
export function isInternalBuild() {
  const v = getEnvVersion();
  return v === 'develop' || v === 'trial' || v === '';
}

/** 设置记录级别；initRuntimeLog 会按版本自动选择 */
export function setRuntimeLogLevel(level) {
  _level = level === 'lite' ? 'lite' : 'full';
}

export function getRuntimeLogLevel() {
  return _level;
}

function _p2(n) { return String(n).padStart(2, '0'); }

function _stamp(ms) {
  const d = ms ? new Date(ms) : new Date();
  return `${_p2(d.getHours())}:${_p2(d.getMinutes())}:${_p2(d.getSeconds())}.${String(d.getMilliseconds()).padStart(3, '0')}`;
}

function _ensureLoaded() {
  if (_loaded) return;
  _loaded = true;
  try {
    const saved = uni.getStorageSync(STORAGE_KEY);
    if (saved && Array.isArray(saved.list)) {
      _entries = saved.list.slice(-MAX_ENTRIES);
      _errCount = Number(saved.errCount) || 0;
    }
  } catch (e) {}
}

function _persistNow() {
  try {
    uni.setStorageSync(STORAGE_KEY, { list: _entries.slice(-MAX_ENTRIES), errCount: _errCount });
  } catch (e) {}
}

function _persistSoon() {
  if (_persistTimer) return;
  _persistTimer = setTimeout(() => {
    _persistTimer = null;
    _persistNow();
  }, PERSIST_DEBOUNCE_MS);
}

function _currentRoute() {
  try {
    const pages = getCurrentPages();
    if (pages && pages.length) return pages[pages.length - 1].route || '';
  } catch (e) {}
  return '';
}

function _push(cat, msg) {
  _ensureLoaded();
  // 正式版（lite）：不记每帧蓝牙收发——现场手机长时间运行，几百字节/秒的落盘没有收益，
  // 真正定位问题靠的是异常、业务节点和页面轨迹；需要报文时页内抓包日志仍在。
  if (_level === 'lite' && cat === 'BLE') return;
  const text = String(msg == null ? '' : msg);
  _entries.push({
    t: _stamp(),
    c: cat,
    m: text.length > MAX_MSG_CHARS ? text.slice(0, MAX_MSG_CHARS) + '…' : text,
    // 蓝牙帧高频，逐条取当前页面太浪费（getCurrentPages 是同步调用）：
    // 只在非 BLE 条目上带路由，页面上下文由 UI 条目提供，出错时也能靠时间对齐。
    r: cat === 'BLE' ? '' : _currentRoute()
  });
  if (_entries.length > MAX_ENTRIES) _entries.splice(0, _entries.length - MAX_ENTRIES);
  _persistSoon();
}

/**
 * 记一条运行日志
 * @param {'APP'|'UI'|'BLE'|'BIZ'|'ERR'|'SYS'} cat
 * @param {string} msg
 */
export function rtlog(cat, msg) {
  try { _push(cat || 'SYS', msg); } catch (e) {}
}

/** 记一条异常（自动累计异常数 + 带页面上下文） */
export function rtError(err, ctx) {
  try {
    _ensureLoaded();
    _errCount += 1;
    const msg = err && (err.message || err.errMsg || err.toString());
    const where = ctx ? ` [${ctx}]` : '';
    _push('ERR', `异常${where}: ${msg || '未知异常'}`);
    _persistNow();     // 异常立即落盘，别等到被系统回收
  } catch (e) {}
}

/** 页面切换去重记录：同一页面连续 onShow 不重复刷 */
export function rtRoute(route) {
  try {
    const r = route || _currentRoute();
    if (!r || r === _lastRoute) return;
    _lastRoute = r;
    _push('UI', '进入页面 ' + r);
  } catch (e) {}
}

/** 取全部日志（返回副本，新的在后） */
export function getRuntimeLog() {
  _ensureLoaded();
  return _entries.slice();
}

/** 汇总：条数 / 异常数 / 最近一条异常 */
export function getRuntimeLogStats() {
  _ensureLoaded();
  let lastErr = null;
  for (let i = _entries.length - 1; i >= 0; i--) {
    if (_entries[i].c === 'ERR') { lastErr = _entries[i]; break; }
  }
  return { total: _entries.length, errCount: _errCount, lastErr };
}

/** 清空（内存 + 落盘） */
export function clearRuntimeLog() {
  _entries = [];
  _errCount = 0;
  _lastRoute = '';
  try { uni.removeStorageSync(STORAGE_KEY); } catch (e) {}
}

function _appVersionText() {
  try {
    const info = uni.getAccountInfoSync && uni.getAccountInfoSync();
    const mp = info && info.miniProgram;
    if (mp) {
      // 开发版拿不到 version（微信返回空），别显示 "---" 让人误以为取版本失败
      const ver = mp.version || (mp.envVersion === 'develop' ? '开发版' : '未发布');
      return `${ver} (${mp.envVersion || '---'})`;
    }
  } catch (e) {}
  return '---';
}

function _sysText() {
  try {
    const s = uni.getSystemInfoSync();
    return `${s.brand || ''} ${s.model || ''} / ${s.system || ''} / 微信 ${s.version || ''} / 基础库 ${s.SDKVersion || ''}`;
  } catch (e) {}
  return '---';
}

/** 当前各蓝牙引擎连接状态（导出时按需读取，不做额外维护） */
function _bleText() {
  const out = [];
  const map = [
    ['debug', '$debugBM'],
    ['handheld', '$handheldBM'],
    ['antiTheft', '$antiTheftBM'],
    ['relay', '$relayBM']
  ];
  for (const [label, key] of map) {
    try {
      const bm = uni[key];
      const st = bm && bm.getConnectionStatus ? bm.getConnectionStatus() : null;
      if (st && st.isConnected) out.push(`${label}: ${st.connectedDeviceName || '已连接'} (${st.connectedDevice || '-'})`);
    } catch (e) {}
  }
  return out.length ? out.join(' | ') : '未连接';
}

/**
 * 组装导出文本（头部摘要 + 异常摘要 + 明细）
 * @param {Object} [options]
 * @param {number} [options.maxEntries] 明细最多条数，默认 400（取最近的部分）
 * @returns {string}
 */
export function buildRuntimeLogText(options) {
  _ensureLoaded();
  const opts = options || {};
  const maxEntries = typeof opts.maxEntries === 'number' && opts.maxEntries > 0 ? opts.maxEntries : HEADER_TAIL_ENTRIES;
  const list = _entries;
  const shown = list.length > maxEntries ? list.slice(list.length - maxEntries) : list;
  const errs = list.filter(e => e.c === 'ERR');

  const d = new Date();
  const head = [];
  head.push('================ 运行日志 ================');
  head.push(`导出时间: ${d.getFullYear()}-${_p2(d.getMonth() + 1)}-${_p2(d.getDate())} ${_p2(d.getHours())}:${_p2(d.getMinutes())}:${_p2(d.getSeconds())}`);
  head.push(`小程序版本: ${_appVersionText()}`);
  head.push(`运行环境: ${_sysText()}`);
  head.push(`蓝牙连接: ${_bleText()}`);
  head.push(`日志条数: ${list.length}（本份含最近 ${shown.length} 条）`);
  head.push(`异常条数: ${_errCount}`);
  head.push('');

  if (errs.length) {
    head.push('---------------- 异常摘要 ----------------');
    const brief = errs.slice(-10);
    for (const e of brief) head.push(`${e.t} ${e.r || ''} ${e.m}`);
    if (errs.length > brief.length) head.push(`…… 共 ${errs.length} 条异常，仅列最近 ${brief.length} 条`);
    head.push('');
  }

  head.push('---------------- 明细（按时间正序） ----------------');
  const body = shown.map(e => `${e.t} [${e.c}] ${e.m}${e.c === 'ERR' && e.r ? '  @' + e.r : ''}`);
  if (list.length > shown.length) {
    head.push(`【前面还有 ${list.length - shown.length} 条未包含，如需全量请先「清空」再复现】`);
  }
  head.push(...body);
  head.push('');
  head.push('================ 日志结束 ================');
  return head.join('\n');
}

/** 初始化：记录启动信息（main.js 调用一次） */
export function initRuntimeLog() {
  _ensureLoaded();
  // 记录级别：
  //   开发版/体验版 → full（含每帧蓝牙收发）
  //   正式版       → lite（只记异常/业务/页面轨迹，省电省存储）
  //   正式版但现场人员长按版本号解锁过入口 → 恢复 full，否则导出的日志缺少报文没法定位于协议问题
  let unlocked = false;
  try { unlocked = uni.getStorageSync(RUNTIME_LOG_UNLOCK_KEY) === 1; } catch (e) {}
  _level = (isInternalBuild() || unlocked) ? 'full' : 'lite';
  rtlog('APP', `启动 v${_appVersionText()} | ${_sysText()} | 记录级别=${_level}`);
}
