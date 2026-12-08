<template>
  <view class="ble-panel">
    <!-- 设备列表：直接复用既有公共组件 components/bluetooth-window.vue，
         本组件【不自己实现】扫描/配对/连接 UI -->
    <bluetooth-window
      :manager="mgr"
      @connect-device="handleConnectDevice"
      class="bluetooth-window"
    ></bluetooth-window>

    <!-- 已连接状态卡片（齿轮在右，点开 ble-settings 弹窗）
         页面若要额外显示信号/版本等信息，用 #card-extra 插槽注入，不要改本组件 -->
    <view class="ble-card" v-if="isConnected">
      <view class="ble-info">
        <text class="ble-name">{{ bleDeviceName || '已连接' }}</text>
        <text class="ble-mac">{{ bleDeviceMac || '' }}</text>
        <slot name="card-extra"></slot>
      </view>
      <view class="settings-icon" @click="openSettings">&#9881;</view>
    </view>

    <!-- 日志框（断开键在右） -->
    <view class="log-container">
      <view class="log-window">
        <view class="log-header">
          <text class="log-title">{{ logTitle }}</text>
          <text class="log-clear" @click="clearLogs">清空</text>
        </view>
        <scroll-view
          class="log-content"
          scroll-y="true"
          :scroll-top="logScrollTop"
          :style="{ height: logHeight }"
        >
          <view
            v-for="(log, index) in logs"
            :key="index"
            class="log-item"
            :class="log.type"
          >{{ log.time }} {{ log.dir }}: {{ log.data }}</view>
          <view v-if="logs.length === 0" class="log-empty">{{ logEmptyText }}</view>
        </scroll-view>
      </view>
      <view class="disconnect-button">
        <button @click="disconnectDevice">
          <image class="disconnect-icon" src="/static/stop.png"></image>
        </button>
      </view>
    </view>

    <!-- 页面专属的额外操作（如反窃电的「自定义 HEX 发送」）放这里 -->
    <slot name="below-log"></slot>

    <!-- 弹窗组件（本身不渲染可见 UI，由上面齿轮触发） -->
    <ble-settings ref="bleSettings" :is-connected="isConnected" />
  </view>
</template>

