<template>
  <view class="container">
    <!-- 顶部导航栏 -->
    <view class="top-bar">
      <view class="back-btn"><nav-back /></view>
      <text class="title">钳表监测</text>
      <view class="top-bar-placeholder"></view>
    </view>

    <!-- 设备信息 -->
    <view class="device-info-card">
      <view class="device-row">
        <view class="device-name-tag">{{ deviceName || '未连接' }}</view>
        <view class="rssi-tag" :class="{ 'rssi-good': rssiValue > -70 }">
          信号 {{ rssi }}
        </view>
      </view>
      <view class="device-mac" v-if="deviceMac">{{ deviceMac }}</view>
    </view>

    <!-- 实时电流值大字显示 -->
    <view class="current-panel">
      <view class="current-label">实时电流</view>
      <view class="current-display">
        <text class="current-value">{{ currentValue }}</text>
        <text class="current-unit">A</text>
      </view>
      <view class="current-status" :class="{ recording: isRecording }">
        {{ isRecording ? ' 采集中' : ' 停止' }}
      </view>
    </view>

    <!-- Canvas 折线图 -->
    <view class="chart-card">
      <view class="chart-title">历史电流曲线（最近 {{ dataPoints.length }} 个采样点）</view>
      <canvas
        canvas-id="currentChart"
        class="chart-canvas"
        :style="canvasStyle"
        @touchstart="onChartTouch"
      ></canvas>
      <view class="chart-empty" v-if="dataPoints.length === 0">
        <text>暂无数据，开始采集后显示曲线</text>
      </view>
    </view>

    <!-- 控制区 -->
    <view class="control-card">
      <view class="period-row">
        <text class="period-label">采样周期（秒）</text>
        <input
          class="period-input"
          type="digit"
          :value="period"
          @input="onPeriodInput"
        />
      </view>
      <view class="btn-row">
        <button
          class="btn"
          :class="isRecording ? 'btn-stop' : 'btn-start'"
          @click="toggleRecording"
        >
          {{ isRecording ? '停止采集' : '开始采集' }}
        </button>
        <button
          class="btn btn-export"
          :disabled="dataPoints.length === 0"
          @click="exportData"
        >
          导出数据
        </button>
      </view>
    </view>

    <!-- 未连接提示 -->
    <view class="no-connect-tip" v-if="!connected">
      <text class="tip-text">⚠ 未连接设备，请先在掌机页面连接蓝牙</text>
    </view>
  </view>
</template>

