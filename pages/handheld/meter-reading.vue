<template>
  <view class="container">
    <!-- 状态栏占位（对齐调试宝原生导航栏高度） -->
    <view class="status-bar" :style="{height: (statusBarHeight + 44) + 'px'}"></view>
    <view class="top-bar">
      <view class="back-btn"><nav-back /></view>
      <text class="title">数据抄读</text>
      <view class="top-bar-placeholder"></view>
    </view>

    <view class="main-content">

      <!-- ① 抄读项目（滚轮选择器，收缩为两行高） -->
      <view class="card read-selector-card">
        <picker-view class="read-picker" :value="[readIndex]" @change="onReadPickerChange" indicator-style="height: 72rpx; border-top: 2rpx solid #eef2f7; border-bottom: 2rpx solid #eef2f7;">
          <picker-view-column>
            <view v-for="item in readItems" :key="item.key" class="read-picker-item">{{ item.label }}</view>
          </picker-view-column>
        </picker-view>
      </view>

      <!-- ③ 结果窗口（抄读状态行固定在底部，不覆盖结果内容） -->
      <view class="card result-card">
        <view class="card-title">抄读结果</view>
        <scroll-view class="result-scroll" scroll-y="true">
          <view v-if="Object.keys(meterResultsMap).length === 0 && !reading" class="placeholder">暂无结果</view>
          <view v-for="(items, addr) in meterResultsMap" :key="addr" class="result-meter-block">
            <view class="result-meter-title">表号: {{ addr }}</view>
            <view v-for="(item, key) in items" :key="key" class="result-item">{{ item.label }}: {{ item.display }}</view>
          </view>
          <!-- 状态行：抄读中（带 spinner）/ 抄读失败，成功后自动消失 -->
          <view v-if="reading" class="status-line status-reading">
            <view class="spinner"></view>
            <text class="status-text">正在抄读中...</text>
          </view>
          <view v-else-if="readStatus === 'failed'" class="status-line status-failed">
            <text class="status-text">抄读失败</text>
          </view>
        </scroll-view>
      </view>

      <!-- ④ 操作按钮（固定在结果框下方，不随页面滚动） -->
      <view class="action-row">
        <button class="btn-start" @click="startRead" :disabled="!isConnected">{{ reading ? '抄读中...' : '开始抄读' }}</button>
        <button class="btn-clear" @click="clearResults">清空结果</button>
      </view>

      <!-- ② 电表地址（多表输入，每行独立协议）+ 搜表区 -->
      <view class="card">
        <view class="card-title">电表地址 ({{ meterNumbers.length }}块)<text v-if="scene === 'nanwang'" class="card-title-sub">645协议</text></view>
        <view v-for="(meter, index) in meterNumbers" :key="index" class="meter-row">
          <input class="meter-input" type="text" placeholder="12位电表表号" :value="meter.addr" @input="onMeterNumberInput(index, $event)" />
          <view v-if="scene === 'guowang'" class="proto-switch">
            <text class="proto-btn" :class="{ active: meter.protocol === '645' }" @click="setRowProtocol(index, '645')">645</text>
            <text class="proto-btn" :class="{ active: meter.protocol === '698' }" @click="setRowProtocol(index, '698')">698</text>
          </view>
          <view class="btn-cam" @click="scanMeterAddress(index)">
            <uni-icons type="camera-filled" size="20" color="#fff"></uni-icons>
          </view>
          <view v-if="meterNumbers.length > 1" class="btn-del" @click="removeMeterRow(index)">−</view>
        </view>
        <button class="btn-add" @click="addMeterRow">＋ 手动添加</button>

        <!-- 搜表区（0x22，从反窃电页迁入） -->
        <view class="search-section">
          <view class="search-section-title">电表搜索</view>
          <view class="search-btn-row">
            <button class="btn-detect" :class="{ 'btn-searching': _listenTimer }" :disabled="_listenTimer || !isConnected" @click="startListen">{{ _listenTimer ? '侦听中...' : '启动侦听' }}</button>
            <button class="btn-detect btn-stop" :disabled="!_listenTimer" @click="stopListen">停止侦听</button>
            <button class="btn-detect btn-detect-clear" :disabled="nodeList.length === 0" @click="nodeList = []">清空列表</button>
            <button class="btn-detect btn-export" :disabled="nodeList.length === 0" @click="exportSearchResult">导出</button>
          </view>
          <text class="search-status search-status-green" v-if="nodeList.length > 0">{{ _nodeSearchKeyword ? ('匹配 ' + filteredNodes.length + ' / ' + nodeList.length + ' 个节点') : ('找到 ' + nodeList.length + ' 个节点') }}</text>
          <text class="search-status search-status-blue" v-else-if="_listenTimer">侦听中...每2秒刷新一次</text>
          <text class="search-status search-status-gray" v-else>点击启动侦听开始搜索</text>

          <view class="node-panel" v-if="nodeList.length > 0">
            <view class="node-panel-head">
              <input class="node-panel-search" placeholder="检索表号..." :value="_nodeSearchKeyword" confirm-type="search" @input="onSearchInput" />
              <text class="selected-count">已选 {{ selectedNodes.length }} 个</text>
              <button class="btn-insert" :disabled="selectedNodes.length === 0" @click="insertSelectedNodes">插入节点</button>
            </view>
            <view class="node-table-header">
              <text class="th th-check"></text>
              <text class="th th-mac">电表号</text>
              <text class="th th-nid">网络ID</text>
              <text class="th th-rssi">信号强度</text>
            </view>
            <scroll-view class="node-list-scroll" scroll-y="true">
              <view v-for="(n, idx) in filteredNodes" :key="idx" class="node-table-row" :class="{ 'row-alt': idx % 2 === 1 }" @click="toggleNodeSelect(n.mac)">
                <view class="td td-check">
                  <view class="checkbox" :class="{ checked: selectedNodes.indexOf(n.mac) !== -1 }">
                    <text v-if="selectedNodes.indexOf(n.mac) !== -1">✓</text>
                  </view>
                </view>
                <text class="td td-mac">{{ n.mac }}</text>
                <text class="td td-nid">{{ n.nid || '--' }}</text>
                <text class="td td-rssi">{{ n.rssi }}</text>
              </view>
              <view v-if="filteredNodes.length === 0" class="modal-empty">{{ _nodeSearchKeyword ? '未找到匹配节点' : '暂无节点' }}</view>
            </scroll-view>
          </view>
        </view>
      </view>

    </view>
  </view>
</template>

<script>
import authCheck from '@/common/app-mixin.js';
// 电表地址识别（扫条码，点击直接进入扫码）
import { extractAddressFromBarcode } from '@/common/meter-address.js';
import { parseNodeInfo22, parseNodeInfo2A } from '@/common/parse-node-info.js';
import { exportTextToFileSync } from '@/common/log-export.js';
import XLSX from '@/common/xlsx.mini.js';
import {
  MAX_METERS_PER_53,
  bytesToHexNoSpace,
  stripWakeupFE,
  ITEM_META,
  lookupMeta645,
  lookupMeta698,
  build645FullCmd as _build645FullCmd,
  build698FullCmd as _build698FullCmd,
  build53MultiCmd as _build53MultiCmd,
  parse698Response as _parse698ResponseFn,
  parseBCDToFloat645 as _parseBCDToFloat645,
  translate645Error as _translate645Error,
  parse645MeterFrame,
  extract645ThreePhase,
  format698ThreePhase,
  parse53SubPackets,
  parse698FrozenEnergy,
} from '@/common/meter-protocol.js';
import { extract645Frames } from '@/common/app-645-bundle.js';

// 645/698 常量、协议工具、组帧、698 解析已抽到 common/meter-protocol.js（上方 import 引入）

// ========== 下行时序常量 ==========
// 实测（南网掌机）：半双工载波通道同一时刻只受理一条下行，
// 同一 tick 连发两帧会被设备丢弃（多表补读反向电量时只回第一块表）。
const MIN_FRAME_GAP_MS = 200;     // 相邻下行帧的最小间隔
const CHAIN_TIMEOUT_MS = 3000;    // 单个链任务（逐表补读）回包超时
const SEG53_TIMEOUT_MS = 25000;   // 0x53 分组回包超时（实测 5~10s，需留足余量）
// 独立 App 实际日志中 0x52 响应可延迟超过 10 秒；冻结三步链每步给足回包时间。
// 真丢帧时该表可能等满 30 秒再推进，避免载波慢时连续重发造成冲突。
const FROZEN_TIMEOUT_MS = 30000;
// 抄读兜底超时：单帧抄读（电压/电流/当前电量/698）发送后若无回包，此时间后判定失败，
// 避免界面一直卡在「正在抄读中」。冻结链自身有超时，不走此兜底。
const READ_GUARD_MS = 30000; // 现场 0x52 回包曾在 11 秒以上到达

