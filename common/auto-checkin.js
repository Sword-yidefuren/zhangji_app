/**
 * 蓝牙连接自动打卡：设备一连上蓝牙就自动上报一次位置，弥补现场忘记手动打卡的空白。
 *
 * ── 为什么需要 ──
 *   登录定位只在「登录那一刻」记一条；手动打卡又靠人记，现场一忙就漏。
 *   现场师傅真正开始干活的信号是——把掌机连上了电表/设备。
 *   所以把「蓝牙连接成功」当作一次隐式打卡，自动取定位上报。
 *
 * ── 设计要点 ──
 *   * 节流：蓝牙重连很频繁（进页面/静默重连都会触发），本地记上次上报时间，
 *     默认 30 分钟冷却期内不再重复上报（见 COOLDOWN_MS）。
 *   * 定位：优先 wx.getLocation 精确定位（gcj02，接口已开通）；拿不到坐标
 *     传 null，由云端 work_service 的 auto_checkin 回退 IP 定位。
 *   * 静默：全程不弹任何 toast / loading，失败只是静默放弃，不打扰作业。
 *   * 只读本地 userInfo/token，未登录直接跳过。
 */
const FN = 'work_service';
const STORAGE_KEY = 'AUTO_CHECKIN_LAST_TS';
const COOLDOWN_MS = 30 * 60 * 1000; // 30 分钟冷却

function _lastTs() {
  try {
    return Number(uni.getStorageSync(STORAGE_KEY)) || 0;
  } catch (e) {
    return 0;
  }
}

function _withinCooldown() {
  return Date.now() - _lastTs() < COOLDOWN_MS;
}

function _markTs() {
  try {
    uni.setStorageSync(STORAGE_KEY, Date.now());
  } catch (e) {
    // 存储写满等异常忽略：下次连接再试一次也无妨
  }
}

// 取精确定位（gcj02），失败返回 null（交由云端 IP 兜底）
function _getLocation() {
  return new Promise((resolve) => {
    const api = (typeof wx !== 'undefined' && typeof wx.getLocation === 'function') ? wx.getLocation : null;
    if (!api) { resolve(null); return; }
    api({
      type: 'gcj02',
      isHighAccuracy: true,
      highAccuracyExpireTime: 4000,
      success: (res) => resolve({ latitude: res.latitude, longitude: res.longitude }),
      fail: () => resolve(null)
    });
  });
}

/**
 * 蓝牙连接成功时调用一次（fire-and-forget）。
 * @returns {Promise<object>} { code, skipped?, reason?, message? }
 */
export async function autoCheckinOnConnect() {
  // 冷却期内直接跳过（重连频繁，避免刷屏）
  if (_withinCooldown()) return { code: 0, skipped: true, reason: 'cooldown' };

  const user = uni.getStorageSync('userInfo');
  const token = uni.getStorageSync('token');
  if (!user || !user.username || !token) return { code: 0, skipped: true, reason: 'noauth' };

  const loc = await _getLocation();

  try {
    const res = await wx.cloud.callFunction({
      name: FN,
      data: {
        action: 'auto_checkin',
        username: user.username,
        token,
        latitude: loc ? loc.latitude : null,
        longitude: loc ? loc.longitude : null
      }
    });
    const result = res.result || {};
    if (result.code === 0) _markTs(); // 成功（含 IP 兜底）才进入冷却
    return result;
  } catch (e) {
    // 网络异常：不打扰、也不记冷却，下次连接再试
    console.warn('[auto-checkin] 上报失败:', e && (e.errMsg || e.message || e));
    return { code: -1, skipped: true, reason: 'error' };
  }
}
