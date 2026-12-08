<template>
  <view v-if="visible" class="ble-drawer">
    <!-- 遮罩：点击关闭；touchmove 拦截防止底层页面跟着滚 -->
    <view class="ble-drawer-mask" @click="close" @touchmove.stop.prevent="noop"></view>

    <!-- 抽屉本体：半屏面板 + 内部滚动
         ⚠️ 内部 ble-connect-panel 用 v-if 随抽屉一起创建/销毁：
            关闭时 bluetooth-window 会 unmount，它的搜索定时器随组件销毁自动停，
            不会在后台一直扫蓝牙（省电，也避免和其它页面的扫描相互干扰）。 -->
    <view class="ble-drawer-panel" :style="{ height: panelHeight }">
      <view class="ble-drawer-head">
        <text class="ble-drawer-title">{{ title }}</text>
        <view class="ble-drawer-actions">
          <text v-if="connected" class="ble-drawer-disconnect" @click="disconnect">断开掌机</text>
          <text class="ble-drawer-close" @click="close">关闭</text>
        </view>
      </view>

      <scroll-view class="ble-drawer-body" scroll-y="true">
        <ble-connect-panel
          ref="panel"
          :manager="managerRef"
          :disable-aps-on-connect="disableApsOnConnect"
          :log-title="logTitle"
          :log-empty-text="logEmptyText"
          :log-height="logHeight"
          @connect="onPanelConnect"
          @disconnect="onPanelDisconnect"
        >
          <!-- 透传页面专属插槽（如反窃电要在状态卡里显示信号/主控版本） -->
          <template #card-extra>
            <slot name="card-extra"></slot>
          </template>
          <template #below-log>
            <slot name="below-log"></slot>
          </template>
        </ble-connect-panel>
      </scroll-view>
    </view>
  </view>
</template>

<script>
  // 蓝牙连接抽屉（自绘，不依赖 uni-popup —— 本项目未引入该 ui 库）
  //
  // ── 为什么要有这个组件 ──
  //   蓝牙连接是 App 级能力（适配器开一次，全局共享 $bluetoothManager），
  //   但改造前 handheld / anti-theft / monitor 三个设备页各自铺了一整屏连接 UI，
  //   用户每进一个设备都要先面对连接界面 —— 连接是手段，不该占客户第一眼。
  //   本组件把连接从「一屏」降级成「一枚胶囊 + 一个抽屉」里的那半屏。
  //
  // ── 与既有公共件的关系 ──
  //   内部**原样**装 `<ble-connect-panel>`（它又复用 bluetooth-window + ble-settings），
  //   本组件只负责「遮罩 + 半屏容器 + 高度/关闭时机」，不复制任何扫码/配对/日志逻辑。
  //
  // ── 对外接口 ──
  //   * open() / close()  —— 由宿主页面用 ref 调用
  //   * addLog(dir, data, isError) —— 透传给内部面板（宿主想把事件记进连接日志）
  //   * @connect(deviceId) / @disconnect —— 透传面板事件
  //   * #card-extra / #below-log —— 透传给面板的同名插槽
  import BleConnectPanel from '@/components/ble-connect-panel.vue';
  import { resolveBluetoothManager } from '@/common/bluetooth-context.js';

  export default {
    name: 'BleDrawer',
    components: { BleConnectPanel },

    props: {
      title: { type: String, default: '设备连接' },
      // 抽屉高度 = 窗口高度 × heightRatio。默认 0.62（半屏多一点，剩出上下文不迷路）
      heightRatio: { type: Number, default: 0.62 },
      // 透传给面板：连接成功后是否补发 0x20 关闭 APS 上报（掌机侧历史行为）
      disableApsOnConnect: { type: Boolean, default: false },
      logTitle: { type: String, default: '连接日志' },
      logEmptyText: { type: String, default: '暂无日志' },
      logHeight: { type: String, default: '300rpx' },
      // 连接成功后自动收起抽屉，让用户直接回到功能宫格继续干活
      autoCloseOnConnect: { type: Boolean, default: true }
    },

    data() {
      return {
        visible: false,
        panelHeight: '62vh',
        // 管理器实例在 open() 时按当前页面路由解析（此时页面一定是栈顶，结果最准）
        managerRef: null,
        connected: false
      };
    },

    mounted() {
      this._calcHeight();
    },

    methods: {
      noop() {},

      _calcHeight() {
        try {
          const info = uni.getSystemInfoSync() || {};
          const h = info.windowHeight || 600;
          this.panelHeight = Math.round(h * this.heightRatio) + 'px';
        } catch (e) {
          this.panelHeight = '62vh';
        }
      },

      /** 打开抽屉（宿主用 this.$refs.xxx.open() 调用） */
      open() {
        this._calcHeight();
        if (!this.managerRef) this.managerRef = uni.$handheldBM || resolveBluetoothManager();
        this.connected = !!(this.managerRef && this.managerRef.getConnectionStatus().isConnected);
        this.visible = true;
      },

      close() {
        this.visible = false;
      },

      /** 把宿主的日志写进内部面板的连接日志（等价于改造前 this.$refs.blePanel.addLog） */
      addLog(dir, data, isError) {
        const p = this.$refs.panel;
        if (p && typeof p.addLog === 'function') p.addLog(dir, data, isError);
      },

      disconnect() {
        const panel = this.$refs.panel;
        if (panel) panel.disconnectDevice();
      },

      onPanelConnect(deviceId) {
        this.connected = true;
        this.$emit('connect', deviceId);
        if (this.autoCloseOnConnect) {
          // 等「连接成功」toast 出完再收，避免抽屉一关用户没看到反馈
          setTimeout(() => { this.visible = false; }, 700);
        }
      },

      onPanelDisconnect() {
        this.connected = false;
        this.$emit('disconnect');
      }
    }
  };
</script>

<style scoped>
  .ble-drawer-mask {
    position: fixed;
    left: 0;
    right: 0;
    top: 0;
    bottom: 0;
    background: rgba(0, 0, 0, 0.45);
    z-index: 900;
  }

  .ble-drawer-panel {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    background: #f5f7fa;
    border-radius: 28rpx 28rpx 0 0;
    display: flex;
    flex-direction: column;
    z-index: 901;
    overflow: hidden;
    box-shadow: 0 -6rpx 24rpx rgba(0, 0, 0, 0.12);
  }

  .ble-drawer-head {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 24rpx 32rpx;
    background: #ffffff;
    border-bottom: 1rpx solid #eef0f3;
  }
  .ble-drawer-title {
    font-size: 30rpx;
    font-weight: 600;
    color: #2c3e50;
  }
  .ble-drawer-actions {
    display: flex;
    align-items: center;
    gap: 24rpx;
  }

  .ble-drawer-disconnect {
    font-size: 26rpx;
    color: #c24135;
    padding: 12rpx 8rpx;
  }

  .ble-drawer-close {
    font-size: 26rpx;
    color: #7f8c8d;
    padding: 4rpx 8rpx;
  }

  .ble-drawer-body {
    flex: 1;
    min-height: 0;
    box-sizing: border-box;
    padding: 20rpx;
  }
</style>