export default {
  components: {},
  mixins: [authCheck],
  data() {
    return {
      meterNumbers: [{ addr: '', protocol: '645' }],
      meterPhase: 'three',
      meterResultsMap: {},
      activeActionBtn: '',
      meterLogs: [],
      _logSeq: 0,
      _currentMeterReq: null,
      _pending645Phases: {},
      _pendingEnergy: {},
      filterAAEnabled: true,
      _piidCounter: 0,
      _retryCount: 0,
      _retryTimer: null,
      _lastSentFrame: null,
      _pending53Queue: null,    // 0x53 分组待发队列（null=非分组模式）
      _pending53Timer: null,    // 0x53 分组超时保护定时器
      _current53Seg: null,      // 当前在等的 0x53 分段号（丢弃迟到/串组回包）
      _chainQueue: [],          // 链任务队列（逐表补读，串行发送）
      _chainActive: null,       // 当前在途的链任务 {addr, key}
      _chainTimer: null,        // 链任务回包超时句柄
      _frozenChainAddr: null,   // 冻结链"在途表号"（超时放弃后置空，用于丢弃迟到回包）
      _frozenChainTimer: null,  // 冻结链回包超时句柄
      _lastSendTs: 0,           // 上次下行时刻（最小帧间隔节流用）
      statusBarHeight: 0,
      // 场景标识：guowang(国网) / nanwang(南网)，由掌机入口 scene 参数透传
      scene: 'guowang',
      // 抄读项目列表（滚轮选择器）
      readItems: [
        { key: 'voltage', label: '读取电压' },
        { key: 'current', label: '读取电流' },
        { key: 'currentEnergy', label: '读取当前电量' },
        { key: 'frozenEnergy', label: '读取冻结电量' },
      ],
      readIndex: 0,
      reading: false,           // 抄读进行中（按钮文字「抄读中...」+ 结果框底部状态行）
      readStatus: '',           // 状态行：'' 无 / 'reading' 抄读中 / 'failed' 抄读失败
      _readGuardTimer: null,    // 抄读兜底超时句柄
      _lastBleWriteError: '',   // 最近一次原生蓝牙写入错误
      // ===== 0x22 搜表（从反窃电页迁入） =====
      nodeList: [],             // 侦听到的节点列表（mac/nid/rssi）
      selectedNodes: [],        // 勾选待插入的节点 mac
      _nodeSearchKeyword: '',   // 检索关键字
      _listenTimer: null,       // 侦听轮询定时器
      _structureWarned: false,  // 结构异常（侦听到节点但无合法电表号）一次性提示标志
    };
  },

  computed: {
    currentReadType() {
      const it = this.readItems[this.readIndex];
      return it ? it.key : 'voltage';
    },
    isConnected() {
      const bm = this.$bluetoothManager;
      return bm && bm.getConnectionStatus().isConnected;
    },
    // 按检索关键字过滤节点（表号 mac 包含关键字）
    filteredNodes() {
      const kw = (this._nodeSearchKeyword || '').trim().toUpperCase();
      return (this.nodeList || []).filter(n => !kw || (n.mac || '').toUpperCase().includes(kw));
    },
  },

  onLoad(options) {
    this.scene = (options && options.scene === 'nanwang') ? 'nanwang' : 'guowang';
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
      const hs = res.hexString?.replace(/\s/g, '').toUpperCase() || '';
      if (!hs) return;
      const firstByte = hs.substr(0, 2);
      if (this.filterAAEnabled && firstByte !== 'AA') return;
      const bytes = [];
      for (let i = 0; i < hs.length; i += 2) bytes.push(parseInt(hs.substr(i, 2), 16));
      if (bytes.length < 5) return;
      const funcCode = bytes[2];
      const dataLen = (bytes[3] << 8) | bytes[4];
      const data = bytes.slice(5, 5 + dataLen);

      // 0x22/0x00 → 搜表多节点；0x2A → 侦听单节点；0x52 → 抄读响应；0x53 → 多表分组回包
      if (funcCode === 0x00 || funcCode === 0x22) {
        this.handleMeterNodeInfo(data, false);
      } else if (funcCode === 0x2A) {
        this.handleMeterNodeInfo(data, true);
      } else if (funcCode === 0x52) {
        this.parseMeterResponseSmart(hs, data);
      } else if (funcCode === 0x53) {
        this.parse0x53Response(data);
      }
    };
    uni.$on('GLOBAL_BLE_DATA_RECEIVED', this._globalBleHandler);
  },

  onUnload() {
    if (this._globalBleHandler) {
      uni.$off('GLOBAL_BLE_DATA_RECEIVED', this._globalBleHandler);
    }
    if (this._retryTimer) { clearTimeout(this._retryTimer); this._retryTimer = null; }
    if (this._pending53Timer) { clearTimeout(this._pending53Timer); this._pending53Timer = null; }
    if (this._listenTimer) { clearInterval(this._listenTimer); this._listenTimer = null; }
    this._clearReadGuard();
    this._clearChainTimer();
    this._clearFrozenTimeout();
  },

  methods: {
    goBack() { uni.navigateBack(); },

    // ========== UI 操作 ==========
    onMeterNumberInput(index, e) {
      const newArr = [...this.meterNumbers];
      newArr[index] = { ...newArr[index], addr: e.detail.value };
      this.meterNumbers = newArr;
    },
    addMeterRow() {
      this.meterNumbers = [...this.meterNumbers, { addr: '', protocol: '645' }];
    },
    removeMeterRow(index) {
      if (this.meterNumbers.length <= 1) return;
      const newArr = this.meterNumbers.filter((_, i) => i !== index);
      this.meterNumbers = newArr.length === 0 ? [{ addr: '', protocol: '645' }] : newArr;
    },
    setRowProtocol(index, p) {
      if (this.meterNumbers[index] && this.meterNumbers[index].protocol !== p) {
        const newArr = [...this.meterNumbers];
        newArr[index] = { ...newArr[index], protocol: p };
        this.meterNumbers = newArr;
        this.clearResults();
      }
    },

    // ========== 抄读项目（滚轮选择器） ==========
    onReadPickerChange(e) {
      const val = e.detail && e.detail.value;
      const idx = Array.isArray(val) ? val[0] : (val == null ? this.readIndex : val);
      this.readIndex = idx;
    },

    // ========== 电表地址识别（扫条码，点击直接进入扫码，无选择弹窗） ==========
    // 业务规则：地址 = 铭牌 NO.xxx 号码的低 12 位（>12 取右 12 位，<12 高位补零），
    // 规则实现见 common/meter-address.js。
    scanMeterAddress(index) {
      uni.scanCode({
        onlyFromCamera: true,
        scanType: ['barCode', 'qrCode'],
        success: (res) => this._applyBarcodeAddr(index, res.result || ''),
        fail: () => {} // 用户取消扫码
      });
    },
    // 条码结果按「去最低位取右12位」规则填入
    _applyBarcodeAddr(index, barcode) {
      const r = extractAddressFromBarcode(barcode);
      if (!r) {
        uni.showToast({ title: '条码内容无有效数字，请重扫', icon: 'none', duration: 2200 });
        return;
      }
      const newArr = [...this.meterNumbers];
      newArr[index] = { ...newArr[index], addr: r.address };
      this.meterNumbers = newArr;
      this.addMeterLog(`[条码识别] ${r.number} 去末位 → 表号 ${r.address}`);
      uni.showToast({ title: '条码识别: ' + r.address, icon: 'none', duration: 2000 });
    },

    clearResults() {
      this.meterResultsMap = {};
      this.activeActionBtn = '';
      this.reading = false;
      this.readStatus = '';
      this._clearReadGuard();
      this._clearChainTimer();
      this._chainQueue = [];
      this._chainActive = null;
      this._clearFrozenTimeout();
      this._frozenChainAddr = null;
    },

    // ========== 0x22 搜表（从反窃电页迁入，插入目标改为本页表号列表） ==========
    async queryMeterNodeInfo() {
      const bm = this.$bluetoothManager;
      if (!bm || !bm.getConnectionStatus().isConnected) return uni.showToast({ title: '请先连接蓝牙', icon: 'none' });
      const did = bm.getConnectionStatus().connectedDevice;
      if (!did) return;
      const cmdBytes = [0x55, 0x00, 0x22, 0x00, 0x01, 0xFF];
      const cs = bm.calculateChecksum(cmdBytes);
      const fullCmd = [...cmdBytes, cs];
      const hexStr = fullCmd.map(b => b.toString(16).padStart(2, '0')).join(' ').toUpperCase();
      this.addMeterLog(`[0x22搜表] 发送查询指令: ${hexStr}`);
      try { await bm.sendCommandToDevice(did, hexStr); }
      catch (e) { uni.showToast({ title: '发送失败', icon: 'none' }); }
    },

    startListen() {
      if (this._listenTimer) return;
      this.addMeterLog('[0x22] 开始侦听 (每2秒)');
      this._structureWarned = false;   // 重新侦听，重置结构异常提示
      this.queryMeterNodeInfo();
      this._listenTimer = setInterval(() => this.queryMeterNodeInfo(), 2000);
    },
    stopListen() {
      if (!this._listenTimer) return;
      clearInterval(this._listenTimer);
      this._listenTimer = null;
      this.addMeterLog('[0x22] 停止侦听');
    },

    handleMeterNodeInfo(data, is2A) {
      if (!data || data.length < 1) return;
      const parsed = is2A ? parseNodeInfo2A(data, this.scene) : parseNodeInfo22(data, this.scene);
      const { nodes, meta } = parsed;
      this.addMeterLog(`[0x${is2A ? '2A' : '22'}回包] 节点数=${meta.nodeCount}，总长=${data.length}B`);
      if (is2A && meta.status !== 0x01) {
        this.addMeterLog('[0x2A] 未侦听到数据');
        return;
      }
      if (meta.nodeCount === 0) { uni.showToast({ title: '未发现节点', icon: 'none' }); return; }
      // 侦听到原始节点但过滤后无合法 BCD 电表号 → 疑似国网/南网结构与设备不匹配，一次性提示
      if (nodes.length === 0) {
        if (!this._structureWarned) {
          this._structureWarned = true;
          uni.showToast({ title: '未识别到合法电表号，请确认国网/南网设置', icon: 'none', duration: 2800 });
        }
        return;
      }
      const macMap = new Map(this.nodeList.map(n => [n.mac, n]));
      nodes.forEach(n => { if (macMap.has(n.mac)) { Object.assign(macMap.get(n.mac), n); } else { macMap.set(n.mac, n); } });
      this.nodeList = [...macMap.values()].sort((a, b) => b.rssi - a.rssi);
      this.addMeterLog(`[0x${is2A ? '2A' : '22'}] 解析完成，共 ${this.nodeList.length} 个节点`);
    },

    onSearchInput(e) {
      this._nodeSearchKeyword = e.detail.value;
    },

    toggleNodeSelect(mac) {
      const idx = this.selectedNodes.indexOf(mac);
      if (idx === -1) this.selectedNodes = [...this.selectedNodes, mac];
      else this.selectedNodes = this.selectedNodes.filter(m => m !== mac);
    },

    insertSelectedNodes() {
      const nodes = [...this.selectedNodes];
      if (nodes.length === 0) { uni.showToast({ title: '请先勾选节点', icon: 'none' }); return; }
      // 归一化 12 位大写表号，去重后追加到表号列表（默认 645）
      const existing = new Set(this.meterNumbers.map(m => (m.addr || '').replace(/[^0-9A-Fa-f]/g, '').toUpperCase()));
      const toAdd = [];
      nodes.forEach(mac => {
        const norm = (mac || '').replace(/[^0-9A-Fa-f]/g, '').toUpperCase();
        if (norm.length === 12 && !existing.has(norm)) { toAdd.push(norm); existing.add(norm); }
      });
      let list = this.meterNumbers.filter(m => (m.addr || '').replace(/[^0-9A-Fa-f]/g, '').length === 12);
      toAdd.forEach(a => list.push({ addr: a, protocol: '645' }));
      if (list.length === 0) list = [{ addr: '', protocol: '645' }];
      this.meterNumbers = list;
      this.selectedNodes = [];
      uni.showToast({ title: `已插入 ${toAdd.length} 个节点`, icon: 'success' });
    },

    exportSearchResult() {
      const rows = this.filteredNodes;
      if (!rows || rows.length === 0) { uni.showToast({ title: '暂无电表可导出', icon: 'none' }); return; }
      const buf = this._buildSearchXlsx(rows);
      if (!buf) { uni.showToast({ title: '导出失败', icon: 'none' }); return; }
      // 必须用同步版：shareFileMessage 要求紧随用户 tap 手势，异步写完再调会被手势校验拒绝
      exportTextToFileSync(buf, null, {
        baseName: '电表搜索',
        ext: 'xlsx',
        failText: '导出失败',
        shareSuccessText: '已转发',
        onShareFail: (err, filePath, name) => {
          try {
            uni.openDocument({
              filePath: filePath,
              fileType: 'xlsx',
              showMenu: true,
              success: () => uni.showToast({ title: '文件已生成，可从右上角菜单转发', icon: 'none' }),
              fail: () => uni.showToast({ title: '文件已生成，可手动发送', icon: 'none' })
            });
          } catch (e) {
            uni.showToast({ title: '文件已生成，可手动发送', icon: 'none' });
          }
        }
      });
    },
    // 真 .xlsx（SheetJS mini）：手机微信可直接预览；表号列存为文本，前导零不丢失
    _buildSearchXlsx(rows) {
      try {
        const header = ['序号', '电表号', '网络ID', '信号强度'];
        const aoa = [header].concat(rows.map((n, i) => [i + 1, String(n.mac || ''), String(n.nid || ''), String(n.rssi == null ? '' : n.rssi)]));
        const wb = XLSX.utils.book_new();
        const ws = XLSX.utils.aoa_to_sheet(aoa);
        ws['!cols'] = [{ wch: 8 }, { wch: 16 }, { wch: 10 }, { wch: 10 }];
        XLSX.utils.book_append_sheet(wb, ws, '电表搜索');
        const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
        if (out instanceof ArrayBuffer) return out;
        if (out && out.buffer) return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength);
        return new Uint8Array(out).buffer;
      } catch (e) {
        const msg = (e && (e.message || e.errMsg)) || String(e);
        console.error('[导出] 生成 xlsx 失败', e);
        this.addMeterLog('[导出] 生成xlsx失败: ' + msg, true);
        uni.showToast({ title: ('生成失败:' + msg).slice(0, 30), icon: 'none' });
        return null;
      }
    },

    // ========== 日志 ==========
    addMeterLog(msg, isErr) {
      try {
        const entry = { id: ++this._logSeq, time: new Date().toLocaleTimeString(), msg: String(msg ?? ''), isError: !!isErr };
        this.meterLogs = [entry, ...this.meterLogs].slice(0, 200);
      } catch(e) { console.warn('[addMeterLog] err', e); }
    },

    // ========== DAR=2 重试调度 ==========
    _handleRetryIfNeeded(parsed, addrHex) {
      if (!parsed.needRetry) return false;
      if (this._retryCount >= 2) {
        this.addMeterLog('❌ DAR=2: 电表暂时失效(已重试2次)', true);
        this._writeMeterResult(addrHex, this.activeActionBtn, '抄读失败 (电表暂时失效)', '数据', '');
        this._triggerNextMeter();      // 单表串行轮询路径
        this._advance53Queue();        // 0x53 分组路径同步推进，避免卡死
        return true;
      }
      this._retryCount++;
      this.addMeterLog('⚡ DAR=2 重试 ' + this._retryCount + '/2 ...');
      if (this._retryTimer) clearTimeout(this._retryTimer);
      this._retryTimer = setTimeout(() => {
        this._retryTimer = null;
        if (this._lastSentFrame) {
          this._sendCmd(this._lastSentFrame);
        }
      }, 150);
      return true;
    },

    // ========== 组帧（转发到公共模块） ==========
    build645FullCmd(meterNo, type) { return _build645FullCmd(meterNo, type); },
    build698FullCmd(meterNo, type) { return _build698FullCmd(meterNo, type); },
    build53MultiCmd(meters, type, segmentTotal, segIndex) { return _build53MultiCmd(meters, type, segmentTotal, segIndex, '645'); },

    // 按协议组帧（645/698 统一入口），逐表串行链与单帧发送共用
    _buildFullCmdByProtocol(addr, type, protocol) {
      return protocol === '698' ? this.build698FullCmd(addr, type) : this.build645FullCmd(addr, type);
    },

    // 将电表数组按指定大小切片为分组（每组最多 MAX_METERS_PER_53 个）
    _chunkMeters(arr, size) {
      const chunks = [];
      for (let i = 0; i < arr.length; i += size) chunks.push(arr.slice(i, i + size));
      return chunks;
    },

    // 0x53 多表并发：>5 表自动按 5 个一组拆分，顺序发送每组，收到回包再发下一组
    async _start53MultiRead(validMeters, type, meta) {
      const MAX = 5;
      const groups = this._chunkMeters(validMeters, MAX);
      // 分段头第1字节(抄表分段数): 00=无分段(仅本段); 多段=分组总数(02/03…)
      const segTotal = groups.length === 1 ? 0 : groups.length;
      const totalSegments = groups.length;
      const frames = groups
        // 分段头第2字节(分段部分)必须是 1-based：单段用 00(无分段)，多段用 01/02/03…
        .map((g, idx) => this.build53MultiCmd(g.map(a => ({ addr: a.addr, protocol: a.protocol })), type, segTotal, segTotal === 0 ? 0 : idx + 1))
        .filter(f => f);
      if (frames.length === 0) { uni.showToast({ title: '组帧失败', icon: 'none' }); return; }

      this._pending53Queue = frames.slice(1);  // 缓存剩余待发分组，先发第 0 组
      this._currentMeterReq = { ...meta, key: type };
      this._pendingMeterQueue = [];            // 不走单表串行轮询
      this.addMeterLog(` 0x53 多表并发: ${validMeters.length} 表 → 拆分为 ${totalSegments} 组(每组≤${MAX_METERS_PER_53})`);
      await this._send53Frame(frames[0]);
      this._arm53GroupTimeout();               // 等待本组回包，超时则跳到下一组
    },

    // ========== 发送（带最小帧间隔节流） ==========
    // 半双工载波通道同一时刻只受理一条下行，贴太近的第二帧会被丢弃。
    // 这里给每次发送"预约"一个时间片：同一 tick 内的多次调用会自动错开 MIN_FRAME_GAP_MS。
    async _sendCmd(frame) {
      const now = Date.now();
      const wait = Math.max(0, this._lastSendTs + MIN_FRAME_GAP_MS - now);
      this._lastSendTs = now + wait;   // 先同步预约，再等待，避免并发调用抢同一时间片
      if (wait > 0) await new Promise(r => setTimeout(r, wait));

      const bm = this.$bluetoothManager;
      if (!bm || !bm.getConnectionStatus().isConnected) {
        this.addMeterLog(' 发送中止：蓝牙未连接', true);
        return false;
      }
      const did = bm.getConnectionStatus().connectedDevice;
      if (!did) { this.addMeterLog(' 发送中止：未取到 deviceId', true); return false; }
      this._lastSentFrame = frame;  // 缓存最新发送帧，供 DAR=2 重试使用
      this._lastBleWriteError = '';
      try {
        const hexStr = Array.from(frame).map(b => b.toString(16).padStart(2, '0').toUpperCase()).join(' ');
        await bm.sendCommandToDevice(did, hexStr);
        return true;
      } catch(e) {
        const reason = (e && (e.errMsg || e.message)) || String(e);
        this._lastBleWriteError = reason;
        this.addMeterLog(` 蓝牙写入失败: ${reason}`, true);
        console.error('发送失败:', e);
        return false;
      }
    },

    // 开始抄读：按当前选中的抄读项 + 电表表号 + 协议类型发送抄读命令
    startRead() {
      if (this.reading) return;   // 抄读中防重复触发（按钮此时不再禁用置灰）
      const bm = this.$bluetoothManager;
      if (!bm || !bm.getConnectionStatus().isConnected) {
        uni.showToast({ title: '设备未连接', icon: 'none' }); return;
      }
      this.doRead(this.currentReadType);
    },

    async doRead(type) {
      const bm = this.$bluetoothManager;
      if (!bm || !bm.getConnectionStatus().isConnected) {
        uni.showToast({ title: '设备未连接', icon: 'none' }); return;
      }
      const validMeters = this.meterNumbers
        .map(m => ({ addr: (m.addr || '').replace(/[^0-9A-Fa-f]/g, ''), protocol: m.protocol === '698' ? '698' : '645' }))
        .filter(m => m.addr.length === 12);
      if (validMeters.length === 0) {
        uni.showToast({ title: '请输入12位有效表号', icon: 'none' }); return;
      }

      this._retryCount = 0;  // 新抄读请求，重试计数清零
      if (this._retryTimer) { clearTimeout(this._retryTimer); this._retryTimer = null; }
      this.reading = true;       // 按钮「开始抄读」→「抄读中...」（背景保持蓝色）
      this.readStatus = 'reading'; // 结果框底部显示「正在抄读中...」状态行

      // 核心安全锁：仅"链内续读项"不覆写队列（*_neg 只由链内 _sendCmd 直接发，从不经 doRead）
      // ⚠️ frozenEnergy 是用户点击的入口项，必须入队 —— 之前把它排除，导致多表只抄第一块
      if (type !== 'currentEnergy_neg' && type !== 'frozenEnergy_neg') {
        this._pendingMeterQueue = validMeters.slice(1);
        this._pendingMeterType = type;
        // 诊断关键行：本次到底带了几块表、待抄队列几家 —— 多表只回一块时先看这一条
        this.addMeterLog(`本次抄读: 有效表号 ${validMeters.length} 块，待抄队列 ${this._pendingMeterQueue.length} 块 [${type}]`);
      }
      this.activeActionBtn = type;
      const meta = ITEM_META[type];
      if (!meta) return;

      // 清除本次要抄的表在本数据项下的旧结果，避免上一轮的"失败"残留误导
      // （只清本数据项，不动同一表号下其它已抄到的项）
      const cleanMap = { ...this.meterResultsMap };
      let mapDirty = false;
      validMeters.forEach(a => {
        const k = a.addr;
        if (cleanMap[k] && cleanMap[k][type]) {
          const item = { ...cleanMap[k] };
          delete item[type];
          if (Object.keys(item).length === 0) delete cleanMap[k]; else cleanMap[k] = item;
          mapDirty = true;
        }
      });
      if (mapDirty) this.meterResultsMap = cleanMap;

      const is698 = validMeters[0].protocol === '698';
      const addr = validMeters[0].addr;
      const cacheKey = addr + '_' + type;

      // === 645 专用多帧时序链条分流 ===
      if (!is698) {
        if (type === 'currentEnergy') {
          if (this._pendingEnergy[addr]) delete this._pendingEnergy[addr];
          this._pendingEnergy[addr] = { positive: null, negative: null };
        }
        else if (type === 'frozenEnergy') {
          // 三帧链（冻结时刻 → 正向 → 反向）逐表串行：先起首表，
          // 链条末尾 handleFrozenEnergyChain 会调 _triggerNextMeter() 自动起下一块表
          await this._startFrozenChain645(addr);
          return;
        }
      }

      // 多表并发抄读（0x53）：>5 表自动拆包分组顺序抄读
      this._pending53Queue = null;
      this._current53Seg = null;
      this._clear53GroupTimeout();
      if (validMeters.length > 1) {
        await this._start53MultiRead(validMeters, type, meta);
        return;
      }

      // 单帧发送（电压/电流/698等）
      const v2Frame = is698 ? this.build698FullCmd(addr, type) : this.build645FullCmd(addr, type);
      if (!v2Frame) { uni.showToast({ title: '数据项暂不支持', icon: 'none' }); this.reading = false; return; }
      this._currentMeterReq = { ...meta, key: type, addr, pendingCacheKey: cacheKey };
      this.addMeterLog(` 发送 ${meta.label} 读取命令 → ${addr}`);
      this._armReadGuard(type, addr);   // 兜底：无回包/解析失败时也能结束「正在抄读中」
      if (!(await this._sendCmd(v2Frame))) {
        this._pendingMeterQueue = [];
        const detail = (this._lastBleWriteError || '').slice(0, 80);
        this._writeMeterResult(addr, type, `抄读失败 (蓝牙发送失败${detail ? ': ' + detail : ''})`, meta.label, '');
      }
    },

    handleCurrentEnergyChain(addrHex, key, val, unit, protocol) {
      if (!this._pendingEnergy[addrHex]) {
        this._pendingEnergy[addrHex] = { positive: null, negative: null };
      }
      const cache = this._pendingEnergy[addrHex];
      if (key === 'currentEnergy') {
        cache.positive = val;
        // 不再当场发帧：多表时会为每块表在同一个 tick 内各发一条反向请求，被通道丢帧。
        // 改为入队，由 _pumpChainQueue 串行发出（发一条 → 等回包 → 再发下一条）。
        this._queueChainTask(addrHex, 'currentEnergy_neg', protocol || '645');
      } else if (key === 'currentEnergy_neg') {
        cache.negative = val;
        const p = cache.positive ?? 0;
        const n = cache.negative ?? 0;
        const display = `\n正向有功总: ${p.toFixed(2)}${unit}\n反向有功总: ${n.toFixed(2)}${unit}`;
        this._writeMeterResult(addrHex, 'currentEnergy', display, '当前电量', unit);
        delete this._pendingEnergy[addrHex];
        this._finishChainTask(addrHex, 'currentEnergy_neg');   // 与在途任务匹配才推进；迟到回包直接忽略
        this._triggerNextMeter();
      }
    },

    // ========== 逐表补读链：串行队列 ==========
    // 一表一条链、一次只发一条：回应驱动推进，彻底避免"多表同 tick 连发"丢帧
    _queueChainTask(addr, key, protocol) {
      this._chainQueue.push({ addr, key, protocol: protocol || '645' });
      this._pumpChainQueue();
    },

    _pumpChainQueue() {
      if (this._chainActive) return;            // 有在途任务，等它收尾
      if (!this._chainQueue.length) return;     // 队列已清空
      const task = this._chainQueue.shift();
      this._chainActive = task;

      const is698 = task.protocol === '698';
      const frame = is698 ? this.build698FullCmd(task.addr, task.key) : this.build645FullCmd(task.addr, task.key);
      const meta = ITEM_META[task.key] || {};
      if (!frame) {
        this.addMeterLog(` 链任务组帧失败: ${task.addr}`, true);
        this._writeMeterResult(task.addr, task.key, '抄读失败', meta.label || '数据', '');
        this._chainActive = null;
        this._pumpChainQueue();
        return;
      }
      this._currentMeterReq = { ...meta, key: task.key, isEnergyChain: true, addr: task.addr };
      this.addMeterLog(` 发送 ${meta.label || task.key} → ${task.addr}`);
      this._sendCmd(frame);

      this._clearChainTimer();
      this._chainTimer = setTimeout(() => {
        this._chainTimer = null;
        this.addMeterLog(` 链任务回包超时(${CHAIN_TIMEOUT_MS / 1000}s): ${task.addr}`, true);
        this._onChainLost(task.addr, task.key);
      }, CHAIN_TIMEOUT_MS);
    },

    // 收到回包后收尾：仅当回包的表/项与在途任务一致才推进（丢弃迟到回包）
    _finishChainTask(addr, key) {
      const act = this._chainActive;
      if (!act || act.addr !== addr || act.key !== key) return false;
      this._clearChainTimer();
      this._chainActive = null;
      this._pumpChainQueue();
      return true;
    },

    // 链任务超时/组帧失败：写占位结果，避免某块表"整行消失"
    _onChainLost(addr, key) {
      this._chainActive = null;
      if (key === 'currentEnergy_neg') {
        // 正向已抄到、反向失联：保留正向值，反向标 --（占位，不等同于失败）
        // 注意：这里刻意不删 _pendingEnergy[addr] —— 万一反向回包只是迟到，
        // 它到达时还能和正向值正确配对，覆盖掉这个占位；删掉会让迟到回包配成 "正向 0.00"。
        const cache = this._pendingEnergy[addr];
        const p = (cache && cache.positive !== null && cache.positive !== undefined) ? cache.positive.toFixed(2) : '--';
        const display = `\n正向有功总: ${p}kWh\n反向有功总: -- (反向抄读无响应)`;
        this._writeMeterResult(addr, 'currentEnergy', display, '当前电量', 'kWh');
      } else {
        const meta = ITEM_META[key] || {};
        this._writeMeterResult(addr, key, '抄读失败 (无响应)', meta.label || '数据', '');
      }
      this._pumpChainQueue();
    },

    _clearChainTimer() {
      if (this._chainTimer) { clearTimeout(this._chainTimer); this._chainTimer = null; }
    },

    // 645 冻结电量三帧链起点：冻结时刻 → 正向日冻结 → 反向日冻结
    // 缓存键带 addr，每块表独立起链；跑完由 handleFrozenEnergyChain → _triggerNextMeter 推进下一块表
    async _startFrozenChain645(addr) {
      const cacheKey = addr + '_frozenEnergy';
      if (this._pending645Phases[cacheKey]) delete this._pending645Phases[cacheKey];
      this._pending645Phases[cacheKey] = { time: null, positive: null, negative: null };

      const firstFrame = this.build645FullCmd(addr, 'frozenTime');
      if (!firstFrame) {
        this.addMeterLog(` 冻结链组帧失败: ${addr}`, true);
        this._writeMeterResult(addr, 'frozenEnergy', '抄读失败 (组帧失败)', '冻结电量', 'kWh');
        this._triggerNextMeter();
        return;
      }
      this._currentMeterReq = { ...ITEM_META.frozenEnergy, key: 'frozenTime', phase: 'time', pendingCacheKey: cacheKey, addr };
      this.addMeterLog(` 发送 抄读冻结时刻 → ${addr}`);
      this._frozenChainAddr = addr;   // 标记"在途表号"，超时兜底与迟到回包过滤都靠它
      this._armFrozenTimeout(addr);
      await this._sendCmd(firstFrame);
    },

    handleFrozenEnergyChain(addrHex, key, payloadBytes) {
      // 只认「当前在途那块表」的链条回包。
      // 超时放弃后（_frozenChainAddr 已置空或已切到下一块表）到达的迟到回包一律丢弃 ——
      // 否则它会重新往后推进一步，与下一块表的链互相踩（_currentMeterReq 是全局单例）。
      if (this._frozenChainAddr !== addrHex) {
        this.addMeterLog(` 丢弃非在途冻结回包 [${addrHex}]（在途: ${this._frozenChainAddr || '无'}）`, true);
        return;
      }
      const ck = addrHex + '_frozenEnergy';
      if (!this._pending645Phases[ck]) {
        this._pending645Phases[ck] = { time: null, positive: null, negative: null };
      }
      const cache = this._pending645Phases[ck];

      if (key === 'frozenTime') {
        let timeStr = '';
        for (let i = payloadBytes.length - 1; i >= 0; i--) {
          const val = (payloadBytes[i] - 0x33 + 256) % 256;
          timeStr += ((val >> 4) & 0x0F).toString() + (val & 0x0F).toString();
        }
        cache.time = `20${timeStr.slice(0,2)}-${timeStr.slice(2,4)}-${timeStr.slice(4,6)} ${timeStr.slice(6,8)}:${timeStr.slice(8,10)}`;

        this.addMeterLog(` 冻结时刻解析成功 [${cache.time}]，自动触发正向有功日冻结...`);
        const nextKey = 'frozenEnergy';
        const nextFrame = this.build645FullCmd(addrHex, nextKey);
        if (!nextFrame) { this._onFrozenChainLost(addrHex); return; }
        this._currentMeterReq = { ...ITEM_META[nextKey], key: nextKey, addr: addrHex, pendingCacheKey: ck };
        this._armFrozenTimeout(addrHex);   // 进入下一步：重新计时
        this._sendCmd(nextFrame).catch(() => { this._onFrozenChainLost(addrHex); });
      }
      else if (key === 'frozenEnergy') {
        const val = this.parseBCDToFloat645(payloadBytes.slice(0, 4), 100);
        cache.positive = val;
        this.addMeterLog(` 正向日冻结解析成功 [${val}kWh]，自动触发反向有功日冻结...`);
        const nextKey = 'frozenEnergy_neg';
        const nextFrame = this.build645FullCmd(addrHex, nextKey);
        if (!nextFrame) { this._onFrozenChainLost(addrHex); return; }
        this._currentMeterReq = { ...ITEM_META[nextKey], key: nextKey, addr: addrHex, pendingCacheKey: ck };
        this._armFrozenTimeout(addrHex);   // 进入下一步：重新计时
        this._sendCmd(nextFrame).catch(() => { this._onFrozenChainLost(addrHex); });
      }
      else if (key === 'frozenEnergy_neg') {
        const val = this.parseBCDToFloat645(payloadBytes.slice(0, 4), 100);
        cache.negative = val;

        const p = cache.positive ?? 0;
        const n = cache.negative ?? 0;
        const display = `\n冻结时刻: ${cache.time}\n` +
                        `冻结正向有功: ${p.toFixed(2)}kWh\n` +
                        `冻结反向有功: ${n.toFixed(2)}kWh`;
        this._writeMeterResult(addrHex, 'frozenEnergy', display, '冻结电量', 'kWh');
        delete this._pending645Phases[ck];
        this._frozenChainAddr = null;      // 本表链完成，解除在途标记
        this._clearFrozenTimeout();
        this._triggerNextMeter();
      }
    },

    // 冻结链回包超时：3 帧链任一环节没等到回包，就按「已知多少写多少」出占位结果，
    // 并推进下一块表 —— 避免某帧丢包时整条链永久卡死、后面的表一个都不读。
    _armFrozenTimeout(addr) {
      this._clearFrozenTimeout();
      this._frozenChainTimer = setTimeout(() => {
        this._frozenChainTimer = null;
        if (this._frozenChainAddr !== addr) return;   // 已被下一块表/收尾接管，忽略
        this.addMeterLog(` 冻结链回包超时(${FROZEN_TIMEOUT_MS / 1000}s): ${addr}`, true);
        this._onFrozenChainLost(addr);
      }, FROZEN_TIMEOUT_MS);
    },
    _clearFrozenTimeout() {
      if (this._frozenChainTimer) { clearTimeout(this._frozenChainTimer); this._frozenChainTimer = null; }
    },

    // 冻结链中断收尾：用缓存里已拿到的部分拼结果（拿不到的标 --），再推进下一块表。
    // 显示策略（用户要求）：**三项齐全时一个字都不加**；真的等到超时才列出"缺少哪几项"，
    // 而不是笼统地写一句"数据可能不完整"。
    // 刻意保留 _pending645Phases[addr]：迟到回包由 _frozenChainAddr 门禁挡掉，
    // 留着缓存只是让下次 _startFrozenChain645 直接覆盖，避免出现"半新半旧"的缓存。
    _onFrozenChainLost(addr) {
      const ck = addr + '_frozenEnergy';
      const cache = this._pending645Phases[ck] || {};
      const fmt = v => (v === null || v === undefined || isNaN(v)) ? '--' : v.toFixed(2) + 'kWh';

      const missing = [];
      if (!cache.time) missing.push('冻结时刻');
      if (cache.positive === null || cache.positive === undefined) missing.push('冻结正向有功');
      if (cache.negative === null || cache.negative === undefined) missing.push('冻结反向有功');

      let display;
      if (missing.length === 3) {
        // 一项都没拿到（通常是首帧就丢了）：一句话说清，不再罗列三行 --
        display = '\n冻结电量抄读失败（等回包超时）';
      } else {
        // 拿到部分：只点名缺的那几项，其余照常展示
        const warn = missing.length ? `缺少: ${missing.join('、')}（等回包超时）\n` : '';
        display = `\n${warn}冻结时刻: ${cache.time || '--'}\n` +
                  `冻结正向有功: ${fmt(cache.positive)}\n` +
                  `冻结反向有功: ${fmt(cache.negative)}`;
      }
      this.addMeterLog(` 冻结链中断收尾 [${addr}] 缺少: ${missing.length ? missing.join('、') : '无'}`, !!missing.length);
      this._writeMeterResult(addr, 'frozenEnergy', display, '冻结电量', 'kWh');
      this._frozenChainAddr = null;
      this._clearFrozenTimeout();
      this._triggerNextMeter();
    },

    _triggerNextMeter() {
      if (!this._pendingMeterQueue || this._pendingMeterQueue.length === 0) {
        this.addMeterLog('所有表计轮询队列已抄读完成'); return;
      }
      const meter = this._pendingMeterQueue.shift();
      const addr = meter.addr;
      const protocol = meter.protocol || '645';
      const type = this._pendingMeterType;
      const meta = ITEM_META[type];
      if (!meta) return;
      this.addMeterLog(`队列调度: 开始抄读 [${addr}](${protocol}) 剩余:${this._pendingMeterQueue.length}`);

      // 645 冻结电量：每块表都必须从「冻结时刻」重新起三帧链；
      // 698 冻结电量走单帧 50040200（下方统一按协议组帧）
      if (type === 'frozenEnergy' && protocol !== '698') {
        this._startFrozenChain645(addr);
        return;
      }

      const frame = this._buildFullCmdByProtocol(addr, type, protocol);
      if (!frame) { this._triggerNextMeter(); return; }
      this._currentMeterReq = { ...meta, key: type, protocol };
      this.addMeterLog(` 发送 ${meta.label} → ${addr}(${protocol})`);
      this._sendCmd(frame);
    },

    // ========== 解析：0x52 智能剥壳 ==========
    parseMeterResponseSmart(rawHex, data) {
      console.log('[SMART] 进入 pType=', data[6]?.toString(16), ' data长:', data.length);
      if (data.length < 8) { this.addMeterLog('响应数据过短', true); return; }
      const addrHex = bytesToHexNoSpace(data.slice(0, 6));
      const pType = data[6];
      // 掌机在连续抄读后可能以 FF 携带两段完整 645 回包（现场抓包：电压+电流）。
      // 优先按帧内 DI 找本次请求项，不能把 FF 当 698 去找 GetResponse。
      if (pType === 0xFF) {
        const selectedMeter = this.meterNumbers.find(m => (m.addr || '').replace(/[^0-9A-Fa-f]/g, '').toUpperCase() === addrHex);
        if (!selectedMeter || selectedMeter.protocol === '698') {
          this.addMeterLog(` 忽略非当前645表的组合回包: ${addrHex}`, true);
          return;
        }
        const frames = extract645Frames(data.slice(7));
        const expectedKey = this._currentMeterReq && this._currentMeterReq.key;
        const matched = frames.find(frame => {
          const meta = lookupMeta645(frame);
          return meta && meta.key === expectedKey && bytesToHexNoSpace(frame.slice(1, 7).reverse()) === addrHex;
        });
        this.addMeterLog(` 电表: ${addrHex}  组合回包: ${frames.length} 帧645${matched ? `，匹配${expectedKey}` : '，无当前请求项'}`);
        if (matched) this._handle645Response(matched, addrHex);
        return;
      }
      this.addMeterLog(` 电表: ${addrHex}  协议: ${pType === 0x02 ? 'DLT645' : 'DLT698'}`);

      if (pType === 0x02) {
        this._handle645Response(data.slice(7), addrHex);
        return;
      }

      // 698 协议 — 剥 FE 唤醒码 + 帧定位
      const pure698 = stripWakeupFE(data.slice(7));
      const endIdx698 = pure698.lastIndexOf(0x16);
      const mFrame = (pure698[0] === 0x68 && endIdx698 !== -1) ? pure698.slice(0, endIdx698 + 1) : null;
      if (!mFrame || mFrame.length < 4) {
        this.addMeterLog(' 698 帧定位失败 (未找到68...16)', true);
        return;
      }
      console.log('[698诊断] mFrame长:', mFrame.length, ' 前10:', mFrame.slice(0,10));

      let meta698 = lookupMeta698(mFrame) || this._currentMeterReq;
      console.log('[698诊断] meta698:', JSON.stringify(meta698));
      if (!meta698) { this.addMeterLog('⚠️ OAD 反查失败, 丢弃', true); return; }

      // ===== 698 日冻结 50040200 拦截分支（原始帧扫描，不经过 _parse698Response）=====
      if (meta698.oad === '50040200') {
        // 纯解析（剥 APDU + 安全壳 + 提取时间 + 扫描电量数据块）已下沉到 parse698FrozenEnergy
        const frozen = parse698FrozenEnergy(mFrame);

        // A1. 异常检测：仅检查 APDU 首字节是否为 0xEE(ERROR-Response)
        if (frozen.abnormal) {
          this.addMeterLog(` [表号:${addrHex}] 电表返回日冻结异常 (数据不存在/无冻结记录)`);
          this._writeMeterResult(addrHex, 'frozenEnergy', `❌ 抄读失败 (数据不存在/无冻结记录)`, '冻结电量', 'kWh');
          this._triggerNextMeter();
          return;
        }

        // D. 写出结果并推进队列 [INDEX_0]
        const display = '\n冻结时刻: ' + frozen.formattedTime + '\n' +
                        '冻结正向有功: ' + frozen.posVal + 'kWh\n' +
                        '冻结反向有功: ' + frozen.negVal + 'kWh';
        this._writeMeterResult(addrHex, 'frozenEnergy', display, '冻结电量', 'kWh');
        this._triggerNextMeter();
        return;
      }

      const parsed = this._parse698Response(mFrame, meta698.oad);
      console.log('[698诊断] parsed:', JSON.stringify(parsed));
      console.log('[698诊断] addrHex:', addrHex);
      if (parsed.success) {
        if ((meta698.key === 'currentEnergy' || meta698.key === 'currentEnergy_neg') && parsed.values && parsed.values.length >= 5) {
          this.handleCurrentEnergyChain(addrHex, meta698.key, parsed.values[0] / meta698.scale, 'kWh', '698');
          return;
        }
        const sc = meta698.scale, unit = meta698.unit;
        let display = '';
        if (parsed.rawValue !== undefined) {
          const phases = format698ThreePhase(parsed, sc);
          display = 'A:' + phases[0] + unit + ' B:' + phases[1] + unit + ' C:' + phases[2] + unit;
        } else {
          display = '解析失败';
        }
        this.addMeterLog(` [表号:${addrHex}] ${meta698.label}: ${display}`);
        this._writeMeterResult(addrHex, meta698.key, display, meta698.label, unit);
      } else {
        if (this._handleRetryIfNeeded(parsed, addrHex)) return;
        this.addMeterLog(` [表号:${addrHex}] ${meta698.label}: ${parsed.error || '解析失败'}`, true);
        this._writeMeterResult(addrHex, meta698.key || this.activeActionBtn, parsed.error || '解析失败', meta698.label || '数据', '');
      }
    },

    _handle645Response(bytes, addrHex) {
      const pure645 = stripWakeupFE(bytes);
      if (pure645.length < 12 || pure645[0] !== 0x68 || pure645[7] !== 0x68) {
        this.addMeterLog(' 645 剥壳失败', true);
        return;
      }
      const dataLen = pure645[9];
      let reqItem = lookupMeta645(pure645) || this._currentMeterReq;
      if (!reqItem) {
        this.addMeterLog('DI 反查失败，丢弃', true);
        return;
      }
      reqItem = { ...reqItem };
      if (this._currentMeterReq && this._currentMeterReq.pendingCacheKey) {
        reqItem.phase = this._currentMeterReq.phase;
        reqItem.pendingCacheKey = this._currentMeterReq.pendingCacheKey;
        reqItem.label = reqItem.label || this._currentMeterReq.label;
      }
      this._parseMeterValue645(pure645, dataLen, addrHex, reqItem);
    },

    // ========== 698 响应解析 / BCD / 错误码（转发到公共模块） ==========
    _parse698Response(mFrame, oad) { return _parse698ResponseFn(mFrame, oad); },
    parseBCDToFloat645(bytes, sc) { return _parseBCDToFloat645(bytes, sc); },
    translate645Error(errCode) { return _translate645Error(errCode); },

    _parseMeterValue645(pure645, dataLen, addrHex, reqItem) {
      const frame = parse645MeterFrame(pure645);
      const ck = reqItem.pendingCacheKey;
      const targetAddr = reqItem.addr || addrHex;

      if (frame.abnormal || frame.dataLen <= 4) {
        const errText = frame.errText;

        if (ck && this._pending645Phases[ck]) {
          const cache = this._pending645Phases[ck];
          if (cache && cache.time) {
            const p = cache.positive !== null ? cache.positive + 'kWh' : '--';
            const n = cache.negative !== null ? cache.negative + 'kWh' : '--';
            const display = `\n冻结时刻: ${cache.time}\n冻结正向: ${p}\n冻结反向: ${n} (因${errText})`;
            this._writeMeterResult(targetAddr, reqItem.key, display, reqItem.label, 'kWh');
          }
          delete this._pending645Phases[ck];
        } else {
          this._writeMeterResult(targetAddr, reqItem.key, `抄读失败 (${errText})`, reqItem.label, reqItem.unit);
        }
        this._triggerNextMeter();
        return;
      }
      if (frame.dataLen <= 4) return;
      const valueBytes = frame.valueBytes;
      const sc = reqItem.scale, unit = reqItem.unit;

      // === 路径A：三相电压数据块 (0201FF00, 6B) ===
      if (reqItem.key === 'voltage' && valueBytes.length >= 6) {
        const { a: uA, b: uB, c: uC } = extract645ThreePhase(valueBytes, 'voltage');
        const fmt = v => (v === null || isNaN(v)) ? '--' : v + 'V';
        this._writeMeterResult(targetAddr, reqItem.key, `A:${fmt(uA)} B:${fmt(uB)} C:${fmt(uC)}`, reqItem.label, unit);
        this._triggerNextMeter();
        return;
      }

      // === 路径B：三相电流数据块 (0202FF00, 9B) ===
      if (reqItem.key === 'current' && valueBytes.length >= 9) {
        const { a: iA, b: iB, c: iC } = extract645ThreePhase(valueBytes, 'current');
        const fmt = v => (v === null || isNaN(v)) ? '--' : v + 'A';
        this._writeMeterResult(targetAddr, reqItem.key, `A:${fmt(iA)} B:${fmt(iB)} C:${fmt(iC)}`, reqItem.label, unit);
        this._triggerNextMeter();
        return;
      }

      // === 路径C：普通单值 BCD 解码 ===
      const val = this.parseBCDToFloat645(valueBytes, sc);
      if (val === null || isNaN(val)) { this.addMeterLog(' BCD校验失败', true); this._triggerNextMeter(); return; }

      // === 路径C.1：当前电能正/反归集 ===
      if (reqItem.key === 'currentEnergy' || reqItem.key === 'currentEnergy_neg') {
        this.handleCurrentEnergyChain(targetAddr, reqItem.key, val, unit, '645');
        return;
      }

      // === 路径C.2：日冻结三帧时序链收集 ===
      if (ck && this._pending645Phases[ck]) {
        this.handleFrozenEnergyChain(targetAddr, reqItem.key, valueBytes);
        return;
      }

      // === 路径D：普通单帧数据写入 ===
      this._writeMeterResult(targetAddr, reqItem.key, val + unit, reqItem.label || reqItem.key, unit);
      this._triggerNextMeter();
    },

    _writeMeterResult(addrHex, key, display, label, unit) {
      const newMap = { ...this.meterResultsMap };
      if (!newMap[addrHex]) newMap[addrHex] = {};
      newMap[addrHex] = { ...newMap[addrHex], [key]: { display, label, unit } };
      this.meterResultsMap = newMap;
      this.reading = false;          // 抄读结束（成功或失败都算一次完成）
      this._clearReadGuard();
      // 失败提示：结果内容含失败/超时/无响应关键字时，状态行显示「抄读失败」+ toast；
      // 成功则状态行（正在抄读中）自动消失
      if (/失败|超时|无响应/.test(display || '')) {
        this.readStatus = 'failed';
        uni.showToast({ title: '抄表失败', icon: 'none', duration: 2200 });
      } else {
        this.readStatus = '';
      }
    },

    // 抄读兜底超时：单帧抄读发出后若迟迟无回包/解析失败未写结果，超时判定失败，
    // 避免「正在抄读中」卡死。冻结链自身有超时，不启动此兜底。
    _armReadGuard(type, addr) {
      this._clearReadGuard();
      this._readGuardTimer = setTimeout(() => {
        this._readGuardTimer = null;
        if (!this.reading) return;   // 已有结果，无需兜底
        this.reading = false;
        const cur = this.meterResultsMap[addr];
        if (!cur || !cur[type]) {
          const meta = ITEM_META[type];
          this._writeMeterResult(addr, type, '抄读失败 (无响应)', meta ? meta.label : '数据', '');
          // _writeMeterResult 内部会检测失败关键字并弹 toast
        }
      }, READ_GUARD_MS);
    },
    _clearReadGuard() {
      if (this._readGuardTimer) { clearTimeout(this._readGuardTimer); this._readGuardTimer = null; }
    },

    _write53FailResult(addrHex) {
      const req = this._currentMeterReq;
      const label = req ? req.label : '抄读';
      this._writeMeterResult(addrHex, req ? req.key : 'fail', '抄读失败', label, '-');
    },

    // 发送 0x53 分组帧，并记录本组的分段号（帧第 7 字节，下标 6）
    // 分段号是协议自带的，用来在回包时判断"这一包是不是我正在等的那一组"
    async _send53Frame(frame) {
      this._current53Seg = frame[6];
      await this._sendCmd(frame);
    },

    // 0x53 分组队列推进：发送下一组，全部完成则收尾；并挂载/清理分组超时保护
    _advance53Queue() {
      if (!this._pending53Queue) return;            // 单帧/单表模式不处理
      if (this._pending53Queue.length > 0) {
        const nextFrame = this._pending53Queue.shift();
        this.addMeterLog(` 0x53 发送下一组(剩余 ${this._pending53Queue.length} 组)...`);
        this._send53Frame(nextFrame);
        this._arm53GroupTimeout();
      } else {
        this.addMeterLog(' 0x53 所有分组抄读完成');
        this._pending53Queue = null;
        this._current53Seg = null;
        this._clear53GroupTimeout();
      }
    },
    // 分组超时保护：本组在超时时间内无回包则跳过，发送下一组，避免整轮卡死
    // 实测回包要 5~10s，故给足 25s；超时后该组的迟到回包会被段号校验挡掉
    _arm53GroupTimeout() {
      this._clear53GroupTimeout();
      this._pending53Timer = setTimeout(() => {
        this._pending53Timer = null;
        this.addMeterLog(` 0x53 分组超时(${SEG53_TIMEOUT_MS / 1000}s)，跳过本组发下一组`, true);
        this._advance53Queue();
      }, SEG53_TIMEOUT_MS);
    },
    _clear53GroupTimeout() {
      if (this._pending53Timer) { clearTimeout(this._pending53Timer); this._pending53Timer = null; }
    },

    // ========== 解析：0x53 多表回包 ==========
    parse0x53Response(data) {
      if (!data || data.length < 3) { this._clear53GroupTimeout(); return; }
      if (data.length === 1) {
        this._clear53GroupTimeout();
        const msgs = { 0x00: '正在抄表请等待', 0xFF: '输入数据长度不足', 0xFE: '分段总数或分段数错误', 0xFD: '分段电表数错误' };
        this.addMeterLog(msgs[data[0]] || `失败码 0x${data[0].toString(16)}`, true);
        this._advance53Queue();   // 本段失败也要继续下一组
        return;
      }
      const { currentSegment, meterCount, packets, overflowAddr } = parse53SubPackets(data);

      // 段号校验：分组超时后迟到的回包（段号 ≠ 当前在等）直接丢弃 ——
      // 既不取消本组的超时保护，也不推进队列，否则会多推进一组、把两组数据串着解析
      if (this._current53Seg !== null && currentSegment !== this._current53Seg) {
        this.addMeterLog(` 0x53 忽略迟到回包：段号 ${currentSegment} ≠ 当前在等 ${this._current53Seg}`, true);
        return;
      }
      this._clear53GroupTimeout();   // 确认是本组回包，取消超时保护
      this.addMeterLog(` 0x53 回包: ${meterCount} 个电表`);

      for (const pkt of packets) {
        const addrHex = pkt.addrHex;
        const protoType = pkt.protoType;
        const subFrame = pkt.subFrame;

        if (pkt.isFailed) {
          this.addMeterLog(` [${addrHex}] 抄读失败(无响应)`, true);
          this._writeMeterResult(addrHex, this.activeActionBtn, '抄读失败 (无响应)', '数据', '');
          continue;
        }
        if (protoType === 0x02) {
          // 645: 剥 FE 唤醒码 + 结构校验
          const pure645 = stripWakeupFE(subFrame);
          if (pure645.length < 12 || pure645[0] !== 0x68 || pure645[7] !== 0x68) {
            this._writeMeterResult(addrHex, this.activeActionBtn, '抄读失败', '数据', '');
            continue;
          }
          const dLen = pure645[9];
          const meta = ITEM_META[this.activeActionBtn] || {};
          this._parseMeterValue645(pure645, dLen, addrHex, { ...meta, key: this.activeActionBtn });
        } else if (protoType === 0x03) {
          const pure698 = stripWakeupFE(subFrame);
          if (pure698.length < 12 || pure698[0] !== 0x68) {
            this._writeMeterResult(addrHex, this.activeActionBtn, '抄读失败', '数据', '');
            continue;
          }
          const meta698 = lookupMeta698(pure698) || this._currentMeterReq;
          if (!meta698 || !meta698.oad) {
            this._writeMeterResult(addrHex, this.activeActionBtn, '抄读失败', '数据', '');
            continue;
          }
          const parsed = this._parse698Response(pure698, meta698.oad);
          if (parsed.success && parsed.rawValue !== undefined) {
            const sc = meta698.scale, unit = meta698.unit;
            const phases = format698ThreePhase(parsed, sc);
            const display = 'A:' + phases[0] + unit + ' B:' + phases[1] + unit + ' C:' + phases[2] + unit;
            this._writeMeterResult(addrHex, meta698.key, display, meta698.label, unit);
          } else {
            if (parsed && this._handleRetryIfNeeded(parsed, addrHex)) continue;
            this._writeMeterResult(addrHex, this.activeActionBtn, '抄读失败', '数据', '');
          }
        }
      }
      if (overflowAddr) this.addMeterLog(` 0x53 子包 ${overflowAddr} 长度越界`, true);
      this._advance53Queue();   // 本段全部表解析完，发送下一组
    },

  },
};
</script>

