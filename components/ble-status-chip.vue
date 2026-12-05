<template>
  <view class="ble-chip" :class="stateClass" @click="onTap">
    <view class="ble-chip-dot"></view>
    <text class="ble-chip-text">{{ label }}</text>
  </view></template>

<script>
  // 顶栏连接状态胶囊（三态：未连接 / 连接中 / 已连接）
  //
  // ── 定位 ──
  //   改造前：设备页底部有「蓝牙连接 / 功能操作」两个 Tab，连接是**一整屏**。
  //   改造后：连接降级成顶栏这一枚胶囊 + 点开的一个抽屉。
  //   胶囊本身只「显示状态 + 被点击」，不含任何连接逻辑。
  //
  // ── 状态怎么来的 ──
  //   1) 已连接/未连接：订阅本页引擎的 `connectionStateChange` 事件，
  //      并额外做 4 秒兜底轮询（蓝牙栈异常断开时，引擎偶尔来不及广播）。
  //   2) 连接中：订阅全局 `BLE_CONNECTION_BUSY`（由 ble-connect-panel 在
  //      发起连接/收到结果时广播），因为「正在连接」这个中间态引擎里没有。
  //
  // ── 为什么用 resolveBluetoothManager() 而不是 this.$bluetoothManager ──
  //   本项目三引擎（debug/handheld/antiTheft）是按**页面路由**分流的
  //   （common/auth-check.js 的 beforeCreate）。组件不继承宿主的实例属性，
  //   直接读 this.$bluetoothManager 会落到全局默认值（debug 引擎）上。
  //   与 components/ble-settings.vue 用同一个解析器，保证组件与宿主同引擎。
  import { resolveBluetoothManager } from '@/common/bluetooth-context.js';

  /** 设备名在胶囊里的最大字数（再长就截断，避免把标题挤掉） */
  const MAX_NAME_LEN = 9;

  export default {
    name: 'BleStatusChip',

    data() {
      return {
        isConnected: false,
        busy: false,
        deviceName: ''
      };
    },

    computed: {
      label() {
        if (this.isConnected) {
          const n = this.deviceName || '已连接';
          return n.length > MAX_NAME_LEN ? n.slice(0, MAX_NAME_LEN) + '…' : n;
        }
        return this.busy ? '连接中' : '未连接';
      },
      stateClass() {
        if (this.isConnected) return 'chip-on';
        return this.busy ? 'chip-busy' : 'chip-off';
      }
    },

    mounted() {
      this._bm = resolveBluetoothManager();

      // 引擎广播的连接状态
      if (this._bm) {
        this._connHandler = () => { this.sync(); };
        this._bm.on('connectionStateChange', this._connHandler);
      }

      // 「连接中」中间态（引擎里没有这个状态，由面板广播）
      this._busyHandler = (v) => { this.busy = !!v; };
      uni.$on('BLE_CONNECTION_BUSY', this._busyHandler);

      this.sync();

      // 兜底轮询
      this._timer = setInterval(() => { this.sync(); }, 4000);
    },

    beforeUnmount() {
      if (this._bm && this._connHandler) this._bm.off('connectionStateChange', this._connHandler);
      if (this._busyHandler) uni.$off('BLE_CONNECTION_BUSY', this._busyHandler);
      if (this._timer) { clearInterval(this._timer); this._timer = null; }
    },

    methods: {
      onTap() {
        // ⚠️ 事件名故意不叫 tap：小程序里 tap 是原生事件，
        //    自定义组件上的 @tap 会同时命中原生 tap，容易触发两次 → 用 chip-tap。
        this.$emit('chip-tap');
      },

      sync() {
        const bm = this._bm || resolveBluetoothManager();
        const st = (bm && bm.getConnectionStatus) ? bm.getConnectionStatus() : null;
        this.isConnected = !!(st && st.isConnected);
        this.deviceName = (st && st.connectedDeviceName) || '';
        if (this.isConnected) this.busy = false;
      }
    }
  };
</script>

<style scoped>
  /* 设计给顶部蓝色渐变导航栏用：半透明白底 + 白字 + 状态点 */
  .ble-chip {
    display: flex;
    align-items: center;
    padding: 8rpx 20rpx;
    border-radius: 999rpx;
    background: rgba(255, 255, 255, 0.18);
    border: 1rpx solid rgba(255, 255, 255, 0.32);
  }
  .ble-chip:active {
    opacity: 0.7;
  }

  .ble-chip-dot {
    width: 14rpx;
    height: 14rpx;
    border-radius: 50%;
    margin-right: 10rpx;
    background: #cbd5e1;
  }

  .chip-on .ble-chip-dot { background: #4ade80; }
  .chip-busy .ble-chip-dot { background: #fbbf24; }
  .chip-off .ble-chip-dot { background: #cbd5e1; }

  .ble-chip-text {
    font-size: 22rpx;
    color: #ffffff;
    line-height: 1.2;
  }
  .chip-off .ble-chip-text { color: rgba(255, 255, 255, 0.85); }
</style>
