<template>
  <view class="container">
    <!-- 状态栏占位（对齐调试宝原生导航栏高度） -->
    <view class="status-bar" :style="{height: (statusBarHeight + 44) + 'px'}"></view>
    <view class="top-bar">
      <view class="back-btn"><nav-back /></view>
      <text class="title">业务帧监控</text>
    </view>

    <scroll-view class="main-content" scroll-y="true">
      <view class="page-content">

      <!-- 卡片1：实时业务报文（列表置顶） -->
      <view class="card">
        <view class="card-title">
          <text class="card-title-text">实时业务报文 ({{ frameList.length }}条)</text>
        </view>
        <scroll-view class="frame-list-scroll" scroll-y="true" :scroll-into-view="scrollToId">
          <view v-if="frameList.length === 0" class="empty-hint">
            <text>暂无数据，点击「开始侦听」后业务帧将实时显示</text>
          </view>
          <view
            v-for="(frame, idx) in frameList"
            :key="frame.id"
            :id="'frame-' + frame.id"
            class="frame-item"
            :class="{ 'row-alt': idx % 2 === 1 }"
          >
            <view class="frame-header">
              <text class="f-seq">[{{ frame.id }}]</text>
              <text class="f-dir" :class="frame.direction === '上行' ? 'dir-up' : 'dir-down'">{{ frame.direction }}</text>
              <text class="f-proto">{{ frame.protocol }}</text>
              <text class="f-time">{{ frame.time }}</text>
            </view>
            <view class="frame-info">
              <text class="f-label">表号:</text>
              <text class="f-addr">{{ frame.meterAddr }}</text>
            </view>
            <view class="frame-info">
              <text class="f-label">NID:</text>
              <text class="f-nid">{{ frame.nid }}</text>
            </view>
            <view class="frame-tei">
              <text class="f-label">原始源TEI:</text><text class="f-val">{{ frame.rawSrcTei }}</text>
              <text class="f-label">原始目TEI:</text><text class="f-val">{{ frame.rawDstTei }}</text>
              <text class="f-label">源TEI:</text><text class="f-val">{{ frame.srcTei }}</text>
              <text class="f-label">目TEI:</text><text class="f-val">{{ frame.dstTei }}</text>
            </view>
            <view class="frame-raw">
              <text class="f-label">原始:</text>
              <text class="f-hex" selectable="true">{{ frame.rawHex }}</text>
            </view>
          </view>
          <view id="frame-bottom"></view>
        </scroll-view>
      </view>

      <!-- 卡片2：侦听控制（4按钮并排一行） -->
      <view class="card">
        <text class="status-text" :class="reporting ? 'status-green' : 'status-gray'">
          {{ reporting ? '侦听中，收到实时业务帧' : '侦听已停止' }}
        </text>
        <view class="btn-row">
          <button class="btn-act btn-start" :disabled="reporting" @click="startListen">开始侦听</button>
          <button class="btn-act btn-stop" :disabled="!reporting" @click="stopListen">停止侦听</button>
          <button class="btn-act btn-clear" @click="clearFrames">清空列表</button>
          <button class="btn-act btn-export" @click="exportTXT">导出</button>
        </view>
      </view>

      </view>
    </scroll-view>
  </view>
</template>

