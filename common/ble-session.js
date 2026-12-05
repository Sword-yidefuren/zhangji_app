// ============================================================
// 蓝牙会话记忆（记住上次连接的设备 + 静默自动重连）
//
// ── 为什么需要 ──
//   现场师傅一天要进出十几个页面，每次都要重新扫码配对太费事。
//   这里把「上次成功连接的设备」按**引擎名**落到本地存储，
//   各设备页 onLoad 时静默重连，进页面即可用。
//
// ── ⚠️ 必须按引擎分开存 ──
//   本项目有 3 个互相隔离的蓝牙引擎：debug / handheld / antiTheft
//   （见 main.js 的三引擎初始化 + common/auth-check.js 的按路由分流）。
//   同一台设备在不同页面用的是不同引擎实例，所以记忆也要按 instanceName 分开，
//   否则「掌机连过的表」会被「反窃电页」拿去重连（引擎不对，等于没连）。
//
// ── 职责边界 ──
//   * 只做「记住 / 读取 / 静默重连」三件事，**不涉及任何 UI、不弹 toast**。
//   * 连接状态的唯一真源仍是 $bluetoothManager，本模块不缓存状态。
//   * 写入点在 api/bluetooth-manager.js（连接成功 / 设置设备信息各一次），
//     放引擎里而不是面板里，是为了让所有连接入口都被覆盖到。
// ============================================================

/** 本地存储 key（一个 key 存三个引擎的映射，避免三份 key 各自漂移） */
const STORAGE_KEY = 'LAST_BLE_DEVICE';

/** 记忆的有效期：超过这个时长就不再做自动重连（避免拿着几天前的旧记录空扫一通） */
const MAX_AGE_MS = 12 * 60 * 60 * 1000; // 12 小时

/** 同一引擎的重连防重入（多页 onLoad 可能同时触发） */
const _busy = {};

function _readAll() {
  try {
    const v = uni.getStorageSync(STORAGE_KEY);
    return (v && typeof v === 'object') ? v : {};
  } catch (e) {
    return {};
  }
}

/**
 * 记住某引擎上次成功连接的设备。
 * @param {string} engine 引擎名（bm.instanceName）：debug / handheld / antiTheft
 * @param {string} deviceId 设备 ID（必填）
 * @param {string} [deviceName] 设备名（可为空，后续拿到真名会再覆盖一次）
 */
export function rememberLastDevice(engine, deviceId, deviceName) {
  if (!engine || !deviceId) return;
  try {
    const all = _readAll();
    const prev = all[engine] || {};
    all[engine] = {
      deviceId,
      // 新名字为空时保留旧名字，别让一次「无名写入」把真名冲掉
      name: deviceName || prev.name || '',
      ts: Date.now()
    };
    uni.setStorageSync(STORAGE_KEY, all);
  } catch (e) {
    // 存储写满等异常直接忽略：记不住不影响本次连接
  }
}

/**
 * 读取某引擎上次连接的设备。
 * @returns {{deviceId:string,name:string,ts:number}|null}
 */
export function getLastDevice(engine) {
  if (!engine) return null;
  const rec = _readAll()[engine];
  if (!rec || !rec.deviceId) return null;
  if (rec.ts && (Date.now() - rec.ts) > MAX_AGE_MS) return null;
  return rec;
}

/** 清掉某引擎的记忆（用户主动断开时不清理，只有换设备/退出登录才需要） */
export function clearLastDevice(engine) {
  try {
    const all = _readAll();
    if (engine) delete all[engine]; else return;
    uni.setStorageSync(STORAGE_KEY, all);
  } catch (e) { /* ignore */ }
}

// ── 内部：打开蓝牙适配器（不弹任何提示） ──
function _openAdapter() {
  return new Promise((resolve) => {
    if (!uni.openBluetoothAdapter) { resolve(false); return; }
    uni.openBluetoothAdapter({
      success: () => resolve(true),
      fail: () => resolve(false)
    });
  });
}

// ── 内部：直接连一次（成功 true / 失败 false，全程静默） ──
function _tryConnect(bm, deviceId) {
  return Promise.resolve(bm.connectToDevice(deviceId)).then(
    () => true,
    () => false
  );
}

// ── 内部：短扫描，直到发现目标设备或超时 ──
//   为什么需要这一步：微信小程序在部分机型上不允许直接 createBLEConnection
//   到一个「本轮没扫到」的 deviceId，必须先被扫描发现过。
function _discoverUntil(deviceId, timeoutMs) {
  return new Promise((resolve) => {
    let done = false;
    let timer = null;

    const handler = (res) => {
      const list = (res && res.devices) || [];
      if (list.some((d) => d && d.deviceId === deviceId)) finish(true);
    };

    const finish = (found) => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      try { uni.offBluetoothDeviceFound(handler); } catch (e) { /* 部分端不支持，忽略 */ }
      try { uni.stopBluetoothDevicesDiscovery({}); } catch (e) { /* ignore */ }
      resolve(found);
    };

    try {
      uni.onBluetoothDeviceFound(handler);
      uni.startBluetoothDevicesDiscovery({
        services: [],
        allowDuplicatesKey: true,
        interval: 200,
        fail: () => finish(false)
      });
    } catch (e) {
      finish(false);
      return;
    }
    timer = setTimeout(() => finish(false), timeoutMs);
  });
}

/**
 * 静默重连本引擎上次连接的设备。
 *
 * 策略：先直连（命中系统缓存时最快，通常 1 秒内出结果）；
 *       直连失败再短扫一次，扫到目标设备后重连。
 * 全程不弹任何提示；失败就返回 false，用户点顶栏胶囊手动连即可。
 *
 * @param {object} bm $bluetoothManager（必须是本页路由对应的那个引擎）
 * @param {{timeout?:number}} [opts] timeout = 扫描等待上限（毫秒），默认 6000
 * @returns {Promise<boolean>} 是否重连成功
 */
export async function reconnectLastDevice(bm, opts = {}) {
  if (!bm || !bm.instanceName) return false;

  const engine = bm.instanceName;
  const st = bm.getConnectionStatus ? bm.getConnectionStatus() : null;
  if (st && st.isConnected) return true;   // 已经连着，什么都不用做

  const last = getLastDevice(engine);
  if (!last) return false;

  if (_busy[engine]) return false;         // 防重入
  _busy[engine] = true;

  try {
    if (!(await _openAdapter())) return false;
    if (await _tryConnect(bm, last.deviceId)) return true;
    const found = await _discoverUntil(last.deviceId, opts.timeout || 6000);
    if (!found) return false;
    return await _tryConnect(bm, last.deviceId);
  } catch (e) {
    return false;
  } finally {
    _busy[engine] = false;
  }
}