<script>
  /**
   * 钳表监测页面（clamp-monitor.vue）
   * 从反窃电分析仪迁移，接入 uni-app + $bluetoothManager 全局通道
   *
   * 协议：功能码 0x73，下行发送 [0x73, config=0x00]，上行回包 data[0]=状态 data[1..3]=BCD电流
   * 数据解析：BCD格式，单位mA，除以1000得A
   */

  import authCheck from '@/common/app-mixin.js';
  import { exportTextToFile } from '@/common/log-export.js';
  import { buildV2Frame } from '@/common/meter-protocol.js';

  export default {
    name: 'ClampMonitor',
    mixins: [authCheck],

    data() {
      return {
        // 连接状态
        connected: false,
        deviceName: '',
        deviceMac: '',
        rssi: '--',
        rssiValue: -100,

        // 电流数据
        currentValue: '0.000',
        currentFloat: 0,

        // 采集控制
        isRecording: false,
        period: 2,
        recordTimer: null,
        rssiTimer: null,

        // 数据点（最多60个）
        dataPoints: [],
        firstPointIgnored: false,

        // Canvas
        canvasStyle: 'width: 100%; height: 400rpx;',
        ctx: null,
      };
    },

    onLoad() {
      this.checkConnection();
      this._globalBleHandler = (res) => {
        console.log('【页面收到广播】clamp-monitor.vue', res.hexString);
        //  修复A: 将RECV数据喂给handheldBM，确保packetLog有RECV条目
        const bm = this.$bluetoothManager;
        if (bm && typeof bm.processReceivedValue === 'function') {
          bm.processReceivedValue(res.value, res.deviceId);
        }
        this.handleGlobalBle(res);
      };
      uni.$on('GLOBAL_BLE_DATA_RECEIVED', this._globalBleHandler);
    },

    onShow() {
      if (this.connected) {
        this.startRssiTimer();
      }
      this.initCanvas();
    },

    onHide() {
      this.stopRssiTimer();
    },

    onUnload() {
      this.stopRecording();
      this.stopRssiTimer();
      if (this._globalBleHandler) {
        uni.$off('GLOBAL_BLE_DATA_RECEIVED', this._globalBleHandler);
      }
    },

    methods: {
      // ================== 返回 ==================
      goBack() {
        uni.navigateBack();
      },

      // ================== 连接检查 ==================
      checkConnection() {
        const bm = this.$bluetoothManager;
        if (!bm) {
          this.connected = false;
          return;
        }
        const status = bm.getConnectionStatus();
        this.connected = status.isConnected;
        if (!this.connected) {
          uni.showModal({
            title: '未连接设备',
            content: '请先在掌机蓝牙页面连接设备',
            confirmText: '返回',
            showCancel: false,
            success: () => uni.navigateBack()
          });
          return;
        }
        this.deviceName = status.connectedDeviceName || '未知设备';
        this.deviceMac = status.connectedDevice || '';
        this.updateRSSI();
        this.startRssiTimer();
      },

      // ================== RSSI 定时器 ==================
      startRssiTimer() {
        this.stopRssiTimer();
        this.rssiTimer = setInterval(() => {
          this.updateRSSI();
        }, 2000);
      },

      stopRssiTimer() {
        if (this.rssiTimer) {
          clearInterval(this.rssiTimer);
          this.rssiTimer = null;
        }
      },

      async updateRSSI() {
        const bm = this.$bluetoothManager;
        if (!bm) return;
        const status = bm.getConnectionStatus();
        if (!status.isConnected || !status.connectedDevice) return;
        try {
          const res = await new Promise((resolve, reject) => {
            uni.getBLEDeviceRSSI({
              deviceId: status.connectedDevice,
              success: resolve,
              fail: reject
            });
          });
          this.rssiValue = res.RSSI;
          this.rssi = `${res.RSSI} dBm`;
        } catch (e) {
          // 静默忽略
        }
      },

      // ================== 全局 BLE 接收 ==================
      handleGlobalBle(res) {
        if (!res || !res.hexString) {
          console.warn('[clamp-monitor分发器] 收到空数据，跳过');
          return;
        }
        console.log('[clamp-monitor分发器] 收到:', res.hexString.substring(0, 50) + '...');
        const hexStr = res.hexString.replace(/\s/g, '').toUpperCase();
        const bytes = [];
        for (let i = 0; i < hexStr.length; i += 2) {
          bytes.push(parseInt(hexStr.substr(i, 2), 16));
        }
        //  修复B: 同时兼容 AA/55 帧头
        if (bytes.length < 5 || (bytes[0] !== 0xAA && bytes[0] !== 0x55)) return;
        const funcCode = bytes[2];
        const dataLen = (bytes[3] << 8) | bytes[4];
        const data = bytes.slice(5, 5 + dataLen);
        if (funcCode === 0x73) {
          this.parseCurrentResponse(data);
        }
      },

      // ================== 解析 0x73 电流响应 ==================
      parseCurrentResponse(data) {
        if (data.length < 4) return;
        const status = data[0];
        if (status !== 0x01) {
          console.warn('[钳表] 电流查询失败，状态码:', status.toString(16));
          return;
        }
        // BCD 格式：data[1..3] 共3字节，表示 mA 值
        const bcd = (data[1] << 16) | (data[2] << 8) | data[3];
        const currentmA = parseInt(bcd.toString(16), 10);
        const currentA = currentmA / 1000;
        this.currentFloat = currentA;
        this.currentValue = currentA.toFixed(3);

        if (!this.isRecording) return;

        // 丢弃第一个为0的点（设备刚响应可能返回0）
        if (!this.firstPointIgnored && currentA === 0) return;
        this.firstPointIgnored = true;

        const now = new Date();
        const timeStr = `${now.getFullYear()}-${now.getMonth()+1}-${now.getDate()} ${now.getHours().toString().padStart(2,'0')}:${now.getMinutes().toString().padStart(2,'0')}:${now.getSeconds().toString().padStart(2,'0')}`;
        let newPoints = [...this.dataPoints, { time: timeStr, current: currentA }];
        if (newPoints.length > 60) newPoints = newPoints.slice(-60);
        this.dataPoints = newPoints;
        this.drawChart(newPoints);
      },

      // ================== 发送读电流命令 ==================
      async sendReadCurrent() {
        const bm = this.$bluetoothManager;
        if (!bm) return;
        const status = bm.getConnectionStatus();
        if (!status.isConnected) {
          this.stopRecording();
          return;
        }
        // 构建 0x73 帧: [55][00][73][00][01][00][CS]
        const frame = buildV2Frame(0x73, [0x00]);
        const hexStr = frame.map(b => b.toString(16).padStart(2,'0').toUpperCase()).join(' ');
        try {
          await bm.sendCommandToDevice(status.connectedDevice, hexStr);
        } catch (e) {
          console.error('[钳表] 发送读电流命令失败', e);
          this.stopRecording();
          uni.showToast({ title: '发送失败，已停止采集', icon: 'none' });
        }
      },

      // ================== 采集控制 ==================
      toggleRecording() {
        const bm = this.$bluetoothManager;
        if (!bm || !bm.getConnectionStatus().isConnected) {
          uni.showToast({ title: '设备未连接', icon: 'none' });
          return;
        }
        if (this.isRecording) {
          this.stopRecording();
        } else {
          this.startRecording();
        }
      },

      startRecording() {
        this.stopRecording();
        this.dataPoints = [];
        this.currentValue = '0.000';
        this.firstPointIgnored = false;
        this.drawChart([]);
        const periodMs = (this.period > 0 ? this.period : 2) * 1000;
        this.recordTimer = setInterval(() => {
          this.sendReadCurrent();
        }, periodMs);
        this.sendReadCurrent();
        this.isRecording = true;
      },

      stopRecording() {
        if (this.recordTimer) {
          clearInterval(this.recordTimer);
          this.recordTimer = null;
        }
        this.isRecording = false;
        if (this.dataPoints.length > 0) {
          uni.showModal({
            title: '采集结束',
            content: `共采集 ${this.dataPoints.length} 个数据点，是否导出？`,
            confirmText: '导出',
            cancelText: '不用了',
            success: (res) => {
              if (res.confirm) this.exportData();
            }
          });
        }
      },

      onPeriodInput(e) {
        let val = parseFloat(e.detail.value);
        if (isNaN(val) || val <= 0) val = 1;
        this.period = val;
        if (this.isRecording) {
          this.stopRecording();
          this.startRecording();
        }
      },

      // ================== 导出数据 ==================
      async exportData() {
        if (this.dataPoints.length === 0) {
          uni.showToast({ title: '无数据可导出', icon: 'none' });
          return;
        }
        const header = `钳表名称,时间,电流(A)\n`;
        const rows = this.dataPoints.map(p =>
          `${this.deviceName},${p.time},${p.current.toFixed(3)}`
        ).join('\n');
        const csvContent = header + rows;
        exportTextToFile(csvContent, null, {
          mode: 'share',
          baseName: '钳表数据',
          ext: 'csv',
          shareSuccessText: '分享成功',
          previewSuccessText: '文件已生成',
          shareFailText: '文件已保存到临时目录',
          clipboardSuccessText: '文件已保存，已复制到剪贴板',
          failText: '导出失败'
        });
      },

      // ================== Canvas 折线图 ==================
      initCanvas() {
        this.ctx = wx.createCanvasContext('currentChart', this.$scope || this);
        this.drawChart(this.dataPoints);
      },

      drawChart(dataPoints) {
        if (!this.ctx) return;
        const query = wx.createSelectorQuery().in(this.$scope || this);
        query.select('.chart-canvas').boundingClientRect(rect => {
          if (!rect || rect.width === 0 || rect.height === 0) {
            setTimeout(() => this.drawChart(dataPoints), 120);
            return;
          }
          const w = rect.width;
          const h = rect.height;
          const ctx = this.ctx;
          ctx.clearRect(0, 0, w, h);

          // 绘图区边距
          const lm = 55, rm = 20, tm = 20, bm = 44;
          const pw = w - lm - rm;
          const ph = h - tm - bm;
          if (pw <= 0 || ph <= 0) return;

          // 背景
          ctx.setFillStyle('#f8f9fa');
          ctx.fillRect(lm, tm, pw, ph);

          // 水平网格线
          ctx.setStrokeStyle('#e0e0e0');
          ctx.setLineWidth(1);
          for (let i = 0; i <= 4; i++) {
            const y = tm + (i / 4) * ph;
            ctx.beginPath();
            ctx.moveTo(lm, y);
            ctx.lineTo(lm + pw, y);
            ctx.stroke();
          }

          // 坐标轴
          ctx.setStrokeStyle('#aaa');
          ctx.setLineWidth(1.5);
          ctx.beginPath();
          ctx.moveTo(lm, tm);
          ctx.lineTo(lm, tm + ph);
          ctx.lineTo(lm + pw, tm + ph);
          ctx.stroke();

          // Y轴标题
          ctx.setFontSize(13);
          ctx.setFillStyle('#666');
          ctx.fillText('A', lm + 4, tm + 14);

          if (dataPoints.length === 0) {
            ctx.draw();
            return;
          }

          // Y轴动态范围
          const currents = dataPoints.map(p => p.current);
          let maxY = Math.max(0.001, ...currents);
          let minY = Math.min(0, ...currents);
          const range = maxY - minY || 0.001;
          const padding = range * 0.1;
          let yMin = Math.max(0, minY - padding);
          let yMax = maxY + padding;
          if (yMax <= yMin) yMax = yMin + 0.001;
          const yRange = yMax - yMin;

          // Y轴刻度
          ctx.setFontSize(11);
          ctx.setFillStyle('#666');
          for (let i = 0; i <= 4; i++) {
            const val = yMin + (i / 4) * yRange;
            const y = tm + ph - (val - yMin) / yRange * ph;
            ctx.fillText(val.toFixed(3), lm - 52, y + 4);
          }

          // X轴刻度（首中尾）
          const total = dataPoints.length;
          if (total >= 1) {
            ctx.fillText('1', lm - 4, tm + ph + 18);
            if (total > 2) {
              const mid = Math.floor(total / 2);
              const xMid = lm + (mid / (total - 1)) * pw;
              ctx.fillText((mid + 1).toString(), xMid - 8, tm + ph + 18);
            }
            if (total > 1) {
              ctx.fillText(total.toString(), lm + pw - 12, tm + ph + 18);
            }
          }

          // 绘制数据曲线
          ctx.beginPath();
          ctx.setStrokeStyle('#2563EB');
          ctx.setLineWidth(2.5);
          const stepX = total > 1 ? pw / (total - 1) : pw;
          for (let i = 0; i < total; i++) {
            const x = lm + (total > 1 ? i * stepX : 0);
            let y = tm + ph - ((dataPoints[i].current - yMin) / yRange) * ph;
            if (isNaN(y)) y = tm + ph / 2;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.stroke();

          // 最新点标记
          if (total > 0) {
            const lastX = lm + (total > 1 ? (total - 1) * stepX : 0);
            const lastCurrent = dataPoints[total - 1].current;
            let lastY = tm + ph - ((lastCurrent - yMin) / yRange) * ph;
            if (isNaN(lastY)) lastY = tm + ph / 2;
            ctx.beginPath();
            ctx.setFillStyle('#e74c3c');
            ctx.arc(lastX, lastY, 5, 0, Math.PI * 2);
            ctx.fill();
          }

          ctx.draw();
        }).exec();
      },

      onChartTouch() {
        // 预留交互接口
      }
    }
  };
</script>

<style scoped>
  .container {
    display: flex;
    flex-direction: column;
    min-height: 100vh;
    background: #f0f2f5;
  }

  /* ---- 顶部导航 ---- */
  .top-bar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 20rpx 24rpx;
    background: linear-gradient(135deg, #2563EB 0%, #1D4ED8 100%);
    height: 100rpx;
    flex-shrink: 0;
  }
  .back-btn {
    font-size: 36rpx;
    color: #fff;
    min-width: 80rpx;
  }
  .title {
    font-size: 34rpx;
    font-weight: bold;
    color: #fff;
    text-align: center;
    flex: 1;
  }
  .top-bar-placeholder {
    min-width: 80rpx;
  }

  /* ---- 设备信息卡片 ---- */
  .device-info-card {
    background: #fff;
    border-radius: 20rpx;
    padding: 20rpx 30rpx;
    margin: 20rpx;
    box-shadow: 0 2px 8px rgba(0,0,0,0.06);
  }
  .device-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  .device-name-tag {
    font-size: 30rpx;
    font-weight: 600;
    color: #2c3e50;
  }
  .rssi-tag {
    font-size: 24rpx;
    color: #e74c3c;
    background: #fff5f5;
    border-radius: 8rpx;
    padding: 4rpx 12rpx;
  }
  .rssi-good {
    color: #27ae60;
    background: #f0fff4;
  }
  .device-mac {
    font-size: 22rpx;
    color: #999;
    margin-top: 6rpx;
    font-family: monospace;
  }

  /* ---- 实时电流大字 ---- */
  .current-panel {
    background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
    border-radius: 24rpx;
    margin: 0 20rpx;
    padding: 30rpx;
    text-align: center;
  }
  .current-label {
    font-size: 26rpx;
    color: rgba(255,255,255,0.8);
    margin-bottom: 12rpx;
  }
  .current-display {
    display: flex;
    justify-content: center;
    align-items: baseline;
  }
  .current-value {
    font-size: 120rpx;
    font-weight: bold;
    color: #fff;
    line-height: 1.1;
  }
  .current-unit {
    font-size: 50rpx;
    color: rgba(255,255,255,0.9);
    margin-left: 12rpx;
  }
  .current-status {
    font-size: 24rpx;
    color: rgba(255,255,255,0.7);
    margin-top: 10rpx;
  }
  .current-status.recording {
    color: #f9ca24;
  }

  /* ---- 折线图卡片 ---- */
  .chart-card {
    background: #fff;
    border-radius: 20rpx;
    margin: 20rpx;
    padding: 20rpx;
    box-shadow: 0 2px 8px rgba(0,0,0,0.06);
  }
  .chart-title {
    font-size: 26rpx;
    color: #666;
    margin-bottom: 12rpx;
  }
  .chart-canvas {
    width: 100%;
    height: 400rpx;
    display: block;
  }
  .chart-empty {
    height: 400rpx;
    display: flex;
    align-items: center;
    justify-content: center;
    color: #bbb;
    font-size: 26rpx;
  }

  /* ---- 控制卡片 ---- */
  .control-card {
    background: #fff;
    border-radius: 20rpx;
    margin: 0 20rpx 20rpx;
    padding: 24rpx 30rpx;
    box-shadow: 0 2px 8px rgba(0,0,0,0.06);
  }
  .period-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 24rpx;
  }
  .period-label {
    font-size: 28rpx;
    color: #2c3e50;
  }
  .period-input {
    width: 150rpx;
    border: 2rpx solid #ddd;
    border-radius: 12rpx;
    padding: 12rpx 16rpx;
    text-align: center;
    font-size: 28rpx;
  }
  .btn-row {
    display: flex;
    gap: 20rpx;
  }
  .btn {
    flex: 1;
    border: none;
    border-radius: 16rpx;
    padding: 24rpx;
    font-size: 28rpx;
    font-weight: 500;
    color: #fff;
    text-align: center;
  }
  .btn-start {
    background: #27ae60;
  }
  .btn-stop {
    background: #e74c3c;
  }
  .btn-export {
    background: #2563EB;
  }
  .btn[disabled] {
    opacity: 0.4;
  }

  /* ---- 未连接提示 ---- */
  .no-connect-tip {
    margin: 20rpx;
    background: #fff3cd;
    border-radius: 16rpx;
    padding: 20rpx;
    text-align: center;
  }
  .tip-text {
    font-size: 26rpx;
    color: #e67e22;
  }
</style>
