<template>
  <view class="container">
    <!-- 状态栏占位（对齐调试宝原生导航栏高度） -->
    <view class="status-bar" :style="{height: (statusBarHeight + 44) + 'px'}"></view>
    <view class="top-bar">
      <view class="back-btn"><nav-back /></view>
      <text class="title">移动集中器</text>
    </view>

    <scroll-view class="main-content" scroll-y="true">
      <view class="page-content">
      <text class="cco-status" v-if="ccoStatus !== 'ready'" :style="{color: ccoStatus === 'failed' ? '#e74c3c' : '#f39c12'}">{{ ccoStatusText }}</text>
      <!-- ===== 区域一：指令发送 ===== -->
      <view class="card">
        <view class="card-title">
          <text class="card-title-text">指令发送</text>
        </view>
        <view class="btn-grid">
          <button v-for="(cfg, key) in CMD_CONFIG" :key="key" class="btn-cmd" @click="sendCmd(key)">
            {{ cfg.label }}
          </button>
        </view>
      </view>

      <!-- ===== 区域二：结果展示 ===== -->
      <view class="card">
        <view class="card-title">
          <text class="card-title-text">{{ resultView.title || '结果展示' }}</text>
          <button class="btn-export" style="margin-left:auto" @click="exportResult" v-if="resultView.nodes.length">导出全部</button>
          <text class="pagination-progress" v-if="paginationProgress" style="margin-left:auto;">{{ paginationProgress }}</text>
        </view>
        <view class="result-box" v-if="resultView.fn === 0">
          <text class="result-placeholder">等待发送指令...</text>
        </view>
        <view class="result-box" v-else>
          <!-- 统计区 -->
          <view class="stats-row" v-for="(val, key) in resultView.stats" :key="key">
            <text class="stats-key">{{ key }}</text>
            <text class="stats-val">{{ val }}</text>
          </view>
          <!-- 表格 -->
          <scroll-view class="result-table-scroll" scroll-y="true" v-if="resultView.headers.length">
            <view class="rth-row">
              <text v-for="h in resultView.headers" :key="h" class="rth">{{ h }}</text>
            </view>
            <view v-for="(n, i) in resultView.nodes" :key="i" class="rtr-row" :class="{ 'rtr-alt': i%2===1 }">
              <text v-for="(h, j) in resultView.headers" :key="j" class="rtd">{{ formatCell(n, h) }}</text>
            </view>
          </scroll-view>
          <!-- 无表格时的原始数据 -->
          <text v-if="resultView.raw" class="result-text" selectable="true">{{ resultView.raw }}</text>
        </view>
      </view>

      <!-- ===== 一键清除档案 ===== -->
      <view class="card">
        <view class="card-title">
          <text class="card-title-text">一键清除档案信息</text>
        </view>
        <button class="btn-cmd" @click="clearAllArchives">一键清除档案</button>
      </view>

      <!-- ===== 添加载波从节点 ===== -->
      <view class="card">
        <view class="card-title">
          <text class="card-title-text">添加载波从节点</text>
        </view>
        <button class="btn-cmd" :disabled="uploadRunning" @click="handleUploadExcel">
          {{ uploadRunning ? '上传中...' : '上传txt' }}
        </button>
        <view class="upload-progress" v-if="uploadRunning">
          <text class="progress-text">{{ uploadMsg }}</text>
          <text class="progress-text">{{ uploadProgress }}</text>
          <view class="progress-bar">
            <view class="progress-fill" :style="{ width: uploadPercent + '%' }"></view>
          </view>
          <text class="progress-text" style="margin-top:8rpx;">成功 {{ uploadSuccess }}，失败 {{ uploadFail }}</text>
        </view>
        <!-- ===== 失败列表 ===== -->
        <view class="failed-card" v-if="!uploadRunning && failedNodesList.length > 0">
          <view class="card-title" style="margin-top:12rpx;">
            <text class="card-title-text" style="font-size:24rpx;">上传失败列表 ({{ failedNodesList.length }}个)</text>
          </view>
          <view class="failed-item" v-for="(f, idx) in failedNodesList" :key="idx">
            <text class="failed-mac">{{ f.mac }}</text>
            <text class="failed-reason">{{ f.reason }}</text>
          </view>
          <button class="btn-cmd" style="margin-top:12rpx;" @click="retryFailedNodes">一键重新上传失败电表</button>
        </view>
      </view>

      <!-- ===== 区域三：抓包日志（复用公共组件 packet-log） ===== -->
      <packet-log :manager="$bluetoothManager" />
      </view>
    </scroll-view>
  </view>
</template>