<script>
  // 蓝牙连接区（公共组件 · 全项目唯一实现）
  //
  // ── 为什么要有这个组件 ──
  //   「蓝牙连接」这一整块（设备列表 + 已连接卡片 + 日志框 + 断开键 + 设置弹窗）
  //   原先在 `pages/index/index.vue`(调试助手) / `pages/handheld/handheld.vue`(掌机) /
  //   `pages/anti-theft/anti-theft.vue`(反窃电) 里各写了一份。
  //   **任何新页面（监控器、集中器…）一律 `<ble-connect-panel />`，不要再抄一份。**
  //
  // ── 与既有公共件的关系 ──
  //   底层仍然是 `components/bluetooth-window.vue`（扫描/配对/连接）与
  //   `components/ble-settings.vue`（设置弹窗）；本组件只把两者的**外壳编排**收敛成一份，
  //   不复制这两个组件的任何逻辑。
  //
  // ── 与宿主页面的契约 ──
  //   * 连接状态：组件自己读写蓝牙引擎，**不需要宿主传状态**。
  //   * 引擎实例：宿主要传 `:manager="$bluetoothManager"`（本页路由对应的那个引擎）。
  //     不传时按当前路由兜底解析；直接依赖 this.$bluetoothManager 会落到 debug 引擎（串引擎）。
  //   * 事件：`@connect`(deviceId) / `@disconnect` —— 宿主可在连接后做自己的初始化
  //     （如反窃电会在连接后自动查一次主控版本）。
  //   * 插槽：`#card-extra` 往已连接卡片里加行（信号/版本等）；`#below-log` 往日志下方加操作区。
  //   * 方法：`this.$refs.xx.addLog(dir, data, isError)` —— 宿主若要把自己的事件也记进这个日志。
  //   * 全局广播：连接发起/结束时 `uni.$emit('BLE_CONNECTION_BUSY', bool)`，
  //     供顶栏连接胶囊（components/ble-status-chip.vue）显示「连接中」。
  import BluetoothWindow from '@/components/bluetooth-window.vue';
  import BleSettings from '@/components/ble-settings.vue';
  import { parseFrame, resolveBluetoothManager } from '@/common/bluetooth-context.js';
  import { clearLastDevice } from '@/common/ble-session.js';

  /** 日志最多保留多少条（只裁本地展示，不动引擎里的报文日志） */
  const MAX_LOGS = 200;

  export default {
    name: 'BleConnectPanel',
    components: { BluetoothWindow, BleSettings },

    props: {
      // 蓝牙引擎实例。**务必由宿主显式传入**（宿主传它自己的 this.$bluetoothManager）。
      // ⚠️ 本项目三引擎（debug / handheld / antiTheft）按页面路由分流，见 common/auth-check.js。
      //    组件不继承宿主的实例属性，直接读 this.$bluetoothManager 会落到全局默认值（debug 引擎），
      //    结果是「掌机页连上了却用不了」这类串引擎问题。传 null 时按当前路由兜底解析。
      manager: { type: Object, default: null },
      // 连接成功后是否下发「关闭 APS 业务帧上报」(0x20)。
      // ⚠️ 这是**掌机侧**的历史行为，其它设备该不该发未确认 → 默认关闭，
      //    需要时由宿主显式打开（掌机页就是 `<ble-connect-panel disable-aps-on-connect />`）。
      disableApsOnConnect: { type: Boolean, default: false },
      // 日志区高度
      logHeight: { type: String, default: '300rpx' },
      // 日志标题 / 空态文案（各页叫法不同，允许覆盖）
      logTitle: { type: String, default: '连接日志' },
      logEmptyText: { type: String, default: '暂无日志' }
    },

    data() {
      return {
        selectedDevice: null,
        logs: [],
        logScrollTop: 0,
        // ⚠️ 连接状态必须是**响应式**的。`$bluetoothManager` 是全局普通对象（非响应式），
        //    若用 computed 直接读它的 getConnectionStatus()，这个 computed 就是「零依赖」——
        //    Vue 会把它**永久缓存**，结果是连上设备后状态卡片再也不出现。
        //    所以改成由 connectionStateChange 事件把状态同步进 data。
        connState: { isConnected: false, name: '', mac: '' },
        _frameHandler: null,
        _connHandler: null
      };
    },

    computed: {
      // 蓝牙引擎解析（唯一入口）：宿主显式传入优先（最准），
      // 否则按当前页面路由兜底（openBrowser 场景/调试助手页）。
      // ⚠️ 绝不能直接读 this.$bluetoothManager —— 组件不继承宿主实例属性，
      //    会落到全局默认的 debug 引擎（串引擎，掌机页连上却用不了）。
      mgr() {
        return this.manager || resolveBluetoothManager();
      },
      isConnected() { return this.connState.isConnected; },
      bleDeviceName() { return this.connState.name; },
      bleDeviceMac() { return this.connState.mac; }
    },

    mounted() {
      // 监听全局广播：记日志 + 把 0xFB 蓝牙重命名结果转给 ble-settings
      // （引擎的 on/off 是按事件存数组，支持多监听，不会挤掉宿主页面的订阅）
      this._frameHandler = (res) => {
        if (!res) return;
        if (res.hexString) this.addLog('RECV', res.hexString);
        const frame = parseFrame(res.hexString);
        if (frame && frame.funcCode === 0xFB && this.$refs.bleSettings) {
          this.$refs.bleSettings.handleRenameResult(frame.data);
        }
      };
      uni.$on('GLOBAL_BLE_DATA_RECEIVED', this._frameHandler);

      // 连接状态：订阅引擎事件 + 首帧同步（引擎在连接/断开各处都会 emit connectionStateChange）
      const bm = this.mgr;
      if (bm) {
        this._connHandler = () => { this.syncConnState(); };
        bm.on('connectionStateChange', this._connHandler);
      }
      this.syncConnState();
    },

    beforeUnmount() {
      if (this._frameHandler) uni.$off('GLOBAL_BLE_DATA_RECEIVED', this._frameHandler);
      const bm = this.mgr;
      if (bm && this._connHandler) bm.off('connectionStateChange', this._connHandler);
    },

    methods: {
      /** 把引擎里的连接状态同步进响应式 data（唯一入口，别在别处直接读引擎给模板用） */
      syncConnState() {
        const bm = this.mgr;
        const st = bm ? bm.getConnectionStatus() : null;
        this.connState = {
          isConnected: !!(st && st.isConnected),
          name: (st && st.connectedDeviceName) || '',
          mac: (st && st.connectedDevice) || ''
        };
      },
      /**
       * 追加一条日志（宿主也可通过 ref 调用）。
       * @param {string} dir 方向/来源：'SEND' | 'RECV' | '系统'
       * @param {string} data 内容
       * @param {boolean} [isError] 是否错误（红色）
       */
      addLog(dir, data, isError) {
        const type = isError ? 'log-err' : (dir === 'SEND' ? 'log-send' : 'log-recv');
        const entry = { time: new Date().toLocaleTimeString(), dir, data, type };
        this.logs = [entry].concat(this.logs).slice(0, MAX_LOGS);
        this.$nextTick(() => { this.logScrollTop = 99999; });
      },

      clearLogs() {
        this.logs = [];
        this.logScrollTop = 0;
      },

      // 点齿轮 → 打开蓝牙设置弹窗
      openSettings() {
        if (this.$refs.bleSettings) this.$refs.bleSettings.openSettings();
      },

      // ==================== 连接 / 断开 ====================

      handleConnectDevice(device) {
        this.selectedDevice = device;
        this.connectToDevice();
      },

      connectToDevice() {
        if (!this.selectedDevice) {
          uni.showToast({ title: '请先选择设备', icon: 'none' });
          return;
        }
        const bm = this.mgr;
        if (!bm) return;

        // 广播「连接中」中间态：引擎里没有这个状态，顶栏胶囊（ble-status-chip）靠它显示橙色
        uni.$emit('BLE_CONNECTION_BUSY', true);

        uni.showLoading({ title: '连接中...' });
        bm.connectToDevice(this.selectedDevice.deviceId)
          .then(() => {
            uni.hideLoading();
            uni.$emit('BLE_CONNECTION_BUSY', false);
            // 把设备名写回引擎：这样顶栏胶囊能显示设备名、本次连接也能被
            // common/ble-session.js 记住（用于下次进页面的静默重连）
            if (typeof bm.setConnectedDeviceInfo === 'function') {
              bm.setConnectedDeviceInfo(this.selectedDevice.deviceId, this.selectedDevice.name || '');
            }
            this.syncConnState();
            this.addLog('系统', `设备连接成功: ${this.selectedDevice.name || this.selectedDevice.deviceId}`);
            uni.showToast({ title: '连接成功', icon: 'success' });
            this.$emit('connect', this.selectedDevice.deviceId);
            if (this.disableApsOnConnect) this._disableApsReporting();
          })
          .catch((error) => {
            uni.hideLoading();
            uni.$emit('BLE_CONNECTION_BUSY', false);
            this.addLog('系统', `连接失败: ${(error && error.message) || error}`, true);
            uni.showToast({ title: '连接失败', icon: 'none' });
            console.error('连接设备失败:', error);
          });
      },

      // 掌机侧历史行为：连接后关闭 APS 业务帧上报。仅当 disableApsOnConnect 为 true 时执行。
      _disableApsReporting() {
        setTimeout(() => {
          const bm = this.mgr;
          if (!bm || !bm.getConnectionStatus().isConnected) return;
          const cmd = [0x55, 0x00, 0x20, 0x00, 0x01, 0x00];
          const cs = bm.calculateChecksum(cmd);
          const hexStr = cmd.concat([cs]).map((b) => b.toString(16).padStart(2, '0')).join(' ').toUpperCase();
          Promise.resolve(bm.sendCommandToDevice(bm.getConnectionStatus().connectedDevice, hexStr)).catch(() => {});
        }, 500);
      },

      disconnectDevice() {
        const bm = this.mgr;
        if (!bm) return;
        const status = bm.getConnectionStatus();
        if (!status.isConnected) {
          uni.showToast({ title: '当前没有连接的设备', icon: 'none' });
          return;
        }
        const deviceName = status.connectedDeviceName || status.connectedDevice;
        Promise.resolve(bm.disconnectDevice()).then(() => {
          clearLastDevice(bm.instanceName);
          this.selectedDevice = null;
          this.syncConnState();
          this.addLog('系统', `已断开与设备 ${deviceName} 的连接`);
          uni.showToast({ title: '已断开连接', icon: 'success' });
          this.$emit('disconnect');
        }).catch((err) => {
          this.syncConnState();
          this.addLog('系统', `断开失败: ${(err && (err.errMsg || err.message)) || err}`, true);
          uni.showToast({ title: '断开失败，请重试', icon: 'none' });
        });
      }
    }
  };