<script>
  import authCheck from '@/common/app-mixin.js';
  import { exportTextToFileSync } from '@/common/log-export.js';

  function hex(bytes) {
    return Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase();
  }
  function hex2(bytes) {
    return ((bytes[1] << 8) | bytes[0]).toString(16).padStart(4, '0').toUpperCase();
  }
  function nowTime() {
    const d = new Date();
    return `${d.getHours().toString().padStart(2,'0')}:${d.getMinutes().toString().padStart(2,'0')}:${d.getSeconds().toString().padStart(2,'0')}`;
  }
  function extractSubFrames(appFrame) {
    const frames = [];
    let i = 0;
    while (i < appFrame.length - 3) {
      if (appFrame[i] !== 0x68) { i++; continue; }
      const endIdx = appFrame.indexOf(0x16, i + 1);
      if (endIdx === -1 || endIdx <= i) { i++; continue; }
      const frame = appFrame.slice(i, endIdx + 1);
      if (frame.length < 5) { i++; continue; }

      let protocol = '?', meterAddr = '---';
      if (frame.length >= 11 && frame[7] === 0x68) {
        protocol = '645';
        meterAddr = Array.from(frame.slice(1, 7)).reverse()
          .map(b => b.toString(16).padStart(2,'0')).join('').toUpperCase();
      } else if (frame.length >= 12) {
        const is698Ctrl = [0x43, 0xC3, 0x03, 0x83, 0x07, 0x87].includes(frame[3]);
        if (is698Ctrl && frame[4] === 0x05 && frame.length >= 11) {
          protocol = '698';
          meterAddr = Array.from(frame.slice(5, 11)).reverse()
            .map(b => b.toString(16).padStart(2,'0')).join('').toUpperCase();
        }
      }
      frames.push({
        protocol, meterAddr,
        hex: hex(frame),
      });
      i = endIdx + 1;
    }
    return frames;
  }

  export default {
    mixins: [authCheck],
    data() {
      return {
        reporting: false,
        frameList: [],
        frameIdSeq: 0,
        scrollToId: '',
        statusBarHeight: 0,
      };
    },

    onLoad() {
      try {
        this.statusBarHeight = uni.getSystemInfoSync().statusBarHeight || 20;
      } catch (e) {
        this.statusBarHeight = 20;
      }
      this._globalBleHandler = (res) => {
        const hexStr = res.hexString?.replace(/\s/g, '').toUpperCase() || '';
        if (!hexStr.startsWith('AA')) return;
        const bytes = [];
        for (let i = 0; i < hexStr.length; i += 2) bytes.push(parseInt(hexStr.substr(i, 2), 16));
        if (bytes.length < 5) return;

        const funcCode = bytes[2];
        const dataLen  = (bytes[3] << 8) | bytes[4];
        const data     = bytes.slice(5, 5 + dataLen);

        if (funcCode === 0x20) { this.handleApsToggleResponse(data); }
        else if (funcCode === 0x50) { this.parseApsFrame(data); }

        const bm2 = this.$bluetoothManager;
        if (bm2 && typeof bm2.processReceivedValue === 'function') {
          bm2.processReceivedValue(res.value, res.deviceId);
        }
      };
      uni.$on('GLOBAL_BLE_DATA_RECEIVED', this._globalBleHandler);
    },

    onUnload() {
      if (this._globalBleHandler) {
        uni.$off('GLOBAL_BLE_DATA_RECEIVED', this._globalBleHandler);
      }
    },

    methods: {
      goBack() { uni.navigateBack(); },

      _getBluetooth() {
        const bm = this.$bluetoothManager;
        if (!bm || !bm.getConnectionStatus().isConnected) {
          uni.showToast({ title: '请先连接蓝牙', icon: 'none' }); return null;
        }
        const did = bm.getConnectionStatus().connectedDevice;
        if (!did) { uni.showToast({ title: '未找到设备ID', icon: 'none' }); return null; }
        return { bm, did };
      },

      // 发送 APS 上报开关指令（0x20）：enable=true 允许 / false 禁止
      _sendApsToggle(enable) {
        const bt = this._getBluetooth();
        if (!bt) return false;
        const dataByte = enable ? 0x01 : 0x00;
        const cmdBytes = [0x55, 0x00, 0x20, 0x00, 0x01, dataByte];
        const cs = bt.bm.calculateChecksum(cmdBytes);
        const fullCmd = [...cmdBytes, cs];
        const hexStr = fullCmd.map(b => b.toString(16).padStart(2, '0')).join(' ').toUpperCase();
        bt.bm.sendCommandToDevice(bt.did, hexStr);
        return true;
      },

      // 开始侦听：下发 0x20 允许上报
      startListen() {
        if (this.reporting) return;
        if (this._sendApsToggle(true) !== false) this.reporting = true;
      },

      // 停止侦听：下发 0x20 禁止上报
      stopListen() {
        if (!this.reporting) return;
        if (this._sendApsToggle(false) !== false) this.reporting = false;
      },

      handleApsToggleResponse(data) {
        if (data.length < 1) return;
        const ack = data[0];
        const msg = ack === 0x01 ? 'APS接收上报: 已允许' : 'APS接收上报: 已禁止';
        uni.showToast({ title: msg, icon: 'none' });
      },

      parseApsFrame(data) {
        if (data.length < 12) return;

        // === V2.0 业务帧头 (12B) ===
        const nid       = hex(data.slice(0, 3));
        const attrByte  = data[3];
        const dirMap    = { 0x00:'上行', 0x01:'下行', 0x02:'保留', 0x03:'未知' };
        const direction = dirMap[attrByte & 0x03] || `0x${(attrByte & 0x03).toString(16)}`;
        const rawSrcTei = hex2(data.slice(4, 6));
        const rawDstTei = hex2(data.slice(6, 8));
        const srcTei    = hex2(data.slice(8, 10));
        const dstTei    = hex2(data.slice(10, 12));

        // === 应用层 ===
        const appFrame = data.slice(12);
        const appHex   = hex(appFrame);

        // 从 698/645 帧提取表号
        let meterAddr = '---', protocol = '?';
        // 扫描 HPLC APDU 中嵌入的 68H 帧
        for (let i = 0; i < appFrame.length - 2; i++) {
          if (appFrame[i] === 0x68 && appFrame[i+7] === 0x68) {
            // 645 帧: 68 [addr6B] 68 ... (双68结构)
            protocol = '645';
            meterAddr = Array.from(appFrame.slice(i+1, i+7))
              .reverse().map(b => b.toString(16).padStart(2,'0')).join('').toUpperCase();
            break;
          } else if (appFrame[i] === 0x68 && i+10 < appFrame.length) {
            const is698Ctrl = [0x43, 0xC3, 0x03, 0x83, 0x07, 0x87].includes(appFrame[i+3]);
            if (is698Ctrl && appFrame[i+4] === 0x05) {
            // 698 帧: 68 L_L L_H 43/C3/03/83/07/87 05 [addr6B逆序] CA
            protocol = '698';
            meterAddr = Array.from(appFrame.slice(i+5, i+11))
              .reverse().map(b => b.toString(16).padStart(2,'0')).join('').toUpperCase();
            break;
            }
          }
        }

        const rawHex = data.map(b => b.toString(16).padStart(2,'0')).join(' ').toUpperCase();

        this.frameIdSeq++;
        this.frameList.push({
          id: this.frameIdSeq,
          nid, direction, protocol, meterAddr,
          rawSrcTei, rawDstTei, srcTei, dstTei,
          rawHex, rawData: data, time: nowTime(),
        });

        this.$nextTick(() => { this.scrollToId = 'frame-bottom'; });
      },

      exportTXT() {
        if (this.frameList.length === 0) { uni.showToast({ title: '无数据可导出', icon: 'none' }); return; }
        const ts = new Date().toISOString().replace(/[:.]/g, '-').substring(0, 19);
        const sep = '='.repeat(60);

        let content = `业务帧监控数据 - ${ts}\n共 ${this.frameList.length} 条\n\n`;

        this.frameList.forEach(f => {
          const rawBytes = f.rawData || [];
          const v2Header = rawBytes.slice(0, 12);
          const appFrame = rawBytes.slice(12);

          content += `${sep}\n`;
          content += `[${f.id}]  ${f.direction} | ${f.protocol} | 表号:${f.meterAddr} | ${f.time}\n`;
          content += `${sep}\n`;
          content += `  NID: ${f.nid}\n`;
          content += `  原始源TEI: ${f.rawSrcTei}    原始目TEI: ${f.rawDstTei}\n`;
          content += `  源TEI:     ${f.srcTei}    目TEI:     ${f.dstTei}\n`;
          content += `  ${'-'.repeat(50)}\n`;
          if (v2Header.length > 0) {
            content += `  V2.0 头: ${hex(v2Header)}\n`;
          }
          if (appFrame.length > 0) {
            content += `  HPLC:    ${hex(appFrame.slice(0, 12))}\n`;
            const subFrames = extractSubFrames(appFrame);
            content += `  内嵌帧 (${subFrames.length}条):\n`;
            subFrames.forEach((sf, i) => {
              content += `    #${(i+1).toString().padStart(2,'0')} | ${sf.protocol} | 表号:${sf.meterAddr} | ${sf.hex}\n`;
            });
          }
          content += '\n';
        });

        // 用同步版：shareFileMessage 必须紧随用户 tap 手势调用，
        // 异步版写完文件再转发会报 "can only be invoked by user TAP gesture"，只弹已保存不弹转发面板
        exportTextToFileSync(content, null, {
          baseName: '业务帧监控',
          ext: 'txt',
          shareSuccessText: '已转发',
          previewSuccessText: '文件已生成',
          shareFailText: '文件已保存，可手动发送',
          failText: '导出失败'
        });
      },

      clearFrames() {
        uni.showModal({
          title: '确认清空',
          content: '确定要清空所有业务帧数据吗？',
          success: (res) => {
            if (res.confirm) { this.frameList = []; this.frameIdSeq = 0; }
          }
        });
      },
    }
  };