<script>
  import authCheck from '@/common/app-mixin.js';
  import * as XLSX from '../../common/xlsx.mini.js';
  import PacketLog from '@/components/packet-log.vue';
  import { exportTextToFile } from '@/common/log-export.js';

  // 指令字典：55 02 03 [LenH LenL] [data...] [CS]
  const CMD_CONFIG = {
    readModuleId: { label: '读模块ID',   fn: 7,   startIdx: 1, count: 10 },
    readChipId:   { label: '读芯片ID',   fn: 112, startIdx: 1, count: 10 },
    readVersion:  { label: '读版本号',   fn: 104, startIdx: 1, count: 10 },
    queryTopology:{ label: '查拓扑',     fn: 21,  startIdx: 1, count: 10 },
  };

  const ROLE_MAP = { 0x0: '无效', 0x1: 'STA', 0x2: 'PCO', 0x4: 'CCO' };

  export default {
    components: { PacketLog },
    mixins: [authCheck],
    data() {
      return {
        CMD_CONFIG,
        resultView: { fn: 0, title: '', stats: {}, headers: [], nodes: [] },
        reportSeq: 0,
        _a4Sent: false,
        paginationProgress: '',

        //  添加载波从节点 
        failedNodesList: [],

        //  CCO 检测 
        ccoStatus: 'idle',
        ccoBaudType: 0,
        ccoStatusText: '',
        _ccoPollTimer: null,

        //  添加载波从节点 
        uploadRunning: false,
        uploadMsg: '',
        uploadProgress: '',
        uploadPercent: 0,
        uploadSuccess: 0,
        uploadFail: 0,
        _addNodeSeq: 0,
        _globalBleHandler: null,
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
        const bm2 = this.$bluetoothManager;
        if (bm2 && typeof bm2.processReceivedValue === 'function') {
          bm2.processReceivedValue(res.value, res.deviceId);
        }
        const hexStr = res.hexString?.replace(/\s/g, '').toUpperCase() || '';
        if (!hexStr.startsWith('AA')) return;
        const bytes = [];
        for (let i = 0; i < hexStr.length; i += 2) bytes.push(parseInt(hexStr.substr(i, 2), 16));
        if (bytes.length < 5) return;
        const funcCode = bytes[2];
        const dataLen  = (bytes[3] << 8) | bytes[4];
        // 仅处理 CCO 检测回包
        if (bytes[1] === 0x00 && funcCode === 0x63) { this.handle63Response(bytes.slice(5, 5 + dataLen)); return; }
        if (bytes[1] === 0x00 && funcCode === 0x64) { this.handle64Response(bytes.slice(5, 5 + dataLen)); return; }
        //  0x02/0x04 回包不再全局路由 → 由各按钮 Promise 接管
      };
      uni.$on('GLOBAL_BLE_DATA_RECEIVED', this._globalBleHandler);
      this.startCcoDetection();
    },

    onUnload() {
      if (this._ccoPollTimer) { clearInterval(this._ccoPollTimer); this._ccoPollTimer = null; }
      if (this._globalBleHandler) {
        uni.$off('GLOBAL_BLE_DATA_RECEIVED', this._globalBleHandler);
      }
    },

    methods: {
      goBack() { uni.navigateBack(); },
      le16(data, off) { return data[off] | (data[off+1] << 8); },

      // ==================== 发送指令 ====================
      checkConnection() {
        const bm = this.$bluetoothManager;
        if (!bm || !bm.getConnectionStatus().isConnected) { uni.showToast({title:'请先连接蓝牙',icon:'none'}); return false; }
        if (this.ccoStatus !== 'ready') { uni.showToast({title:this.ccoStatusText||'CCO 未就绪',icon:'none'}); return false; }
        return true;
      },

      sendA4HandshakeAndWait(timeoutMs = 3000) {
        const hex = '55 02 A4 00 01 01 02';
        const bm = this.$bluetoothManager;
        const st = bm.getConnectionStatus();
        bm.sendCommandToDevice(st.connectedDevice, hex);
        return new Promise((resolve) => {
          let timer = null;
          const handler = (res) => {
            const hs = res.hexString?.replace(/\s/g,'').toUpperCase() || '';
            if (hs.startsWith('AA02A4')) {
              clearTimeout(timer);
              uni.$off('GLOBAL_BLE_DATA_RECEIVED', handler);
              resolve(true);
            }
          };
          timer = setTimeout(() => {
            uni.$off('GLOBAL_BLE_DATA_RECEIVED', handler);
            resolve(false);
          }, timeoutMs);
          uni.$on('GLOBAL_BLE_DATA_RECEIVED', handler);
        });
      },

      // ==================== CCO 检测 ====================
      startCcoDetection() {
        this.ccoStatus = 'detecting'; this.ccoStatusText = '正在检测 CCO...';
        const cmd = [0x55,0x00,0x63,0x00,0x01,0x00];
        const cs = this.$bluetoothManager.calculateChecksum(cmd);
        const hex = [...cmd, cs].map(b => b.toString(16).padStart(2,'0')).join(' ').toUpperCase();
        const bm = this.$bluetoothManager;
        const st = bm.getConnectionStatus();
        if (st.connectedDevice) bm.sendCommandToDevice(st.connectedDevice, hex);
      },

      handle63Response(data) {
        if (!data || data.length < 1) return;
        if (data[0] === 0x00) {
          this.ccoStatus = 'querying'; this.ccoStatusText = '正在查询 CCO 结果...';
          if (this._ccoPollTimer) clearInterval(this._ccoPollTimer);
          this._ccoPollTimer = setInterval(() => {
            const cmd = [0x55,0x00,0x64,0x00,0x01,0x00];
            const cs = this.$bluetoothManager.calculateChecksum(cmd);
            const hex = [...cmd, cs].map(b => b.toString(16).padStart(2,'0')).join(' ').toUpperCase();
            const bm = this.$bluetoothManager;
            const st = bm.getConnectionStatus();
            if (st.connectedDevice) bm.sendCommandToDevice(st.connectedDevice, hex);
          }, 1000);
        }
      },

      handle64Response(data) {
        if (!data || data.length < 3) return;
        const valid = data[0], isCco = data[1], baud = data[2];
        // 数据无效 → 继续轮询，不做处理
        if (valid !== 0x01) return;
        // 数据有效 → 停止轮询 → 判定
        if (this._ccoPollTimer) { clearInterval(this._ccoPollTimer); this._ccoPollTimer = null; }
        if (isCco !== 0x01) {
          this.ccoStatus = 'failed'; this.ccoStatusText = '非 CCO 设备，功能不可用';
          return;
        }
        this.ccoBaudType = baud;
        if (baud === 0x01 || baud === 0x03) this.sendBaudSwitch(9600);
        else if (baud === 0x02) this.sendBaudSwitch(115200);
        this.ccoStatus = 'ready'; this.ccoStatusText = 'CCO 已就绪';
      },

      sendBaudSwitch(speed) {
        const baudCode = speed === 9600 ? 0x04 : 0x07;
        const cmd = [0x55,0x02,0x01,0x00,0x02,baudCode,0x02];
        const cs = this.$bluetoothManager.calculateChecksum(cmd);
        const hex = [...cmd, cs].map(b => b.toString(16).padStart(2,'0')).join(' ').toUpperCase();
        const bm = this.$bluetoothManager;
        const st = bm.getConnectionStatus();
        if (st.connectedDevice) bm.sendCommandToDevice(st.connectedDevice, hex);
      },

      calcDT(fn) {
        return { DT1: 1 << ((fn - 1) & 7), DT2: (fn - 1) >> 3 };
      },

      build3762Downlink(fn, seq, startIdx, count) {
        const dt2 = (fn - 1) >> 3;
        const dt1 = 1 << ((fn - 1) & 0x07);
        const payload = [startIdx & 0xFF, (startIdx >> 8) & 0xFF, count & 0xFF];
        const rField = [0x08, 0x00, 0x00, 0x00, 0x00, seq];
        const body = [...rField, 0x10, dt1, dt2, ...payload];
        let sum = 0x41; body.forEach(b => sum += b);
        const frameLen = body.length + 6;
        return [0x68, frameLen & 0xFF, (frameLen >> 8) & 0xFF, 0x41, ...body, sum & 0xFF, 0x16];
      },

      async sendCmd(cmdKey) {
        if (!this.checkConnection()) return;
        if (!this._a4Sent) {
          uni.showLoading({ title: '正在初始化通道...', mask: true });
          const handshakeOk = await this.sendA4HandshakeAndWait(3000);
          uni.hideLoading();
          if (!handshakeOk) {
            uni.showToast({ title: '通道初始化失败，请重试', icon: 'none' });
            return;
          }
          this._a4Sent = true;
        }
        const cfg = CMD_CONFIG[cmdKey];
        if (!cfg) return;
        this.resultView = { fn: 0, title: cfg.label, stats: {}, headers: [], nodes: [] };
        uni.showLoading({ title: `正在抄读${cfg.label}...`, mask: true });
        const res = await this.sendPaginatedQuery(cfg.fn);
        uni.hideLoading();
        if (res && res.nodes.length) {
          this.resultView = {
            fn: cfg.fn, title: res.title,
            stats: { 总数: res.total, 已读取: res.nodes.length },
            headers: res.headers, nodes: res.nodes
          };
        } else {
          uni.showToast({ title: '未获取到数据', icon: 'none' });
        }
      },

      // ==================== 分页查询（Promise 闭环） ====================
      send76Frame(fn, startIdx, count) {
        const seq = this.reportSeq;
        this.reportSeq = (seq + 1) & 0xFF;
        const frame = this.build3762Downlink(fn, seq, startIdx, count);
        const len = frame.length;
        const v2 = [0x55, 0x02, 0x03, (len>>8)&0xFF, len&0xFF, ...frame];
        const cs = this.$bluetoothManager.calculateChecksum(v2);
        const hex = [...v2, cs].map(b => b.toString(16).padStart(2,'0')).join(' ').toUpperCase();
        const bm = this.$bluetoothManager;
        const st = bm.getConnectionStatus();
        bm.sendCommandToDevice(st.connectedDevice, hex);
      },

      sendFrameAndWait(fn, startIdx, count, timeoutMs = 4000) {
        const seq = this.reportSeq;
        this.reportSeq = (seq + 1) & 0xFF;
        const frame = this.build3762Downlink(fn, seq, startIdx, count);
        const len = frame.length;
        const v2 = [0x55, 0x02, 0x03, (len>>8)&0xFF, len&0xFF, ...frame];
        const cs = this.$bluetoothManager.calculateChecksum(v2);
        const hex = [...v2, cs].map(b => b.toString(16).padStart(2,'0')).join(' ').toUpperCase();
        const bm = this.$bluetoothManager;
        const st = bm.getConnectionStatus();
        bm.sendCommandToDevice(st.connectedDevice, hex);
        return new Promise((resolve) => {
          let timer = null;
          const handler = (res) => {
            const hs = res.hexString?.replace(/\s/g,'').toUpperCase() || '';
            if (!hs.startsWith('AA02')) return;
            const bytes = [];
            for (let i = 0; i < hs.length; i += 2) bytes.push(parseInt(hs.substr(i,2), 16));
            if (bytes.length < 8) return;
            const dLen = (bytes[3]<<8)|bytes[4];
            const data = bytes.slice(5, 5 + dLen);
            const p = this.parse3762_UP(data);
            if (!p) return;
            const respFn = this.calcFN(p.DT1, p.DT2);
            if (p.AFN === 0x10 && respFn === fn && p.ReportSeq === seq) {
              clearTimeout(timer);
              uni.$off('GLOBAL_BLE_DATA_RECEIVED', handler);
              resolve(p);
            }
          };
          timer = setTimeout(() => { uni.$off('GLOBAL_BLE_DATA_RECEIVED', handler); resolve(null); }, timeoutMs);
          uni.$on('GLOBAL_BLE_DATA_RECEIVED', handler);
        });
      },

      async sendPaginatedQuery(fn, batchSize = 10) {
        let total = 0, allNodes = [], headers = [], title = '';
        let startIdx = 1;
        this.paginationProgress = '正在抄读 1-' + batchSize + '...';
        while (true) {
          const remain = total > 0 ? Math.min(batchSize, total - startIdx + 1) : batchSize;
          const p = await this.sendFrameAndWait(fn, startIdx, remain);
          if (!p) break;
          let parsed;
          switch (fn) {
            case 7:   parsed = this.parseF7(p.appData);   break;
            case 21:  parsed = this.parseF21(p.appData);  break;
            case 112: parsed = this.parseF112(p.appData); break;
            case 104: parsed = this.parseF104(p.appData); break;
            default:  break;
          }
          if (!parsed) break;
          if (total === 0) {
            total = parsed.stats['从节点总数量'] || parsed.stats['网络节点总数量'] || parsed.stats['节点总数量'] || 0;
            headers = parsed.headers || []; title = parsed.title || '';
          }
          if (parsed.nodes) allNodes.push(...parsed.nodes);
          startIdx += remain;
          const progressEnd = Math.min(startIdx - 1, total);
          this.paginationProgress = progressEnd + '/' + total;
          if (startIdx > total || total === 0) break;
        }
        this.paginationProgress = '';
        return { total, nodes: allNodes, headers, title };
      },

      // ==================== 一键清除档案（Promise 闭环） ====================
      async clearAllArchives() {
        if (!this.checkConnection()) return;
        const hex = '55 02 03 00 0F 68 0F 00 41 08 00 00 00 00 00 01 02 00 4C 16 71';
        const bm = this.$bluetoothManager;
        const st = bm.getConnectionStatus();
        bm.sendCommandToDevice(st.connectedDevice, hex);
        const p = await this.waitForConfirm(1, 3000);
        if (p) {
          this.resultView = { fn: 0, title: '结果展示', stats: {}, headers: [], nodes: [] };
          uni.showToast({ title: '档案已清空', icon: 'success' });
        } else {
          uni.showToast({ title: '清空超时', icon: 'none' });
        }
      },

      waitForConfirm(fn, timeoutMs) {
        return new Promise((resolve) => {
          let timer = null;
          const handler = (res) => {
            const hs = res.hexString?.replace(/\s/g,'').toUpperCase() || '';
            if (!hs.startsWith('AA02')) return;
            const bytes = [];
            for (let i = 0; i < hs.length; i += 2) bytes.push(parseInt(hs.substr(i,2), 16));
            if (bytes.length < 8) return;
            const dLen = (bytes[3]<<8)|bytes[4];
            const data = bytes.slice(5, 5 + dLen);
            const p = this.parse3762_UP(data);
            if (!p) return;
            const respFn = this.calcFN(p.DT1, p.DT2);
            if (p.AFN !== 0x00 || respFn !== fn) return;
            clearTimeout(timer);
            uni.$off('GLOBAL_BLE_DATA_RECEIVED', handler);
            resolve(p);
          };
          timer = setTimeout(() => { uni.$off('GLOBAL_BLE_DATA_RECEIVED', handler); resolve(null); }, timeoutMs);
          uni.$on('GLOBAL_BLE_DATA_RECEIVED', handler);
        });
      },
      parse3762_UP(data) {
        if (data.length < 16) return null;
        if (data[0] !== 0x68 || data[data.length-1] !== 0x16) return null;
        const frameLen = (data[2] << 8) | data[1];
        if (frameLen !== data.length) return null;
        const control  = data[3];
        const DIR  = (control >> 7) & 1;
        const PRM  = (control >> 6) & 1;
        const infoArea = data.slice(4, 10);
        const STA_ID      = (infoArea[0] >> 2) & 1;
        const RelayLevel  = (infoArea[0] >> 4) & 0x0F;
        const ChannelID   =  infoArea[1] & 0x0F;
        const PhaseLineID =  infoArea[2] & 0x0F;
        const EventMarker =  infoArea[4] & 1;
        const ReportSeq   =  infoArea[5];
        let addrLen = 0;
        if (RelayLevel === 0) addrLen = STA_ID === 1 ? 12 : 0;
        else addrLen = PRM === 1 ? RelayLevel * 6 + 12 : 12;
        const afnOffset = 10 + addrLen;
        const AFN  = data[afnOffset];
        const DT1  = data[afnOffset + 1];
        const DT2  = data[afnOffset + 2];
        const appData = data.slice(afnOffset + 3, data.length - 2);
        return { AFN, DT1, DT2, appData, DIR, PRM, RelayLevel, STA_ID, ChannelID, PhaseLineID, EventMarker, ReportSeq };
      },

      // FN 计算：DT2×8 + DT1置位bit(0~7) + 1
      calcFN(DT1, DT2) {
        for (let i = 0; i < 8; i++) { if (DT1 & (1 << i)) return DT2 * 8 + i + 1; }
        return 0;
      },

      // ===== F1: 从节点数量 =====
      parseF1(appData) {
        return { fn: 1, title: '从节点数量',
          stats: { 从节点总数量: this.le16(appData,0), 路由最大从节点: this.le16(appData,2) },
          headers: [], nodes: [] };
      },

      // ===== F7: 从节点 ID 信息 =====
      parseF7(appData) {
        if (appData.length < 3) return { fn:7, title:'从节点ID信息', stats:{}, headers:[], nodes:[] };
        const total = this.le16(appData, 0);  // 5D 00 → 93
        const count = appData[2];             // 0A → 10
        const devTypeMap = { 0:'电表模块', 1:'采集器模块', 15:'未知模块' };
        const nodes = [];
        let cursor = 3;
        for (let i = 0; i < count && cursor + 10 < appData.length; i++) {
          const mac = Array.from(appData.slice(cursor, cursor+6)).reverse().map(b=>b.toString(16).padStart(2,'0').toUpperCase()).join('');
          const typeByte = appData[cursor+6];
          const modType = devTypeMap[typeByte & 0x0F] || '保留';
          const updated = (typeByte & 0x80) === 0 ? '已更新' : '未更新';
          const devType = modType;
          const vendorHex = Array.from(appData.slice(cursor+7, cursor+9)).map(b=>b.toString(16).padStart(2,'0').toUpperCase()).join('');
          const vendor = (appData[cursor+7]>=0x20&&appData[cursor+7]<=0x7E&&appData[cursor+8]>=0x20&&appData[cursor+8]<=0x7E)
            ? String.fromCharCode(appData[cursor+8], appData[cursor+7]) : vendorHex;
          const idLen = appData[cursor+9];
          const id = Array.from(appData.slice(cursor+11, cursor+11+idLen)).reverse().map(b=>b.toString(16).padStart(2,'0').toUpperCase()).join('');
          nodes.push({ mac, devType, vendor, id });
          cursor += 11 + idLen;
        }
        return { fn: 7, title: '从节点ID信息',
          stats: { 从节点总数量: total, 本次应答: count },
          headers: ['MAC地址', '设备类型', '厂商代码', '模块ID'], nodes };
      },

      // ===== F21: 网络拓扑 =====
      parseF21(appData) {
        if (appData.length < 5) return { fn:21, title:'网络拓扑', stats:{}, headers:[], nodes:[] };
        const total = this.le16(appData,0);
        const start = this.le16(appData,2);
        const count = appData[4];
        const nodes = [];
        let cursor = 5;
        for (let i = 0; i < count && cursor + 10 < appData.length; i++) {
          const mac = Array.from(appData.slice(cursor, cursor+6)).reverse().map(b=>b.toString(16).padStart(2,'0').toUpperCase()).join('');
          const tei = this.le16(appData, cursor+6);
          const proxyTei = this.le16(appData, cursor+8);
          const levelRole = appData[cursor+10];
          const level = levelRole & 0x0F;
          const role = (levelRole >> 4) & 0x0F;
          nodes.push({ mac, tei, proxyTei, level, roleText: ROLE_MAP[role] || '0x'+role.toString(16) });
          cursor += 11;
        }
        return { fn: 21, title: '网络拓扑',
          stats: { 网络节点总数量: total, 起始序号: start, 本次应答: count },
          headers: ['节点地址', 'TEI', '层级', '角色'], nodes };
      },

      // ===== F112: 宽带载波芯片信息 =====
      parseF112(appData) {
        if (appData.length < 5) return { fn:112, title:'芯片信息', stats:{}, headers:[], nodes:[] };
        const total = this.le16(appData,0);
        const start = this.le16(appData,2);
        const count = appData[4];
        const nodes = [];
        let cursor = 5;
        for (let i = 0; i < count && cursor + 32 < appData.length; i++) {
          const mac = Array.from(appData.slice(cursor, cursor+6)).reverse().map(b=>b.toString(16).padStart(2,'0').toUpperCase()).join('');
          const rawType = appData[cursor+6];
          const dtMap = { 2:'集中器', 3:'电表' };
          const devType = dtMap[rawType] || (rawType >= 0x10 ? '未知/未注册' : '0x'+rawType.toString(16));
          const chipId = Array.from(appData.slice(cursor+7, cursor+31)).reverse().map(b=>b.toString(16).padStart(2,'0').toUpperCase()).join('');
          const bcd = (b) => ({ hi: (b>>4)&0x0F, lo: b&0x0F });
          const verLo = bcd(appData[cursor+31]), verHi = bcd(appData[cursor+32]);
          const version = 'V' + verHi.hi + verHi.lo + verLo.hi + verLo.lo;
          nodes.push({ mac, devType, chipId, version });
          cursor += 33;
        }
        return { fn: 112, title: '芯片信息',
          stats: { 网络节点总数量: total, 起始序号: start, 本次应答: count },
          headers: ['节点地址', '设备类型', '芯片ID', '软件版本'], nodes };
      },

      // ===== F104: 模块版本信息 =====
      parseF104(appData) {
        if (appData.length < 3) return { fn:104, title:'模块版本', stats:{}, headers:[], nodes:[] };
        const bcd = (b) => ((b>>4)&0x0F)*10 + (b&0x0F);
        const total = this.le16(appData,0);
        const count = appData[2];
        const nodes = [];
        let cursor = 3;
        for (let i = 0; i < count && cursor + 14 < appData.length; i++) {
          const mac = Array.from(appData.slice(cursor, cursor+6)).reverse().map(b=>b.toString(16).padStart(2,'0').toUpperCase()).join('');
          cursor += 6;
          const bcd = (b) => ({ hi: (b>>4)&0x0F, lo: b&0x0F });
          const vLo = bcd(appData[cursor]), vHi = bcd(appData[cursor+1]);
          const version = 'V' + vHi.hi + vHi.lo + vLo.hi + vLo.lo;
          cursor += 2;
          cursor += 3; // 日期 3B 跳过不展示
          const vendor = String.fromCharCode(appData[cursor+1], appData[cursor]);
          cursor += 2;
          const chip = String.fromCharCode(appData[cursor+1], appData[cursor]);
          cursor += 2;
          nodes.push({ mac, version, vendor, chip });
        }
        return { fn: 104, title: '模块版本',
          stats: { 节点总数量: total, 本次应答: count },
          headers: ['节点地址', '厂商代码', '芯片代码', '软件版本'], nodes };
      },

      // ==================== 抓包日志 ====================
      formatCell(node, header) {
        const map = {
          'MAC地址': 'mac', '节点地址': 'mac', '设备类型': 'devType',
          '厂商代码': 'vendor', '模块ID': 'id', 'TEI': 'tei',
          '层级': 'level', '角色': 'roleText', '芯片ID': 'chipId',
          '软件版本': 'version', '版本号': 'version', '厂商代码': 'vendor', '芯片代码': 'chip'
        };
        const key = map[header];
        if (!key) return node[header] || '-';
        let val = node[key] != null ? node[key] : '-';

        //  占位符过滤 
        const upper = String(val).toUpperCase().replace(/\s/g,'');
        if (header === '芯片ID' && upper.replace(/F/g,'').length === 0) return '未抄读';
        if (upper === 'FFFF' || upper === 'FF' || upper.startsWith('0XFF')) return '--';
        if (upper.startsWith('VFF') || upper.startsWith('VFFFF')) return '--';
        if (header === '模块ID' && val === 'FF') return '未抄读';
        if (header === '设备类型' && upper === '0X1F') return '未知/未注册';

        //  版本补零（V0102 或 V01.02 → V0102） 
        if (header === '软件版本' || header === '版本号') {
          const m = String(val).match(/V(\d+)\.(\d+)/);
          if (m) return 'V' + m[1].padStart(2,'0') + m[2].padStart(2,'0');
          const n = String(val).match(/V(\d{1,2})(\d{1,2})/);
          if (n) return 'V' + n[1].padStart(2,'0') + n[2].padStart(2,'0');
        }

        return val;
      },

      // ==================== 添加载波从节点（带诊断日志） ====================
      async handleUploadExcel() {
        if (!this.checkConnection()) return;
        uni.chooseMessageFile({
          count: 1, type: 'file',
          success: async (res) => {
            const fp = res.tempFiles[0].path;
            const fs = uni.getFileSystemManager();
            let nodes = [];
            console.log("【诊断-1】选择文件成功，文件路径为:", fp);
            try {
              const fb = fs.readFileSync(fp);
              console.log("【诊断-2】读取文件原始 ArrayBuffer 成功，大小为:", fb.byteLength);
              const uint8Bytes = new Uint8Array(fb);
              //  核心兼容性修复：自动适配直接导出和 default 嵌套导出
              const xlsxReader = XLSX.read || (XLSX.default && XLSX.default.read);
              const xlsxUtils = XLSX.utils || (XLSX.default && XLSX.default.utils);
              if (!xlsxReader || !xlsxUtils) throw new Error("XLSX 库未正确加载或导出项丢失");
              const wb = xlsxReader(uint8Bytes, { type: 'array' });
              const ws = wb.Sheets[wb.SheetNames[0]];
              const rows = xlsxUtils.sheet_to_json(ws);
              console.log("【诊断-3】Excel 成功解析出原始行数:", rows.length, "第一行样本:", rows[0]);
              nodes = rows.map(r => ({
                mac: String(r['表号'] || r['地址'] || r['MAC'] || r['表号 '] || '').trim().replace(/\s/g,''),
                protocol: parseInt(r['协议'] || r['规约'] || '2', 10)
              })).filter(n => /^[0-9A-Fa-f]{12}$/.test(n.mac));
              console.log("【诊断-4】过滤并提取出合法电表数:", nodes.length, "首个样本:", nodes[0]);
            } catch (e) {
              console.error("【诊断-错误】XLSX 解析出现崩溃:", e);
              try {
                const text = fs.readFileSync(fp, 'utf-8');
                const lines = text.split(/[\r\n]+/).filter(l => l.trim());
                nodes = lines.map(l => {
                  const parts = l.split(/[,\t]/);
                  return { mac: (parts[0]||'').trim().replace(/\s/g,''), protocol: parseInt(parts[1]||'2',10) };
                }).filter(n => /^[0-9A-Fa-f]{12}$/.test(n.mac));
                console.log("【诊断-5】TXT 解析备用方案提取节点数:", nodes.length);
              } catch (e2) {
                console.error("【诊断-错误】TXT 解析亦失败:", e2);
              }
            }
            if (nodes.length > 0) {
              this.startBatchUpload(nodes);
            } else {
              uni.showToast({ title: '未找到有效电表节点(需12位地址)', icon: 'none', duration: 3000 });
            }
          }
        });
      },

      async startBatchUpload(nodes) {
        console.log("【诊断-6】开始批量异步发送，总个数:", nodes.length);
        this.uploadRunning = true; this.uploadSuccess = 0; this.uploadFail = 0; this.failedNodesList = [];
        for (let i = 0; i < nodes.length; i++) {
          const n = nodes[i];
          this.uploadMsg = '正在添加: ' + n.mac;
          this.uploadProgress = (i+1) + '/' + nodes.length;
          this.uploadPercent = Math.round((i / nodes.length) * 100);
          console.log("【诊断-7】正在发送第 " + (i+1) + "/" + nodes.length + " 个节点: " + n.mac + ", 规约: " + n.protocol);
          const res = await this.sendAddNodeAndWait(n.mac, n.protocol, 3000);
          if (res.success) {
            this.uploadSuccess++;
            console.log("【诊断-8-成功】节点 " + n.mac + " 添加确认成功");
          } else {
            this.uploadFail++;
            this.failedNodesList.push({ mac: n.mac, protocol: n.protocol, reason: res.reason });
            console.warn("【诊断-8-失败】节点 " + n.mac + " 失败 原因:" + res.reason);
          }
        }
        this.uploadPercent = 100;
        this.uploadProgress = '完成 ' + nodes.length + '/' + nodes.length;
        this.uploadRunning = false;
        uni.showToast({ title: '成功'+this.uploadSuccess+' 失败'+this.uploadFail, icon: 'none', duration: 3000 });
      },

      sendAddNodeAndWait(macStr, protocol, timeoutMs) {
        const seq = this._addNodeSeq;
        this._addNodeSeq = (seq + 1) & 0xFF;
        const frame = this.buildAddNode3762(macStr, protocol, seq);
        const len = frame.length;
        const v2 = [0x55, 0x02, 0x03, (len>>8)&0xFF, len&0xFF, ...frame];
        const cs = this.$bluetoothManager.calculateChecksum(v2);
        const hex = [...v2, cs].map(b => b.toString(16).padStart(2,'0')).join(' ').toUpperCase();
        console.log("【诊断-发送HEX】Seq: " + seq + ", 数据: " + hex);
        const bm = this.$bluetoothManager;
        const st = bm.getConnectionStatus();
        bm.sendCommandToDevice(st.connectedDevice, hex);
        return new Promise((resolve) => {
          let timer = null;
          const handler = (res) => {
            const hs = res.hexString?.replace(/\s/g,'').toUpperCase() || '';
            if (!hs.startsWith('AA02')) return;
            const bytes = [];
            for (let i = 0; i < hs.length; i += 2) bytes.push(parseInt(hs.substr(i,2), 16));
            if (bytes.length < 5) return;
            const dLen = (bytes[3]<<8)|bytes[4];
            const data = bytes.slice(5, 5 + dLen);
            const p = this.parse3762_UP(data);
            if (!p) return;
            const fn = this.calcFN(p.DT1, p.DT2);
            console.log("【诊断-接收解调】当前帧 Seq: " + p.ReportSeq + ", AFN: 0x" + p.AFN.toString(16) + ", Fn: " + fn + ", 期待配对的 Seq: " + seq);
            if (p.AFN === 0x00 && fn === 1 && p.ReportSeq === seq) {
              console.log("【诊断-配对成功】成功拦截到对应的确认帧，执行 resolve({success:true})");
              clearTimeout(timer);
              uni.$off('GLOBAL_BLE_DATA_RECEIVED', handler);
              resolve({ success: true, reason: '成功' });
            }
            else if (p.AFN === 0x00 && fn === 2 && p.ReportSeq === seq) {
              const ERR_MAP = { 0:'通信超时', 1:'无效数据', 2:'长度错误', 3:'校验错误', 5:'格式错误', 6:'档案已存在/重复', 9:'主节点忙碌中', 10:'指令不支持', 12:'节点不在线' };
              const errCode = p.appData && p.appData[0];
              const errMsg = ERR_MAP[errCode] || '未知错误(' + errCode + ')';
              console.warn("【诊断-否认帧】Seq: " + seq + " 错误码:" + errCode + " 原因:" + errMsg);
              clearTimeout(timer);
              uni.$off('GLOBAL_BLE_DATA_RECEIVED', handler);
              resolve({ success: false, reason: errMsg });
            }
          };
          timer = setTimeout(() => {
            console.warn("【诊断-接收超时】Seq: " + seq + " 等待超时，执行 resolve({success:false})");
            uni.$off('GLOBAL_BLE_DATA_RECEIVED', handler);
            resolve({ success: false, reason: '超时无响应' });
          }, timeoutMs);
          uni.$on('GLOBAL_BLE_DATA_RECEIVED', handler);
        });
      },

      retryFailedNodes() {
        if (this.failedNodesList.length === 0) return;
        const nodes = [...this.failedNodesList];
        this.failedNodesList = [];
        this.startBatchUpload(nodes);
      },

      buildAddNode3762(macStr, protocol, seq) {
              // 1. 将 12 位电表地址转为 6 字节无符号数组，并进行字节序逆序（小端反转）
              // 这一步能保证 "180001429055" 被正确反转为 [0x55, 0x90, 0x42, 0x01, 0x00, 0x18]
              const macBytes = macStr.match(/.{2}/g).map(h => parseInt(h, 16)).reverse();
              
              // 2. 严格按照 376.2 字段顺序排列：
              // 41(C) + 08 00 00 00 00(R前部) + seq(当前Seq) + 11(AFN) + 01 00(Fn:F1) + 01(添加数量:1) + 6字节逆序MAC + 1字节规约
              const body = [
                0x41,                                // 控制域 C
                0x08, 0x00, 0x00, 0x00, 0x00, seq,   // 信息域 R（含当前流水号）
                0x11,                                // 应用功能码 AFN (11H)
                0x01, 0x00,                          // 数据单元标识 Fn (F1)
                0x01,                                // 本次添加的从节点数量 (固定为 1)
                ...macBytes,                         // 6 字节小端逆序 MAC 地址
                protocol                             // 1 字节规约类型 (01/02/03)
              ];
              
              // 3. 自动累加校验和 (CS)
              let sum = 0; 
              body.forEach(b => sum += b);
              
              // 4. 返回完整物理帧（23 字节固定长）
              return [0x68, 0x17, 0x00, ...body, sum & 0xFF, 0x16];
            },

      exportResult() {
        if (!this.resultView.nodes.length) return;
        const ds = new Date().toISOString().slice(0,10).replace(/-/g,'');
        let text = `===== ${this.resultView.title} =====\n共 ${this.resultView.nodes.length} 条\n\n`;
        this.resultView.nodes.forEach((n, i) => {
          text += `${i + 1}. `;
          this.resultView.headers.forEach(h => { text += `${h}=${this.formatCell(n, h)}  `; });
          text += '\n';
        });
        // 写文件 + 打开(右上角可转发/保存) + 失败回落剪贴板 → 公共模块统一处理
        exportTextToFile(text, null, {
          mode: 'preview',
          baseName: `${this.resultView.title}_${ds}`,
          ext: 'txt',
          previewSuccessText: '文件已生成',
          clipboardSuccessText: '已复制',
          failText: '导出失败'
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
  .card-title { font-size: 32rpx; font-weight: 600; margin-bottom: 20rpx; border-left: 10rpx solid #007aff; padding-left: 20rpx; display: flex; align-items: center; justify-content: space-between; }
  .card-title-text { color: #007aff; }

  /* 按钮网格 2x2 */
  .btn-grid { display: flex; flex-wrap: wrap; gap: 16rpx; }
  .btn-cmd { flex: 0 0 calc(50% - 8rpx); height: 80rpx; line-height: 80rpx; font-size: 28rpx; font-weight: 500; background: linear-gradient(135deg, #2563EB, #1D4ED8); color: #fff; border: none; border-radius: 12rpx; }

  /* 结果展示 */
  .btn-export { height: 44rpx; line-height: 44rpx; padding: 0 16rpx; font-size: 20rpx; border-radius: 8rpx; border: 1rpx solid #2563EB; color: #2563EB; background: #fff; }
  .result-box { min-height: 100rpx; background: #f8f9fb; border-radius: 12rpx; padding: 20rpx; }
  .result-placeholder { font-size: 26rpx; color: #999; }
  .result-text { font-size: 24rpx; font-family: monospace; color: #333; word-break: break-all; }

  /* 统计数据 */
  .stats-row { display: flex; justify-content: space-between; padding: 6rpx 0; border-bottom: 1rpx dashed #e8e8e8; }
  .stats-key { font-size: 24rpx; color: #666; }
  .stats-val { font-size: 24rpx; color: #333; font-weight: 600; }

  /* 结果表格 */
  .result-table-scroll { max-height: 600rpx; margin-top: 12rpx; }
  .rth-row { display: flex; background: #f0f2f5; border-radius: 6rpx 6rpx 0 0; padding: 8rpx 6rpx; }
  .rth { flex: 1; font-size: 20rpx; font-weight: 600; color: #555; text-align: center; }
  .rtr-row { display: flex; padding: 6rpx 6rpx; border-bottom: 1rpx solid #f0f0f0; }
  .rtr-alt { background: #fafbfc; }
  .rtd { flex: 1; font-size: 19rpx; font-family: monospace; color: #333; text-align: center; word-break: break-all; }

  /* 失败列表 */
  .failed-card { margin-top: 16rpx; }
  .failed-item { display: flex; justify-content: space-between; padding: 8rpx 0; border-bottom: 1rpx solid #eee; }
  .failed-mac { font-size: 24rpx; font-family: monospace; color: #333; }
  .failed-reason { font-size: 22rpx; color: #e74c3c; }

  /* 上传进度 */
  .upload-progress { margin-top: 16rpx; }
  .progress-text { display: block; text-align: center; font-size: 24rpx; color: #2563EB; margin-bottom: 4rpx; }
  .progress-bar { width: 100%; height: 12rpx; background: #ddd; border-radius: 6rpx; overflow: hidden; }
  .progress-fill { height: 100%; background: linear-gradient(90deg, #2ecc71, #27ae60); border-radius: 6rpx; transition: width 0.3s; }

  /* CCO 状态 */
  .cco-status { display: block; text-align: center; font-size: 26rpx; padding: 12rpx 0; }

  .pagination-progress { font-size: 22rpx; color: #2563EB; }
</style>
