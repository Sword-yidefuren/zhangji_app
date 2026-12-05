/**
 * App 端引擎混入（替代小程序端的 common/auth-check.js）
 *
 * 为什么单独一份：
 *   auth-check 的 beforeCreate 除了鉴权，还负责按页面路由把对应蓝牙引擎
 *   写进 this.$bluetoothManager。App 端不登录，但这段「引擎分流」必须保留 ——
 *   去掉之后九个页面会全部落到 debug 引擎上（掌机连上了也用不了）。
 */
export default {
  beforeCreate() {
    try {
      const pages = getCurrentPages();
      const currentPage = pages[pages.length - 1];
      const route = currentPage ? currentPage.route : '';
      if (route && route.indexOf('pages/handheld/') !== -1) {
        this.$bluetoothManager = uni.$handheldBM;
      } else {
        this.$bluetoothManager = uni.$debugBM;
      }
    } catch (e) {
      console.warn('[分流异常] 降级使用默认管家:', e.message);
    }
  }
};