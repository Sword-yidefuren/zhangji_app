/**
 * App 端引擎混入（替代小程序端的 common/auth-check.js）
 *
 * 为什么单独一份：
 *   auth-check 的 beforeCreate 除了鉴权，还负责按页面路由把对应蓝牙引擎
 *   写进 this.$bluetoothManager。App 端不登录，但这段「引擎分流」必须保留 ——
 *   去掉之后页面会落到 debug 引擎上（掌机连上了也用不了）。
 *
 * ⚠️ 2026-12-08 修正：不再按路由判断，固定用 handheldBM。
 *   原因：本仓库只有「掌机」相关页面，按路由分流没有意义；更要命的是
 *   beforeCreate 阶段 getCurrentPages() 在 App 端可能还拿不到当前页，
 *   route 为空 → 落到 debugBM → 页面用的是「没连设备」的引擎，
 *   表现就是「顶栏显示已连接，但抄表一直无响应」。
 *   连接抽屉与页面现在统一都指向 handheldBM，不会再出现两套引擎。
 */
export default {
  beforeCreate() {
    // 页面创建时引擎可能还没挂到 uni 上，等 onLoad 再兜底补一次
    this.$bluetoothManager = uni.$handheldBM || uni.$debugBM || null;
  },

  onLoad() {
    // 兜底：确保页面用的就是真正建立连接的那个引擎
    if (!this.$bluetoothManager && uni.$handheldBM) {
      this.$bluetoothManager = uni.$handheldBM;
    }
  }
};