</script>

<style scoped>
  .container { display: flex; flex-direction: column; height: 100vh; background-color: #f5f7fa; }
  .status-bar { width: 100%; background: #ffffff; flex-shrink: 0; }
  .top-bar { display: flex; align-items: center; justify-content: center; padding: 20rpx; background: linear-gradient(135deg, #2563EB 0%, #1D4ED8 100%); color: white; height: 88rpx; box-sizing: border-box; position: relative; }
  .back-btn { position: absolute; left: 30rpx; font-size: 40rpx; cursor: pointer; }
  .title { font-size: 36rpx; font-weight: bold; }
  .main-content { flex: 1; }
  .page-content { padding: 20rpx; }

  .card { background: #fff; border-radius: 16rpx; padding: 20rpx; margin-bottom: 20rpx; }
  .card-title { font-size: 32rpx; font-weight: 600; margin-bottom: 20rpx; border-left: 8rpx solid #2563EB; padding-left: 16rpx; }
  .card-title-text { color: #1e293b; }

  /* 侦听控制：4按钮并排一行 */
  .btn-row { display: flex; gap: 12rpx; margin-top: 16rpx; }
  .btn-act { flex: 1; height: 68rpx; line-height: 68rpx; font-size: 24rpx; font-weight: 500; border-radius: 12rpx; border: none; padding: 0; margin: 0; color: #fff; }
  .btn-act::after { border: none; }
  .btn-start { background: #2563EB; }
  .btn-start[disabled] { opacity: 0.45; }
  .btn-stop { background: #FEE2E2; color: #DC2626; }
  .btn-stop[disabled] { opacity: 0.45; }
  .btn-clear { background: #fff; color: #64748b; border: 2rpx solid #e2e8f0; box-sizing: border-box; line-height: 64rpx; }
  .btn-export { background: #EFF6FF; color: #2563EB; }

  .status-text { display: block; text-align: center; font-size: 24rpx; color: #2563EB; }
  .status-green { color: #2ecc71; }
  .status-gray { color: #bdc3c7; }

  /* 固定尺寸报文窗口：未侦听时也是等高空窗口，界面稳定不跳动 */
  .frame-list-scroll { height: 800rpx; }
  .empty-hint { padding: 60rpx 0; text-align: center; font-size: 26rpx; color: #bdc3c7; }

  .frame-item { padding: 16rpx 12rpx; border-bottom: 1rpx solid #eee; }
  .row-alt { background: #fafbfc; }
  .frame-header { display: flex; align-items: center; gap: 12rpx; margin-bottom: 6rpx; }
  .f-seq { font-size: 22rpx; color: #999; min-width: 50rpx; }
  .f-dir { font-size: 22rpx; font-weight: bold; padding: 2rpx 12rpx; border-radius: 8rpx; }
  .dir-up { color: #e74c3c; background: #fdecea; }
  .dir-down { color: #2ecc71; background: #e8f8f0; }
  .f-proto { font-size: 20rpx; color: #fff; background: #2563EB; padding: 2rpx 10rpx; border-radius: 6rpx; }
  .f-time { font-size: 20rpx; color: #999; margin-left: auto; }

  .frame-info { display: flex; flex-wrap: wrap; gap: 6rpx 16rpx; margin-bottom: 4rpx; align-items: baseline; }
  .frame-tei { display: flex; flex-wrap: wrap; gap: 4rpx 12rpx; margin-bottom: 4rpx; align-items: baseline; }
  .f-label { font-size: 22rpx; color: #999; line-height: 40rpx; }
  .f-val { font-size: 22rpx; font-family: monospace; color: #555; line-height: 40rpx; }
  .f-addr { font-size: 24rpx; font-family: monospace; color: #2563EB; }
  .f-nid { font-size: 24rpx; font-family: monospace; color: #e67e22; }

  .frame-raw { display: flex; align-items: flex-start; gap: 8rpx; }
  .f-hex { font-size: 20rpx; font-family: monospace; color: #666; word-break: break-all; flex: 1; }
</style>
