// ============================================================
// 「未连接拦截 + 连接后继续」混入（设备页统一入口）
//
// ── 解决什么问题 ──
//   改造前：每个设备页的底部都有「蓝牙连接 / 功能操作」两层 Tab，
//   进页面先落在一整屏连接 UI 上，用户得先切 Tab 才能看到功能。
//   改造后：进页面直接是功能宫格，蓝牙收进顶栏胶囊 + 底部抽屉。
//   那「没连接就点功能」怎么办？就是本混入干的活：
//     点功能 → 未连接 → 自动弹出连接抽屉 + 提示
//     → 连上后**自动继续执行刚才那个跳转**（不丢操作意图、不跳空页）
//
// ── 页面怎么用 ──
//   1) 在 mixins 里加上本文件；
//   2) 页面自己 import 并注册两个组件（⚠️ 必须显式注册，见下方说明），模板里放：
//        顶栏：<ble-status-chip @chip-tap="openBleDrawer" />   ← 胶囊，点开抽屉
//        页尾：<ble-drawer ref="bleDrawer" @connect="onDrawerConnected" @disconnect="onDrawerDisconnected" />
//      页面自己写一个 openBleDrawer() { this.$refs.bleDrawer.open() } 即可；
//   3) 每个功能入口改成：`this.ensureConnected(() => { ...原跳转/原发包... })`
//   4) 想让页面一进来就静默重连上次设备，在 onLoad 里调 `this.autoReconnect()`
//
// ── ⚠️ 为什么组件必须由页面显式 import + 注册，而不是放在本混入的 components 里 ──
//   实测（HBuilderX 5.26 / uni-app vue3 编译到 mp-weixin）：把组件写进混入的
//   `components` 后，页面 wxml 里会生成 <ble-drawer>/<ble-status-chip> 标签，
//   但编译器**不会**为它们产出 .js/.json/.wxss，页面的 usingComponents 里也没有登记，
//   真机上会报「组件不存在」。改成页面内静态 import + 局部注册后一切正常。
// ============================================================

import { reconnectLastDevice } from '@/common/ble-session.js';

export default {

  data() {
    return {
      // 待续动作：未连接时用户点了某个功能，先把动作存这儿，连上后补执行
      _pendingAfterConnect: null
    };
  },

  methods: {
    /**
     * 确认已连接再执行；未连接则弹抽屉并把动作挂起。
     * @param {Function} [next] 已连接时要执行的动作（未连接时连上后自动补执行）
     * @returns {boolean} 当前是否已连接（true = 已直接执行 next）
     */
    ensureConnected(next) {
      const bm = this.$bluetoothManager;
      const st = bm && bm.getConnectionStatus ? bm.getConnectionStatus() : null;

      if (st && st.isConnected) {
        if (typeof next === 'function') next();
        return true;
      }

      this._pendingAfterConnect = (typeof next === 'function') ? next : null;

      uni.showToast({ title: '请先连接设备', icon: 'none', duration: 1200 });

      const drawer = this.$refs.bleDrawer;
      if (drawer && typeof drawer.open === 'function') {
        drawer.open();
      }
      return false;
    },

    /** 抽屉里连接成功 → 刷新本页连接态 + 补执行挂起的动作 */
    onDrawerConnected(deviceId) {
      if (typeof this.checkConnection === 'function') this.checkConnection();

      const fn = this._pendingAfterConnect;
      this._pendingAfterConnect = null;
      if (typeof fn === 'function') {
        // 稍等一拍再走：让「连接成功」的 toast 和抽屉收起动画先出完，观感不跳
        setTimeout(() => { fn(); }, 400);
      }
    },

    /** 抽屉里主动断开 → 只刷新连接态，抽屉保持打开方便重新选设备 */
    onDrawerDisconnected() {
      if (typeof this.checkConnection === 'function') this.checkConnection();
      this._pendingAfterConnect = null;
    },

    /**
     * 静默重连上次连接的设备（在本引擎的记忆范围内）。
     * 建议在页面 onLoad 里调用；失败不打扰用户，顶栏胶囊仍可手动连。
     */
    autoReconnect() {
      const bm = this.$bluetoothManager;
      if (!bm) return;
      reconnectLastDevice(bm).then((ok) => {
        if (!ok) return;
        if (typeof this.checkConnection === 'function') this.checkConnection();
      }).catch(() => { /* 静默 */ });
    }
  }
};
