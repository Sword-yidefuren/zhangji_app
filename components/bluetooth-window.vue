<template>
  <view class="bluetooth-window">
    <!-- 顶部标题栏 -->
    <view class="header">
      <text class="title">蓝牙设备列表</text>
      <text class="refresh-hint" v-if="!isRefreshing">下拉刷新</text>
      <text class="refresh-hint refreshing" v-else>刷新中...</text>
    </view>

    <!-- 可下拉刷新的滚动区域 -->
    <scroll-view
      class="scroll-area"
      scroll-y="true"
      refresher-enabled="true"
      :refresher-triggered="isRefreshing"
      refresher-background="#f8f8f8"
      @refresherrefresh="onPullRefresh"
      @refresherrestore="onRefreshRestore"
    >
      <!-- 蓝牙搜索状态 -->
      <view class="search-status">
        <text>{{ searchStatus }}</text>
      </view>

      <!-- 已连接的设备 -->
      <view
        class="connected-devices"
        v-if="connectedDevice"
      >
        <view class="section-title">已连接的设备</view>
        <view
          class="device-item"
          :class="{ selected: selectedDevice && selectedDevice.deviceId === connectedDevice }"
        >
          <view class="device-info">
            <text class="device-name">{{ getConnectedDeviceName() }}</text>
            <text class="device-address">MAC: {{ connectedDevice }}</text>
          </view>
          <view class="connected-indicator">
            <text class="connected-text">已连接</text>
          </view>
        </view>
      </view>

      <!-- 已配对的设备 -->
      <view
        class="paired-devices"
        v-if="pairedDevices.length > 0"
      >
        <view class="section-title">已配对的设备</view>
        <view
          class="device-item"
          v-for="(device, index) in pairedDevices"
          :key="'paired-' + index"
          @click="selectDevice(device)"
          :class="{ selected: selectedDevice && selectedDevice.deviceId === device.deviceId }"
        >
          <view class="device-info">
            <text class="device-name">{{ device.name || '未知设备' }}</text>
            <text class="device-address" v-if="device.realMac">真实地址: {{ device.displayMac }}</text>
            <text class="device-address" v-else>设备ID: {{ device.deviceId }}</text>
          </view>
          <view
            class="connected-indicator"
            v-if="isDeviceConnected(device.deviceId)"
          >
            <text class="connected-text">已连接</text>
          </view>
        </view>
      </view>

      <!-- 蓝牙设备列表 -->
      <view class="devices-list">
        <view class="section-title">可用的设备</view>
        <view
          class="device-item"
          v-for="(device, index) in sortedDevices"
          :key="device.deviceId"
          @click="selectDevice(device)"
          :class="{ selected: selectedDevice && selectedDevice.deviceId === device.deviceId }"
        >
          <view class="device-info">
            <text class="device-name">{{ device.name || '未知设备' }}</text>
            <text class="device-address" v-if="device.realMac">真实地址: {{ device.displayMac }}</text>
            <text class="device-address" v-else>设备ID: {{ device.deviceId }}</text>
            <text class="device-rssi">信号强度: {{ device.RSSI }}dBm</text>
          </view>
          <view
            class="connected-indicator"
            v-if="isDeviceConnected(device.deviceId)"
          >
            <text class="connected-text">已连接</text>
          </view>
        </view>

        <!-- 空状态提示 -->
        <view
          class="empty-state"
          v-if="sortedDevices.length === 0 && searchStatus === '搜索完成'"
        >
          <text>未发现蓝牙设备</text>
        </view>
      </view>
    </scroll-view>

    <!-- 底部操作按钮 -->
    <view class="bottom-actions">
      <button
        class="connect-btn"
        @click="scanAndConnect"
      >
        <image
          class="btn-icon"
          src="/static/scan.png"
        ></image>
        <text class="btn-text">扫码连接</text>
      </button>
      <button
        class="connect-btn"
        @click="connectToDevice"
      >
        <image
          class="btn-icon"
          src="/static/Connect.png"
        ></image>
        <text class="btn-text">连接设备</text>
      </button>
    </view>
  </view>
</template>