<style scoped>
.container { display: flex; flex-direction: column; min-height: 100vh; background-color: #f2f4f8; }
.status-bar { width: 100%; background: #ffffff; flex-shrink: 0; }
.top-bar { display: flex; justify-content: space-between; align-items: center; padding: 20rpx 24rpx; background: #2563EB; height: 88rpx; flex-shrink: 0; }
.back-btn { font-size: 36rpx; color: #fff; min-width: 80rpx; line-height: 1; }
.title { font-size: 34rpx; font-weight: 600; color: #fff; text-align: center; flex: 1; letter-spacing: 2rpx; }
.top-bar-placeholder { min-width: 80rpx; }
.main-content { flex: 1; overflow-y: auto; padding: 24rpx 24rpx 60rpx; }

.card { background: #fff; border-radius: 24rpx; padding: 28rpx; margin-bottom: 24rpx; box-shadow: 0 2rpx 12rpx rgba(15, 23, 42, 0.05); }
.card-title { display: flex; align-items: center; gap: 14rpx; font-size: 30rpx; font-weight: 600; margin-bottom: 24rpx; color: #1e293b; }
.card-title::before { content: ''; width: 8rpx; height: 30rpx; border-radius: 4rpx; background: #2563EB; }
.card-title-sub { margin-left: auto; font-size: 22rpx; font-weight: 500; color: #2563EB; background: #eff6ff; padding: 4rpx 16rpx; border-radius: 999rpx; }

/* ① 抄读项目（滚轮选择器） */
.read-selector-card { padding: 12rpx 0; overflow: hidden; }
.read-picker { width: 100%; height: 144rpx; }
.read-picker-item { height: 72rpx; line-height: 72rpx; text-align: center; font-size: 30rpx; color: #64748b; }

/* ② 电表地址（多表输入，每行独立协议） */
.meter-row { display: flex; align-items: center; gap: 12rpx; margin-bottom: 14rpx; }
.meter-input { flex: 1; height: 76rpx; border: 2rpx solid #e2e8f0; border-radius: 12rpx; padding: 0 18rpx; font-size: 28rpx; background: #f8fafc; box-sizing: border-box; letter-spacing: 1rpx; }
.proto-switch { display: flex; gap: 6rpx; flex-shrink: 0; }
.proto-btn { width: 74rpx; height: 76rpx; line-height: 76rpx; text-align: center; font-size: 26rpx; font-weight: 600; border-radius: 12rpx; background: #f1f5f9; color: #94a3b8; }
.proto-btn.active { background: #2563EB; color: #fff; }
.btn-cam { width: 76rpx; height: 76rpx; border-radius: 12rpx; background: #2563EB; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
.btn-cam:active { background: #1d4ed8; }
.btn-del { width: 56rpx; height: 56rpx; border-radius: 50%; background: #fef2f2; color: #dc2626; font-size: 34rpx; line-height: 56rpx; text-align: center; flex-shrink: 0; }
.btn-add { width: 100%; height: 72rpx; line-height: 72rpx; border: 2rpx dashed #cbd5e1; background: #f8fafc; color: #64748b; font-size: 28rpx; border-radius: 12rpx; text-align: center; }
.btn-add::after { border: none; }

/* ③ 结果窗口 */
.result-card { display: flex; flex-direction: column; }
.result-scroll { height: 520rpx; }
.placeholder { font-size: 26rpx; color: #94a3b8; text-align: center; padding: 100rpx 0; }
.result-meter-block { margin-bottom: 16rpx; padding: 18rpx 20rpx; background: #f8fafc; border-radius: 14rpx; border-left: 6rpx solid #2563EB; }
.result-meter-title { font-size: 27rpx; font-weight: 600; color: #1e293b; margin-bottom: 8rpx; }
.result-item { font-size: 26rpx; color: #475569; padding: 3rpx 0; white-space: pre-line; line-height: 1.5; }

/* 状态行：固定在结果内容底部，不覆盖已有结果 */
.status-line { display: flex; align-items: center; justify-content: center; gap: 14rpx; padding: 20rpx 0 8rpx; }
.status-text { font-size: 27rpx; font-weight: 500; }
.status-reading .status-text { color: #2563EB; }
.status-failed { padding-bottom: 20rpx; }
.status-failed .status-text { color: #dc2626; font-weight: 600; }
.spinner { width: 30rpx; height: 30rpx; border: 4rpx solid #dbeafe; border-top-color: #2563EB; border-radius: 50%; animation: spin 0.8s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }

/* ④ 操作按钮：抄读中背景保持蓝色，仅文字切换，避免跳动 */
.action-row { display: flex; gap: 24rpx; margin-top: 8rpx; padding-bottom: env(safe-area-inset-bottom); }
.btn-start { flex: 1.4; height: 92rpx; line-height: 92rpx; font-size: 32rpx; font-weight: 600; background: #2563EB; color: #fff; border-radius: 18rpx; border: none; letter-spacing: 2rpx; box-shadow: 0 6rpx 16rpx rgba(37, 99, 235, 0.25); }
.btn-start::after { border: none; }
.btn-start:active { background: #1d4ed8; transform: scale(0.98); }
.btn-start[disabled] { opacity: 0.5; }
.btn-clear { flex: 1; height: 92rpx; line-height: 92rpx; font-size: 30rpx; font-weight: 500; background: #fff; color: #64748b; border: 2rpx solid #e2e8f0; border-radius: 18rpx; }
.btn-clear::after { border: none; }
.btn-clear:active { background: #f1f5f9; }

/* 搜表区（0x22） */
.search-section { margin-top: 24rpx; padding-top: 24rpx; border-top: 2rpx solid #f1f5f9; }
.search-section-title { font-size: 28rpx; font-weight: 600; color: #1e293b; margin-bottom: 16rpx; padding-left: 18rpx; position: relative; }
.search-section-title::before { content: ''; position: absolute; left: 0; top: 50%; transform: translateY(-50%); width: 8rpx; height: 26rpx; border-radius: 4rpx; background: #2563EB; }
.search-btn-row { display: flex; gap: 12rpx; margin-bottom: 12rpx; }
.btn-detect { flex: 1; height: 72rpx; line-height: 72rpx; font-size: 26rpx; font-weight: 500; background: #2563EB; color: #fff; border-radius: 12rpx; border: none; padding: 0; }
.btn-detect::after { border: none; }
.btn-detect[disabled] { opacity: 0.45; }
.btn-detect.btn-searching { background: #1d4ed8; }
.btn-stop { background: #fff; color: #dc2626; border: 2rpx solid #fecaca; }
.btn-detect-clear { background: #fff; color: #64748b; border: 2rpx solid #e2e8f0; }
.btn-export { background: #eff6ff; color: #2563EB; border: 2rpx solid #bfdbfe; }
.search-status { display: block; text-align: center; font-size: 24rpx; margin-bottom: 10rpx; }
.search-status-green { color: #16a34a; }
.search-status-blue { color: #2563EB; }
.search-status-gray { color: #94a3b8; }
.node-panel { margin-top: 6rpx; }
.node-panel-head { display: flex; align-items: center; gap: 12rpx; margin-bottom: 10rpx; }
.node-panel-search { flex: 1; height: 68rpx; border: 2rpx solid #e2e8f0; border-radius: 12rpx; padding: 0 18rpx; font-size: 26rpx; background: #f8fafc; box-sizing: border-box; }
.selected-count { font-size: 24rpx; color: #64748b; flex-shrink: 0; }
.btn-insert { flex-shrink: 0; height: 68rpx; line-height: 68rpx; padding: 0 22rpx; font-size: 26rpx; font-weight: 500; background: #2563EB; color: #fff; border-radius: 12rpx; border: none; }
.btn-insert::after { border: none; }
.btn-insert[disabled] { opacity: 0.45; }
.node-table-header { display: flex; align-items: center; background: #f8fafc; border-radius: 10rpx 10rpx 0 0; padding: 12rpx 10rpx; border: 1rpx solid #eef2f7; }
.th { font-size: 22rpx; color: #94a3b8; }
.th-check { flex: 0 0 48rpx; }
.th-mac { flex: 1; text-align: center; }
.th-nid { flex: 0 0 120rpx; text-align: center; }
.th-rssi { flex: 0 0 110rpx; text-align: center; }
.node-list-scroll { max-height: 360rpx; border: 1rpx solid #eef2f7; border-top: none; border-radius: 0 0 10rpx 10rpx; }
.node-table-row { display: flex; align-items: center; padding: 14rpx 10rpx; border-bottom: 1rpx solid #f1f5f9; }
.node-table-row.row-alt { background: #fafbfc; }
.td { font-size: 24rpx; }
.td-check { flex: 0 0 48rpx; }
.td-mac { flex: 1; text-align: center; font-family: monospace; color: #185FA5; }
.td-nid { flex: 0 0 120rpx; text-align: center; color: #64748b; }
.td-rssi { flex: 0 0 110rpx; text-align: center; font-weight: 600; color: #16a34a; }
.checkbox { width: 36rpx; height: 36rpx; border: 2rpx solid #cbd5e1; border-radius: 8rpx; display: flex; align-items: center; justify-content: center; font-size: 22rpx; color: transparent; }
.checkbox.checked { background: #2563EB; border-color: #2563EB; color: #fff; }
.modal-empty { text-align: center; padding: 30rpx; color: #94a3b8; font-size: 24rpx; }
</style>