</script>

<style scoped>
  .ble-panel { width: 100%; }

  .bluetooth-window { margin-bottom: 20rpx; }

  /* 已连接状态卡片 */
  .ble-card {
    display: flex;
    justify-content: space-between;
    align-items: center;
    background: #fff;
    border-radius: 24rpx;
    padding: 24rpx;
    margin-bottom: 20rpx;
  }
  .ble-info { flex: 1; margin-left: 16rpx; }
  .ble-name { font-size: 30rpx; font-weight: 600; display: block; }
  .ble-mac { font-size: 22rpx; color: #888; display: block; }
  .settings-icon { font-size: 40rpx; padding: 0 10rpx; }

  /* 日志框 + 断开键（沿用掌机/index 的深色风格） */
  .log-container {
    display: flex;
    flex-direction: row;
    background-color: #121f31;
    border-radius: 10rpx;
    overflow: hidden;
    margin-bottom: 20rpx;
  }
  .log-window {
    flex: 1;
    background-color: #121f31;
    padding: 20rpx;
    display: flex;
    flex-direction: column;
  }
  .log-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 8rpx;
    flex-shrink: 0;
  }
  .log-title { font-size: 22rpx; color: #7f9bb5; }
  .log-clear { font-size: 22rpx; color: #50b0ff; padding: 2rpx 8rpx; }
  .log-content { font-size: 24rpx; font-family: monospace; }
  .log-item { padding: 5rpx 0; border-bottom: 1rpx solid #333; color: #50b0ff; word-break: break-all; }
  .log-send { color: #f39c12; }
  .log-recv { color: #2ecc71; }
  .log-err { color: #e74c3c; }
  .log-empty { font-size: 22rpx; color: #55687d; padding: 10rpx 0; }

  .disconnect-button {
    display: flex;
    justify-content: center;
    align-items: center;
    padding: 0 10rpx;
  }
  .disconnect-button button {
    background-color: #121f31;
    border: 2rpx solid #50b0ff;
    padding: 0;
    border-radius: 50%;
    width: 80rpx;
    height: 80rpx;
    display: flex;
    justify-content: center;
    align-items: center;
    line-height: normal;
  }
  .disconnect-button button::after { border: none; }
  .disconnect-button button:active { opacity: 0.85; }
  .disconnect-icon { width: 40rpx; height: 40rpx; filter: brightness(0) invert(1); }
</style>