<script>
  import BluetoothScanner from '../api/bluetooth-scanner.js';
  // 引擎解析器：与宿主页面/ble-connect-panel 同一套规则（按当前路由分流三引擎），
  // 避免直接读 this.$bluetoothManager 落到 debug 引擎（串引擎）
  import { resolveBluetoothManager } from '@/common/bluetooth-context.js';

  export default {
    name: 'BluetoothWindow',

    props: {
      // 蓝牙引擎实例。由宿主（ble-connect-panel）显式传入。
      // ⚠️ 本项目三引擎按页面路由分流（common/auth-check.js），而组件不继承宿主的实例属性，
      //    直接读 this.$bluetoothManager 会落到全局默认值（debug 引擎）→ 串引擎。
      manager: { type: Object, default: null }
    },

    data() {
      return {
        devices: [],
        pairedDevices: [], // 已配对的设备列表
        connectedDevice: null, // 当前连接的设备
        searchStatus: '正在搜索...',
        isSearching: false,
        foundDeviceIds: new Set(),
        macToUuidMap: {},
        uuidToMacMap: {},
        selectedDevice: null, // 选中的设备
        manualDeviceName: '', // 手动输入的设备名称
        manualConnectedDevice: null, // 手动连接的设备
        isRefreshing: false, // 下拉刷新中
      };
    },

    computed: {
      sortedDevices() {
        return [...this.devices].sort((a, b) => (b.RSSI ?? -999) - (a.RSSI ?? -999));
      }
    },

    mounted() {
      // 组件挂载时开始搜索蓝牙设备
      this.initBluetooth();

      // 监听蓝牙连接状态变化
      // 取引擎顺序：宿主显式传入（最准）> 按路由解析 > 全局兜底
      this.bluetoothManager = this.manager || resolveBluetoothManager() || this.$bluetoothManager || (getApp() && getApp().globalData && getApp().globalData.bluetoothManager) || null;
      this.updateConnectionStatus();

      // 定期更新连接状态
      this.connectionStatusInterval = setInterval(() => {
        this.updateConnectionStatus();
      }, 3000);
    },

    beforeUnmount() {
      if (this.connectionStatusInterval) { clearInterval(this.connectionStatusInterval); }
      if (this._renderTimer) { clearInterval(this._renderTimer); this._renderTimer = null; }
      this.manualConnectedDevice = null;
    },

    methods: {
      // 下拉刷新触发
      onPullRefresh() {
        if (this.isRefreshing) return;
        this.isRefreshing = true;
        console.log('下拉刷新：重新搜索蓝牙设备');
        // 更新连接状态
        this.updateConnectionStatus();
        // 重新搜索
        this.searchBluetoothDevices();
        // 2.5秒后自动停止刷新动画（搜索过程异步，给个合理时间）
        setTimeout(() => {
          this.isRefreshing = false;
        }, 2500);
      },

      // 下拉刷新松开恢复
      onRefreshRestore() {
        this.isRefreshing = false;
      },

      // 初始化蓝牙适配器
      initBluetooth() {
        // 检查设备是否支持蓝牙
        if (!uni.openBluetoothAdapter) {
          this.searchStatus = '设备不支持蓝牙';
          return;
        }

        uni.openBluetoothAdapter({
          success: () => {
            console.log('蓝牙适配器初始化成功');
            this.searchStatus = '正在搜索...';
            this.searchBluetoothDevices();
            this.onBluetoothDeviceFound();
          },
          fail: err => {
            console.error('蓝牙适配器初始化失败', err);
            // 隐私 API 管控拦截（errno 1025 / errMsg 含 privacy）：
            // 主动拉起隐私授权弹窗，同意后重试一次
            const isPrivacy = err && (err.errno === 1025 || /privacy/i.test(err.errMsg || ''));
            if (isPrivacy && typeof uni.requirePrivacyAuthorize === 'function' && !this._privacyRetried) {
              this._privacyRetried = true;
              uni.requirePrivacyAuthorize({
                success: () => {
                  console.log('隐私授权成功，重试蓝牙初始化');
                  this._privacyRetried = false;
                  this.initBluetooth();
                },
                fail: () => {
                  this._privacyRetried = false;
                  this.searchStatus = '需同意隐私协议';
                  uni.showModal({
                    title: '蓝牙不可用',
                    content: '蓝牙属微信隐私接口，需先同意《用户隐私保护指引》。请下拉刷新重试；若仍失败，请检查小程序后台是否已声明蓝牙隐私用途。',
                    showCancel: false,
                  });
                },
              });
              return;
            }
            this.searchStatus = '蓝牙初始化失败';
          },
        });
      },

      // 搜索蓝牙设备（守卫：适配器未初始化时先初始化，避免 10000 连锁失败）
      searchBluetoothDevices() {
        uni.getBluetoothAdapterState({
          success: () => this._startDiscovery(),
          fail: () => {
            // 适配器未 open：走初始化，成功后 initBluetooth 内部会再次触发搜索
            this.initBluetooth();
          },
        });
      },

      _startDiscovery() {
        this.devices = [];
        this.foundDeviceIds = new Set();
        this._tempDeviceMap = {};
        this.searchStatus = '正在搜索...';

        if (this.isSearching) {
          this.stopSearchBluetoothDevices();
        }
        if (this._renderTimer) { clearInterval(this._renderTimer); this._renderTimer = null; }
        const _mergeDevices = () => {
          const tempArray = Object.values(this._tempDeviceMap);
          if (tempArray.length === 0) return;
          tempArray.forEach(device => {
            if (this.foundDeviceIds.has(device.deviceId)) {
              const idx = this.devices.findIndex(d => d.deviceId === device.deviceId);
              if (idx !== -1) {
                const oldName = this.devices[idx].name;
                this.devices.splice(idx, 1, {
                  ...device,
                  name: oldName || device.name,
                  localName: oldName || device.localName
                });
              }
            } else {
              if (device.name || device.localName) {
                this.devices.push(device);
                this.foundDeviceIds.add(device.deviceId);
                if (this.bluetoothManager) {
                  this.bluetoothManager.deviceInfoMap.set(device.deviceId, {
                    deviceId: device.deviceId,
                    name: device.name || device.localName || '未知设备',
                  });
                }
              }
            }
          });
          this._tempDeviceMap = {};
        };
        _mergeDevices();
        let _fastRounds = 3;
        this._renderTimer = setInterval(() => {
          _mergeDevices();
          if (--_fastRounds <= 0) {
            clearInterval(this._renderTimer);
            this._renderTimer = setInterval(_mergeDevices, 15000);
          }
        }, 500);

        const searchOptions = {
          services: [],
          allowDuplicatesKey: true,
          interval: 100,
          success: () => {
            console.log('开始搜索蓝牙设备');
            this.isSearching = true;
          },
          fail: err => {
            console.error('搜索蓝牙设备失败', err);
            this.searchStatus = '搜索失败';
            this.isSearching = false;
          },
        };
        uni.startBluetoothDevicesDiscovery(searchOptions);
      },

      // 停止搜索蓝牙设备
      stopSearchBluetoothDevices() {
        if (this._renderTimer) { clearInterval(this._renderTimer); this._renderTimer = null; }
        if (!this.isSearching) {
          return;
        }

        uni.stopBluetoothDevicesDiscovery({
          success: () => {
            console.log('停止搜索蓝牙设备');
            this.isSearching = false;
            this.searchStatus = '搜索完成';
          },
          fail: err => {
            console.error('停止搜索失败', err);
          },
        });
      },

      // 监听发现新设备
      onBluetoothDeviceFound() {
        uni.onBluetoothDeviceFound(res => {
          const devices = res.devices || [];
          devices.forEach(device => {
            if (!device.deviceId) return;
            let realMac = null;
            if (device.advertisData && device.advertisData.byteLength >= 8) {
              const raw = new Uint8Array(device.advertisData);
              let macOffset = -1;
              for (let i = 6; i < raw.length - 1; i++) {
                if (raw[i] === 0x55 && (raw[i+1] === 0xE4 || raw[i+1] === 0x53)) {
                  macOffset = i - 6;
                  break;
                }
              }
              if (macOffset !== -1) {
                realMac = Array.from(raw.slice(macOffset, macOffset + 6))
                  .map(b => b.toString(16).padStart(2,'0')).join('').toUpperCase();
                device.realMac = realMac;
                device.displayMac = realMac.match(/.{2}/g).join(':');
                this.macToUuidMap[realMac] = device.deviceId;
                this.uuidToMacMap[device.deviceId] = realMac;
                if (this.bluetoothManager) {
                  if (!this.bluetoothManager.macToUuidMap) this.bluetoothManager.macToUuidMap = {};
                  if (!this.bluetoothManager.uuidToMacMap) this.bluetoothManager.uuidToMacMap = {};
                  this.bluetoothManager.macToUuidMap[realMac] = device.deviceId;
                  this.bluetoothManager.uuidToMacMap[device.deviceId] = realMac;
                }
              }
            }
            if (realMac && !device.name && !device.localName) {
              device.name = '载波电表_' + realMac.slice(-4);
              device.localName = device.name;
            }
            if (this.connectedDevice && this.connectedDevice === device.deviceId) return;
            if (this._tempDeviceMap[device.deviceId]) {
              const oldRssi = this._tempDeviceMap[device.deviceId].RSSI;
              device = { ...device, RSSI: Math.round(device.RSSI * 0.4 + oldRssi * 0.6) };
            }
            this._tempDeviceMap[device.deviceId] = device;
          });
        });
      },

      // 选择设备
      selectDevice(device) {
        this.selectedDevice = device;
        // 通过事件将选中的设备传递给父组件
        this.$emit('device-selected', device);
      },

      // 连接设备
      async connectToDevice() {
        if (!this.selectedDevice) {
          uni.showToast({
            title: '请先选择一个设备',
            icon: 'none',
          });
          return;
        }

        // 通过事件通知父组件连接设备
        this.$emit('connect-device', this.selectedDevice);
      },

      // 扫码连接设备
      async scanAndConnect() {
        try {
          uni.showLoading({
            title: '正在扫描二维码...',
          });

          // 调用扫码连接功能
          const result = await BluetoothScanner.scanAndConnect();

          uni.hideLoading();

          uni.showToast({
            title: '连接成功',
            icon: 'success',
          });

          // 更新连接状态
          this.connectedDevice = result.deviceId;
          this.$emit('device-connected', result.deviceId);

          // 将扫码连接的设备添加到设备列表中（如果不存在）
          const deviceExists = this.devices.some(device => device.deviceId === result.deviceId);
          if (!deviceExists) {
            const newDevice = {
              deviceId: result.deviceId,
              name: '扫码连接设备',
            };
            this.devices.push(newDevice);
          }

          // 选中连接的设备
          this.selectedDevice = {
            deviceId: result.deviceId,
            name: '扫码连接设备',
          };

          // 触发设备选择事件
          this.$emit('device-selected', this.selectedDevice);
        } catch (error) {
          uni.hideLoading();

          uni.showModal({
            title: '连接失败',
            content: error.message,
            showCancel: false,
          });
        }
      },

      // 手动输入MAC地址连接设备
      async manualConnectToDevice() {
        if (!this.manualDeviceName) {
          uni.showToast({
            title: '请输入设备名称',
            icon: 'none',
          });
          return;
        }

        try {
          uni.showLoading({
            title: '正在连接...',
          });

          let result;

          result = await BluetoothScanner.connectToDeviceByName(this.manualDeviceName);

          uni.hideLoading();
          this.closeManualConnectModal();

          uni.showToast({
            title: '连接成功',
            icon: 'success',
          });

          // 更新连接状态
          this.connectedDevice = result.deviceId || result.deviceName;

          // 将手动连接的设备添加到设备列表中
          const manualDevice = {
            deviceId: result.deviceId || result.deviceName,
            name: this.manualDeviceName || '手动连接设备',
          };

          // 检查设备是否已经在列表中
          const deviceExists = this.devices.some(
            device => device.deviceId === (result.deviceId || result.deviceName)
          );
          if (!deviceExists) {
            this.devices.push(manualDevice);
          }

          this.$emit('device-connected', result.deviceId || result.deviceName);
        } catch (error) {
          uni.hideLoading();

          uni.showModal({
            title: '连接失败',
            content: error.message,
            showCancel: false,
          });
        }
      },

      // 更新已配对设备列表
      updatePairedDevices() {
        // 清空已配对设备列表
        this.pairedDevices = [];

        // 如果有已连接的设备，将其添加到已配对设备列表中
        if (this.connectedDevice) {
          // 检查是否已经在列表中
          const isExists = this.pairedDevices.some(
            device => device.deviceId === this.connectedDevice.deviceId
          );
          if (!isExists) {
            this.pairedDevices.push(this.connectedDevice);
          }
        }

        console.log('更新已配对设备列表:', this.pairedDevices);
      },

      // 更新连接状态
      updateConnectionStatus() {
        if (this.bluetoothManager) {
          const connectionStatus = this.bluetoothManager.getConnectionStatus();
          this.connectedDevice = connectionStatus.connectedDevice;

          // 如果有手动连接的设备，也检查其连接状态
          if (this.manualDeviceName && connectionStatus.connectedDevice === this.manualDeviceName) {
            this.connectedDevice = this.manualDeviceName;
          }
        }
      },

      // 检查设备是否已连接
      isDeviceConnected(deviceId) {
        return this.connectedDevice && this.connectedDevice === deviceId;
      },

      // 获取已连接设备的名称
      getConnectedDeviceName() {
        // 先在devices列表中查找
        const deviceInList = this.devices.find(device => device.deviceId === this.connectedDevice);
        if (deviceInList) {
          return deviceInList.name || '未知设备';
        }

        // 再在pairedDevices列表中查找
        const deviceInPaired = this.pairedDevices.find(
          device => device.deviceId === this.connectedDevice
        );
        if (deviceInPaired) {
          return deviceInPaired.name || '未知设备';
        }

        // 如果没找到，返回默认名称
        return '已连接设备';
      },

      // 页面卸载前清理手动连接设备信息
      // (已合并到上方统一的 beforeUnmount 中)
    },
  };
</script>

<style scoped>
  .bluetooth-window {
    width: 100%;
    max-width: 600px;
    min-width: 300px;
    /* 确保最小宽度 */
    border: 1px solid #eee;
    border-radius: 20rpx;
    margin-bottom: 20rpx;
    display: flex;
    flex-direction: column;
    box-shadow: 0 4rpx 12rpx rgba(0, 0, 0, 0.1);
    overflow: hidden;
    position: relative;
  }

  /* 设置蓝牙窗口的高度为固定值 */
  .bluetooth-window {
    height: 800rpx;
    /* 根据实际需要调整高度 */
  }

  /* 顶部标题栏样式 */
  .header {
    background: linear-gradient(135deg, #3498db 0%, #2980b9 100%);
    height: 44px;
    display: flex;
    justify-content: center;
    align-items: center;
    color: white;
    position: relative;
    border-top-left-radius: 20rpx;
    border-top-right-radius: 20rpx;
  }

  .refresh-hint {
    position: absolute;
    right: 20rpx;
    font-size: 20rpx;
    color: rgba(255, 255, 255, 0.75);
  }

  .refresh-hint.refreshing {
    color: #fff;
  }

  /* 可滚动区域（包含设备列表，支持下拉刷新）*/
  .scroll-area {
    flex: 1;
    overflow: hidden;
  }

  .title {
    font-size: 18px;
    font-weight: bold;
  }

  /* 搜索状态样式 */
  .search-status {
    padding: 15rpx 20rpx;
    background-color: #f8f8f8;
    border-bottom: 1px solid #eeeeee;
    display: flex;
    justify-content: space-between;
    align-items: center;
  }

  /* 区域标题样式 */
  .section-title {
    padding: 10rpx 20rpx;
    font-weight: bold;
    background-color: #f0f0f0;
    color: #333;
  }

  /* 已连接设备样式 */
  .connected-devices {
    border-bottom: 1px solid #eeeeee;
  }

  /* 已配对设备样式 */
  .paired-devices {
    border-bottom: 1px solid #eeeeee;
  }

  /* 设备列表样式 */
  .devices-list {
    flex: 1;
    overflow-y: auto;
    /* 允许内容滚动 */
    padding: 10rpx;
  }

  .device-item {
    background-color: #ffffff;
    padding: 20rpx;
    margin-bottom: 10rpx;
    border-radius: 12rpx;
    box-shadow: 0 2rpx 8rpx rgba(0, 0, 0, 0.1);
    display: flex;
    justify-content: space-between;
    align-items: center;
  }

  .device-item.selected {
    background-color: #e3f2fd;
    border: 2rpx solid #2196f3;
  }

  .device-info {
    flex: 1;
  }

  .device-name {
    font-size: 32rpx;
    font-weight: bold;
    color: #333333;
    margin-bottom: 10rpx;
    display: block;
  }

  .device-address,
  .device-rssi {
    font-size: 24rpx;
    color: #888888;
    margin-bottom: 6rpx;
    display: block;
  }

  .connected-indicator {
    background-color: #4caf50;
    color: white;
    padding: 4rpx 12rpx;
    border-radius: 20rpx;
    font-size: 20rpx;
    white-space: nowrap;
  }

  .connected-text {
    font-weight: bold;
  }

  /* 空状态样式 */
  .empty-state {
    display: flex;
    justify-content: center;
    align-items: center;
    height: 200rpx;
    color: #888888;
  }

  /* 底部操作按钮 */
  .bottom-actions {
    padding: 20rpx;
    border-top: 1rpx solid #eeeeee;
    display: flex;
    gap: 20rpx;
  }

  .refresh-btn,
  .connect-btn {
    flex: 1;
    height: 80rpx;
    font-size: 28rpx;
    border-radius: 12rpx;
    border: none;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .refresh-btn {
    background: linear-gradient(135deg, #3498db 0%, #2980b9 100%);
    color: white;
  }

  .connect-btn {
    background: linear-gradient(135deg, #27ae60 0%, #219653 100%);
    color: white;
  }

  .connect-btn:disabled {
    background: #cccccc;
    color: #666666;
  }

  .btn-icon {
    width: 32rpx;
    height: 32rpx;
    margin-right: 10rpx;
  }

  .btn-text {
    font-size: 28rpx;
  }

  /* 弹窗样式 */
  .modal {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    bottom: 0;
    background-color: rgba(0, 0, 0, 0.5);
    display: flex;
    justify-content: center;
    align-items: center;
    z-index: 1000;
  }

  .modal-content {
    background-color: white;
    border-radius: 20rpx;
    width: 80%;
    max-width: 500px;
    height: 350rpx;
  }

  .modal-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 20rpx;
    border-bottom: 1rpx solid #eee;
  }

  .modal-title {
    font-size: 32rpx;
    font-weight: bold;
  }

  .modal-close {
    background: none;
    border: none;
    font-size: 36rpx;
    color: #999;
    padding: 0;
    width: 40rpx;
    height: 40rpx;
  }

  .modal-body {
    padding: 20rpx;
  }

  .mac-input {
    width: 100%;
    padding: 30rpx;
    border: 1rpx solid #ddd;
    border-radius: 10rpx;
    font-size: 28rpx;
    box-sizing: border-box;
    height: 90rpx;
  }

  .modal-footer {
    display: flex;
    padding: 10rpx;
    padding-top: 20px;
    border-top: 1rpx solid #eee;
    gap: 20rpx;
  }

  .modal-btn {
    flex: 1;
    height: 80rpx;
    font-size: 28rpx;
    border-radius: 12rpx;
    border: none;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .cancel-btn {
    background-color: #f0f0f0;
    color: #333;
  }

  .confirm-btn {
    background: linear-gradient(135deg, #27ae60 0%, #219653 100%);
    color: white;
  }

  /* 圆形按钮样式 */
  .circle-button {
    position: absolute;
    right: 20rpx;
    width: 50rpx;
    height: 50rpx;
    border-radius: 50%;
    background-color: white;
    border: none;
    display: flex;
    justify-content: center;
    align-items: center;
    box-shadow: 0 2rpx 8rpx rgba(0, 0, 0, 0.1);
    transform: translateY(-50%);
  }

  .plus-icon {
    font-size: 45rpx;
    color: #3498db;
    font-weight: bold;
    font-weight: bold;
    /* 加粗 */
  }
</style>
