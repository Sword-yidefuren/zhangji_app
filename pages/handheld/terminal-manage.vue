<template>
  <view class="container">
    <!-- 状态栏占位（对齐调试宝原生导航栏高度） -->
    <view class="status-bar" :style="{height: (statusBarHeight + 44) + 'px'}"></view>
    <view class="top-bar">
      <view class="back-btn"><nav-back /></view>
      <text class="title">终端管理</text>
    </view>

    <scroll-view class="main-content" scroll-y="true">
      <view class="page-content">
      <!-- ===== 区域一：启动按键 ===== -->
      <view class="card">
        <view class="card-title">
          <text class="card-title-text">读取从节点</text>
        </view>
        <view class="serial-select">
          <text class="serial-label">串口选择：</text>
          <view class="radio-group">
            <view class="radio-item" @click="serialPort=4" :class="{active: serialPort===4}">
              <text class="radio-dot">{{ serialPort===4 ? '' : '' }}</text>
              <text class="radio-text">485（串口4）</text>
            </view>
            <view class="radio-item" @click="serialPort=1" :class="{active: serialPort===1}">
              <text class="radio-dot">{{ serialPort===1 ? '' : '' }}</text>
              <text class="radio-text">232（串口1）</text>
            </view>
          </view>
        </view>
        <button
          class="btn-detect"
          :class="{ 'btn-searching': status === 'listening' || status === 'polling' }"
          :disabled="status === 'listening' || status === 'polling'"
          @click="startListen"
        >
          {{ status === 'listening' ? '侦听中...' : status === 'polling' ? '轮询进度...' : status === 'ready' ? '已就绪' : '启动读取从节点' }}
        </button>
        <text class="status-text" v-if="status === 'ready'">共 {{ totalNodes }} 个节点</text>
        <text class="status-text" v-if="status === 'listening'">正在启动侦听，请稍等...</text>
        <text class="status-text" v-if="status === 'polling'">正在读取进度，请稍等...</text>
      </view>

      <!-- ===== 区域二：节点列表（翻页） ===== -->
      <view class="card" v-if="nodeList.length > 0">
        <view class="card-title">
          <text class="card-title-text">节点列表</text>
          <view style="display:flex;align-items:center;gap:12rpx;">
            <text class="total-info">共 {{ nodeList.length }} 个节点</text>
            <button class="btn-export" @click="exportAllNodes">导出全部</button>
          </view>
        </view>
        <scroll-view class="node-table-scroll" scroll-y="true">
        <view class="node-table" v-if="status === 'ready'">
          <!-- 表头 -->
          <view class="node-table-header">
            <text class="expand-btn-placeholder"></text>
            <text class="th th-mac">电表地址</text>
            <text class="th th-online">网络</text>
            <text class="th th-level">层级</text>
            <text class="th th-ptei">代理TEI</text>
            <text class="th th-tei">TEI</text>
            <text class="th th-role">角色</text>
          </view>
          <!-- 数据行 -->
          <view v-for="(node, idx) in nodeList" :key="node.mac" class="node-table-row-wrapper">
            <view class="node-table-row" :class="{ 'row-alt': idx % 2 === 1 }" @click="toggleExpand(node.mac)">
              <text class="expand-btn">{{ node.expanded ? '' : '' }}</text>
              <text class="td td-mac">{{ node.mac }}</text>
              <text class="td td-online">{{ node.onlineText }}</text>
              <text class="td td-level">{{ node.level }}</text>
              <text class="td td-ptei">{{ node.proxyTei }}</text>
              <text class="td td-tei">{{ node.tei }}</text>
              <text class="td td-role">{{ node.roleText }}</text>
            </view>
            <!-- 展开描述符面板 -->
            <view v-if="node.expanded" class="node-desc-panel">
              <view class="desc-row">
                <text class="desc-kv desc-kv-long" selectable="true">芯片ID={{ node.descMap.id || '-' }}</text>
              </view>
              <view class="desc-row">
                <text class="desc-kv desc-kv-long" selectable="true">模块ID={{ node.descMap.mid || '-' }}</text>
              </view>
            </view>
          </view>
        </view>
        </scroll-view>
      </view>

      <!-- ===== 侦听测量点档案 ===== -->
      <view class="card">
        <view class="card-title">
          <text class="card-title-text">侦听测量点档案</text>
          <view style="display:flex;align-items:center;gap:12rpx;" v-if="adResult.nodes.length">
            <text class="total-info">共 {{ adResult.nodes.length }} 个</text>
            <button class="btn-export" @click="exportAdNodes">导出全部</button>
          </view>
        </view>
        <view class="serial-select">
          <text class="serial-label">串口选择：</text>
          <view class="radio-group">
            <view class="radio-item" @click="serialPort=4" :class="{active: serialPort===4}">
              <text class="radio-dot">{{ serialPort===4 ? '' : '' }}</text>
              <text class="radio-text">485（串口4）</text>
            </view>
            <view class="radio-item" @click="serialPort=1" :class="{active: serialPort===1}">
              <text class="radio-dot">{{ serialPort===1 ? '' : '' }}</text>
              <text class="radio-text">232（串口1）</text>
            </view>
          </view>
        </view>
        <button class="btn-detect"
          :class="{ 'btn-searching': acStatus !== 'idle' && acStatus !== 'ready' }"
          @click="acStatus === 'idle' || acStatus === 'ready' ? startAcListen() : cancelAcListen()">
          {{ acStatus === 'idle' ? '侦听测量点档案' : acStatus === 'queryCco' ? '取消侦听' : acStatus === 'starting' ? '取消侦听' : acStatus === 'polling' ? '取消侦听' : acStatus === 'ready' ? '已就绪' : '侦听测量点档案' }}
        </button>
        <text class="status-text" v-if="acStatus === 'queryCco'">正在查询 CCO MAC...</text>
        <text class="status-text" v-if="acStatus === 'starting'">正在启动侦听...</text>
        <text class="status-text" v-if="acStatus === 'polling'">正在侦听中...</text>
        <text class="status-text" v-if="acStatus === 'queryCount'">正在查询档案数量...</text>
        <text class="status-text" v-if="acStatus === 'ready' && aeCount > 0">已就绪  共{{ aeCount }}个测量点</text>
        <!-- AD 结果表格 -->
        <view v-if="acStatus === 'ready' && adResult.nodes.length" style="margin-top:16rpx;">
          <scroll-view class="node-table-scroll" scroll-y="true" style="max-height:400rpx;">
            <view class="rth-row">
              <text v-for="h in adResult.headers" :key="h" class="rth">{{ h }}</text>
            </view>
            <view v-for="(n,i) in adResult.nodes" :key="i" class="rtr-row" :class="{ 'rtr-alt': i%2===1 }">
              <text v-for="h in adResult.headers" :key="h" class="rtd" :style="h === '地址' && n['地址异常'] ? 'color:#e74c3c' : ''">{{ n[h] != null ? n[h] : '-' }}</text>
            </view>
          </scroll-view>
        </view>
        <view v-if="acStatus === 'ready' && !adResult.nodes.length && aeCount > 0">
          <text class="status-text">正在获取测量点信息...</text>
        </view>
      </view>

      <!-- ===== 区域三：清除按键 ===== -->
      <view class="card">
        <view class="card-title">
          <text class="card-title-text">清除档案</text>
        </view>
        <button class="btn-red" @click="clearArchive">清除档案</button>
      </view>

      <!-- ===== 抓包日志（复用公共组件 packet-log） ===== -->
      <packet-log :manager="$bluetoothManager" />
      </view>
    </scroll-view>
  </view>
</template>

<script>
  import authCheck from '@/common/app-mixin.js';
  import PacketLog from '@/components/packet-log.vue';
  import { exportTextToFile } from '@/common/log-export.js';

  const ONLINE_MAP = { 0: '不在网', 1: '在网', 2: '网络无节点' };
  const ROLE_MAP = { 0x0: '无效', 0x1: 'STA', 0x2: 'PCO', 0x3: '保留', 0x4: 'CCO' };

  export default {
    components: { PacketLog },
    mixins: [authCheck],
    data() {
      return {
        //  终端管理 
        status: 'idle',         // idle | listening | polling | ready
        totalNodes: 0,
        allNodeData: [],         // 全量节点数据[{mac, onlineStatus, level}]
        nodeList: [],            // 全部节点
        _fetchAll: false,        // 批量拉取中
        _fetchPage: 0,           // 批量拉取当前页
        pollTimer: null,
        _a8Timeout: null,        // 启动读取的兜底超时（现场实测回包可延迟到 14 秒）
        _a8ListenStarted: false,   // 区分 0x01 是"配置成功"还是"任务完成"
        serialPort: 4,             // 485=4, 232=1
        ccoMac: null,              // 查询到的 CCO MAC 地址
        _a8QueryCco: false,        // 是否正在查询 CCO MAC
        // AC 侦听测量点档案
        acStatus: 'idle',
        acCcoMac: null,
        _acQueryCco: false,
        _acPollTimer: null,
        acTotalNodes: 0,
        adBatchSize: 6,
        _adPage: 0,
        _adTotalPages: 0,
        _adAllNodes: [],
        aeCount: 0,
        adResult: { title: '', stats: {}, headers: [], nodes: [] },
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
        console.log('【页面收到广播】terminal-manage.vue', res.hexString);
        const hexStr = res.hexString?.replace(/\s/g, '').toUpperCase() || '';
        if (!hexStr.startsWith('AA')) return;

        const bytes = [];
        for (let i = 0; i < hexStr.length; i += 2) bytes.push(parseInt(hexStr.substr(i, 2), 16));
        if (bytes.length < 5) return;

        const funcCode = bytes[2];
        const dataLen  = (bytes[3] << 8) | bytes[4];
        const data     = bytes.slice(5, 5 + dataLen);

        if (funcCode === 0xA8) { this.handleA8Response(data); }
        else if (funcCode === 0xAA) { this.handleAaResponse(data); }
        else if (funcCode === 0xAB) { this.handleAbResponse(data); }
        else if (funcCode === 0xA9) { this.handleA9Response(data); }
        else if (funcCode === 0xAC) { this.handleAcResponse(data); }
        else if (funcCode === 0xAD) { this.handleAdResponse(data); }
        else if (funcCode === 0xAE) { this.handleAeResponse(data); }

        const bm2 = this.$bluetoothManager;
        if (bm2 && typeof bm2.processReceivedValue === 'function') {
          bm2.processReceivedValue(res.value, res.deviceId);
        }
      };
      uni.$on('GLOBAL_BLE_DATA_RECEIVED', this._globalBleHandler);
    },
    onUnload() {
      this.stopPoll();
      if (this._a8Timeout) { clearTimeout(this._a8Timeout); this._a8Timeout = null; }
      if (this._globalBleHandler) { uni.$off('GLOBAL_BLE_DATA_RECEIVED', this._globalBleHandler); }
    },
    methods: {
      goBack() { uni.navigateBack(); },
      checkConnection() {
        const bm = this.$bluetoothManager;
        if (!bm || !bm.getConnectionStatus().isConnected) {
          uni.showToast({ title: '请先连接蓝牙', icon: 'none' }); return false;
        }
        return true;
      },
      getDeviceId() { return this.$bluetoothManager?.getConnectionStatus().connectedDevice; },

      async sendHex(hexStr) {
        const did = this.getDeviceId();
        if (!did) return;
        await this.$bluetoothManager.sendCommandToDevice(did, hexStr);
      },

      // ==================== A8: 启动读取从节点 ====================
      async startListen() {
        if (!this.checkConnection()) return;
        this.status = 'listening';
        this.allNodeData = [];
        this.nodeList = [];
        this.ccoMac = null;
        if (this._a8Timeout) clearTimeout(this._a8Timeout);
        this._a8Timeout = setTimeout(() => {
          if (this.status === 'listening' || this.status === 'polling') {
            this.stopPoll();
            this.status = 'idle';
            uni.showToast({ title: '掌机未响应，请确认串口已接从节点模块', icon: 'none', duration: 3000 });
          }
        }, 30000);
        // 第一步：查询 CCO MAC 地址 (02 + port)
        const qCmd = [0x55,0x00,0xA8,0x00,0x02,0x02,this.serialPort];
        const qCs = this.$bluetoothManager.calculateChecksum(qCmd);
        const qHex = [...qCmd, qCs].map(b => b.toString(16).padStart(2,'0')).join(' ').toUpperCase();
        this._a8QueryCco = true;
        try { await this.sendHex(qHex); } catch(e) { this.status='idle'; }
      },

      async sendStartCmd() {
        if (!this.ccoMac) return;
        const macBytes = this.ccoMac.match(/.{2}/g).map(h => parseInt(h, 16));
        const cmd = [0x55,0x00,0xA8,0x00,0x08,0x00,this.serialPort,...macBytes];
        const cs = this.$bluetoothManager.calculateChecksum(cmd);
        const hex = [...cmd, cs].map(b => b.toString(16).padStart(2,'0')).join(' ').toUpperCase();
        this._a8ListenStarted = true;
        try { await this.sendHex(hex); } catch(e) { this.status = 'idle'; }
      },

      handleA8Response(data) {
        if (!data || data.length < 1) return;
        if (this._a8Timeout) { clearTimeout(this._a8Timeout); this._a8Timeout = null; }
        const s = data[0];

        if (s === 0x01 && this._a8QueryCco) {
          // CCO MAC 回包（硬件用 0x01 表示成功，非 0x02）
          this._a8QueryCco = false;
          if (data.length >= 7) {
            this.ccoMac = Array.from(data.slice(1, 7))
              .map(b => b.toString(16).padStart(2,'0').toUpperCase()).join('');
            this.sendStartCmd();
          }
          return;
        }

        if (s === 0x01 && this._acQueryCco) {
          this._acQueryCco = false;
          if (data.length >= 7) {
            this.acCcoMac = Array.from(data.slice(1, 7))
              .map(b => b.toString(16).padStart(2,'0').toUpperCase()).join('');
            this.sendAcStart();
          }
          return;
        }

        if (s === 0x00) {
          // 正在侦听，开始轮询
          this._a8ListenStarted = false;
          this.status = 'polling';
          this.startPoll();
        } else if (s === 0x01) {
          if (this._a8ListenStarted) {
            // 刚收到"配置成功"(AA 00 A8 00 01 01 AB)，开始轮询查进度
            this._a8ListenStarted = false;
            this.status = 'polling';
            this.startPoll();
          } else {
            // 轮询中收到"任务已完成" → 查数量
            this.stopPoll();
            this.queryArchiveCount();
          }
        } else if (s === 0xF1 || s === 0xF2 || s === 0xF3) {
          this.stopPoll();
          this._a8ListenStarted = false;
          this.status = 'idle';
          uni.showToast({ title: `启动失败(0x${s.toString(16)})`, icon: 'none' });
        } else {
          // 未知/失败状态码：现场实测串口没接从节点时回 0xF5，页面此前没有对应分支会一直卡在「侦听中」
          this.stopPoll();
          this._a8ListenStarted = false;
          this._a8QueryCco = false;
          this.status = 'idle';
          uni.showToast({
            title: `掌机返回 0x${s.toString(16).toUpperCase()}，串口未接从节点或读取失败`,
            icon: 'none',
            duration: 3000,
          });
        }
      },

      startPoll() {
        this.stopPoll();
        this.pollTimer = setInterval(() => { this.pollA8Progress(); }, 1000);
      },
      stopPoll() { if (this.pollTimer) { clearInterval(this.pollTimer); this.pollTimer = null; } },
      async pollA8Progress() {
        const cmdBytes = [0x55,0x00,0xA8,0x00,0x07,0x01,0x00,0x00,0x00,0x00,0x00,0x00];
        const cs = this.$bluetoothManager.calculateChecksum(cmdBytes);
        const hex = [...cmdBytes, cs].map(b => b.toString(16).padStart(2,'0')).join(' ').toUpperCase();
        try { await this.sendHex(hex); } catch(e) {}
      },

      // ==================== AA: 查询档案数量 ====================
      async queryArchiveCount() {
        const cmdBytes = [0x55,0x00,0xAA,0x00,0x01,0x00,0xFF];
        const cs = this.$bluetoothManager.calculateChecksum(cmdBytes);
        const hex = [...cmdBytes, cs].map(b => b.toString(16).padStart(2,'0')).join(' ').toUpperCase();
        try { await this.sendHex(hex); } catch(e) {}
      },

      handleAaResponse(data) {
        if (!data || data.length < 3) return;
        const status = data[0]; // should be 0x01
        // data[1] unknown, data[2] = node count
        this.totalNodes = data.length >= 3 ? data[2] : 0;
        if (this.totalNodes === 0) {
          this.status = 'idle';
          uni.showToast({ title: '档案为空', icon: 'none' });
          return;
        }
        this._fetchAll = true;
        this.allNodeData = [];
        this._fetchPage = 0;
        this.loadPage(0);
      },

      // ==================== AB: 分页读取节点 ====================
      async loadPage(page) {
        const start = page * 6;
        const count = 6;
        const cmdBytes = [0x55,0x00,0xAB,0x00,0x05, (start>>8)&0xFF, start&0xFF, 0x00, count, 0x01];
        const cs = this.$bluetoothManager.calculateChecksum(cmdBytes);
        const hex = [...cmdBytes, cs].map(b => b.toString(16).padStart(2,'0')).join(' ').toUpperCase();
        try { await this.sendHex(hex); } catch(e) {}
      },

      handleAbResponse(data) {
        if (!data || data.length < 2) return;
        const status = data[0];
        if (status !== 0x01) {
          uni.showToast({ title: `AB失败(0x${status.toString(16)})`, icon: 'none' });
          return;
        }
        const nodeCount = data[1];
        const nodes = [];
        let cursor = 2;
        for (let i = 0; i < nodeCount; i++) {
          if (cursor + 14 > data.length) break;
          const onlineStatus = data[cursor];    // 在网状态
          const macBytes = Array.from(data.slice(cursor+1, cursor+7));
          const mac = macBytes.map(b => b.toString(16).padStart(2,'0').toUpperCase()).join('');
          const typeRole = data[cursor + 12];   // 层级与角色
          const level = typeRole & 0x0F;        // 低4位=层级
          const role = (typeRole >> 4) & 0x0F;   // 高4位=角色

          // TEI 和 代理TEI
          const tei = ((data[cursor + 8] << 8) | data[cursor + 9]).toString(16).padStart(4, '0').toUpperCase();
          const proxyTei = ((data[cursor + 10] << 8) | data[cursor + 11]).toString(16).padStart(4, '0').toUpperCase();

          const descLen = data[cursor + 13];

          // 提取描述符字节并解析 ASCII 键值对
          let descMap = {};
          if (descLen > 0 && cursor + 14 + descLen <= data.length) {
            const descBytes = Array.from(data.slice(cursor + 14, cursor + 14 + descLen));
            descMap = this.parseDescriptor(descBytes);
          }

          cursor += 14 + descLen;
          nodes.push({ mac, onlineStatus, level, tei, proxyTei, roleText: ROLE_MAP[role] || `0x${role.toString(16)}`, onlineText: onlineStatus===0x02&&this.ccoMac? (mac===this.ccoMac.toUpperCase()?'主节点':'未知') : (ONLINE_MAP[onlineStatus]||`未知(0x${onlineStatus.toString(16)})`), descMap, expanded: false });
        }

        // 合并入 allNodeData
        const startIdx = this._fetchPage * 6;
        for (let i = 0; i < nodes.length; i++) {
          this.allNodeData[startIdx + i] = nodes[i];
        }

        if (this._fetchAll) {
          this._fetchPage++;
          const totalPages = Math.ceil(this.totalNodes / 6);
          if (this._fetchPage < totalPages) {
            this.loadPage(this._fetchPage);
            return;
          }
          this._fetchAll = false;
        }

        this.nodeList = [...this.allNodeData];
        this.status = 'ready';
      },

      // ==================== A9: 清除档案 ====================
      async clearArchive() {
        if (!this.checkConnection()) return;
        const cmdBytes = [0x55,0x00,0xA9,0x00,0x01,0x00,0x00];
        const cs = this.$bluetoothManager.calculateChecksum(cmdBytes);
        const hex = [...cmdBytes, cs].map(b => b.toString(16).padStart(2,'0')).join(' ').toUpperCase();
        try { await this.sendHex(hex); } catch(e) {}
      },

      handleA9Response(data) {
        if (!data || data.length < 1) return;
        const s = data[0];
        if (s === 0x01) {
          uni.showToast({ title: '档案已清除', icon: 'success' });
        } else {
          uni.showToast({ title: `清除失败(0x${s.toString(16)})`, icon: 'none' });
        }
        this.allNodeData = [];
        this.nodeList = [];
        this._fetchAll = false;
        this._fetchPage = 0;
        this.totalNodes = 0;
        this.status = 'idle';
      },

      // ==================== AC: 侦听测量点档案 ====================
      startAcListen() {
        if (!this.checkConnection()) return;
        this.acStatus = 'queryCco';
        this.acCcoMac = null;
        const qCmd = [0x55,0x00,0xA8,0x00,0x02,0x02,this.serialPort];
        const qCs = this.$bluetoothManager.calculateChecksum(qCmd);
        const qHex = [...qCmd, qCs].map(b => b.toString(16).padStart(2,'0')).join(' ').toUpperCase();
        this._acQueryCco = true;
        this.sendHex(qHex);
      },

      cancelAcListen() {
        if (this._acPollTimer) { clearInterval(this._acPollTimer); this._acPollTimer = null; }
        this.acStatus = 'idle';
        this._acQueryCco = false;
        uni.showToast({ title: '已取消', icon: 'none' });
      },

      sendAcStart() {
        if (!this.acCcoMac) return;
        const macBytes = this.acCcoMac.match(/.{2}/g).map(h => parseInt(h, 16));
        const cmd = [0x55,0x00,0xAC,0x00,0x08,0x00,this.serialPort,...macBytes];
        const cs = this.$bluetoothManager.calculateChecksum(cmd);
        const hex = [...cmd, cs].map(b => b.toString(16).padStart(2,'0')).join(' ').toUpperCase();
        this.acStatus = 'starting';
        this.sendHex(hex);
      },

      startAcPoll() {
        if (this._acPollTimer) clearInterval(this._acPollTimer);
        this.acStatus = 'polling';
        this._acPollTimer = setInterval(() => {
          const cmd = [0x55,0x00,0xAC,0x00,0x01,0x01];
          const cs = this.$bluetoothManager.calculateChecksum(cmd);
          const hex = [...cmd, cs].map(b => b.toString(16).padStart(2,'0')).join(' ').toUpperCase();
          this.sendHex(hex);
        }, 1000);
      },

      handleAcResponse(data) {
        if (!data || data.length < 1) return;
        const s = data[0];
        if (s === 0x01) {
          if (this._acPollTimer) {
            // 轮询中收到 0x01 → 任务完成
            clearInterval(this._acPollTimer); this._acPollTimer = null;
            this.sendAeQuery();
          } else {
            // 第一次 0x01 → 配置成功，开始轮询
            this.startAcPoll();
          }
        } else if (s === 0x00) {
          // 正在侦听，继续轮询
        } else if (s >= 0xF1 && s <= 0xF3) {
          this.cancelAcListen();
          uni.showToast({ title: `失败(0x${s.toString(16)})`, icon: 'none' });
        }
      },

      // ==================== AE: 查询档案数量 ====================
      sendAeQuery() {
        this.acStatus = 'queryCount';
        const cmd = [0x55,0x00,0xAE,0x00,0x01,0x00];
        const cs = this.$bluetoothManager.calculateChecksum(cmd);
        const hex = [...cmd, cs].map(b => b.toString(16).padStart(2,'0')).join(' ').toUpperCase();
        this.sendHex(hex);
      },

      handleAeResponse(data) {
        if (!data || data.length < 2) return;
        this.aeCount = (data[1] << 8) | data[2];
        this._adAllNodes = [];
        this._adPage = 0;
        this._adTotalPages = Math.ceil(this.aeCount / this.adBatchSize);
        this.acStatus = 'ready';
        this.sendNextAdPage();
      },

      // ==================== AD: 分页读取测量点档案 ====================
      sendNextAdPage() {
        if (this._adPage >= this._adTotalPages) {
          this.adResult = {
            title: 'AD 测量点',
            headers: ['地址','波特率','规约','端口对象标识','接线'],
            nodes: [...this._adAllNodes]
          };
          return;
        }
        const start = this._adPage * this.adBatchSize;
        const count = Math.min(this.adBatchSize, this.aeCount - start);
        const cmd = [0x55,0x00,0xAD,0x00,0x04, (start>>8)&0xFF, start&0xFF, (count>>8)&0xFF, count&0xFF];
        const cs = this.$bluetoothManager.calculateChecksum(cmd);
        const hex = [...cmd, cs].map(b => b.toString(16).padStart(2,'0')).join(' ').toUpperCase();
        this.sendHex(hex);
      },

      handleAdResponse(data) {
        if (!data || data.length < 2) return;
        const status = data[0];
        if (status !== 0x01) {
          this._adPage = this._adTotalPages; // 终止分页
          this.adResult = { title:'AD 测量点', headers:['地址','波特率','规约','端口对象标识','接线'], nodes:[...this._adAllNodes] };
          return;
        }
        const count = data[1];
        const baudMap   = { 0:'300', 1:'600', 3:'2400', 4:'4800', 5:'7200', 6:'9600', 7:'19200', 8:'38400', 9:'57600', 10:'115200', 255:'自适应' };
        const protoMap  = { 0:'未知', 1:'645-97', 2:'645-07', 3:'698.45', 4:'CJ/T188', 5:'ModBus' };
        const connMap   = { 0:'未知', 1:'单相', 2:'三相三线', 3:'三相四线' };
        let cursor = 2;
        for (let i = 0; i < count && cursor + 49 < data.length; i++) {
          const addrBytes = data.slice(cursor+3, cursor+3 + Math.min(data[cursor+2], 7));
          this._adAllNodes.push({
            '地址': Array.from(addrBytes).map(b=>b.toString(16).padStart(2,'0').toUpperCase()).join(''),
            '地址异常': data[cursor+2] !== 6,
            '波特率': baudMap[data[cursor+10]] || String(data[cursor+10]),
            '规约': protoMap[data[cursor+11]] || String(data[cursor+11]),
            '端口对象标识': (() => { const h=data[cursor+12],l=data[cursor+13]; return h===0xF2&&l===0x08?'交采接口':h===0xF2&&l===0x09?'载波/微功率':h.toString(16).padStart(2,'0').toUpperCase()+' '+l.toString(16).padStart(2,'0').toUpperCase(); })(),
            '接线': connMap[data[cursor+25]] || String(data[cursor+25])
          });
          cursor += 50;
        }
        this._adPage++;
        this.sendNextAdPage();
      },

      // ==================== 描述符 ASCII 解析 ====================
      parseDescriptor(descBytes) {
        const result = {};
        let start = 0;
        while (start < descBytes.length) {
          const eqIdx = descBytes.indexOf(0x3D, start);
          if (eqIdx === -1) break;
          const key = descBytes.slice(start, eqIdx)
            .map(b => String.fromCharCode(b)).join('');
          const scIdx = descBytes.indexOf(0x3B, eqIdx + 1);
          const endIdx = scIdx === -1 ? descBytes.length : scIdx;
          const value = descBytes.slice(eqIdx + 1, endIdx)
            .map(b => {
              if (b >= 0x20 && b <= 0x7E) return String.fromCharCode(b);
              return b.toString(16).padStart(2, '0').toUpperCase();
            }).join('');
          result[key] = value;
          start = endIdx + 1;
        }
        return result;
      },

      toggleExpand(mac) {
        const node = this.nodeList.find(n => n.mac === mac);
        if (node) node.expanded = !node.expanded;
      },

      // ==================== 导出全部节点 ====================
      exportAllNodes() {
        if (this.nodeList.length === 0) return;
        let text = '===== 终端管理节点列表 =====\n共 ' + this.nodeList.length + ' 个节点\n\n';
        this.nodeList.forEach((n, i) => {
          text += (i + 1) + '. MAC: ' + n.mac + '  网络: ' + n.onlineText + '  层级: ' + n.level + '  代理TEI: ' + (n.proxyTei||'-') + '  TEI: ' + (n.tei||'-') + '  角色: ' + n.roleText + '\n';
          if (n.descMap) {
            text += '   芯片ID=' + (n.descMap.id || '-') + '\n';
            text += '   模块ID=' + (n.descMap.mid || '-') + '\n';
          }
          text += '\n';
        });
        // 写文件 + 打开(右上角可转发/保存) + 失败回落剪贴板 → 公共模块统一处理
        exportTextToFile(text, null, {
          mode: 'preview',
          baseName: '终端节点列表',
          ext: 'txt',
          previewSuccessText: '文件已生成',
          clipboardSuccessText: '已复制',
          failText: '导出失败'
        });
      },

      // ==================== 导出测量点档案 ====================
      exportAdNodes() {
        if (this.adResult.nodes.length === 0) return;
        let text = '===== 测量点档案 =====\n共 ' + this.adResult.nodes.length + ' 个\n\n';
        this.adResult.nodes.forEach((n, i) => {
          text += (i + 1) + '. 地址: ' + n['地址'] + '  波特率: ' + n['波特率'] + '  规约: ' + n['规约'] + '  端口对象标识: ' + n['端口对象标识'] + '  接线: ' + n['接线'] + '\n';
        });
        exportTextToFile(text, null, {
          mode: 'preview',
          baseName: '测量点档案',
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
  .page-info { font-size: 24rpx; color: #999; margin-right: 10rpx; }

  /* 串口选择 */
  .serial-select { display: flex; align-items: center; margin-bottom: 16rpx; }
  .serial-label { font-size: 24rpx; color: #555; margin-right: 12rpx; }
  .radio-group { display: flex; gap: 20rpx; }
  .radio-item { display: flex; align-items: center; padding: 6rpx 16rpx; border: 2rpx solid #ddd; border-radius: 8rpx; }
  .radio-item.active { border-color: #2563EB; background: #ebf5fb; }
  .radio-dot { font-size: 24rpx; color: #2563EB; margin-right: 6rpx; }
  .radio-text { font-size: 24rpx; color: #333; }

  /* 按钮 */
  .btn-detect { width: 100%; height: 88rpx; line-height: 88rpx; font-size: 32rpx; font-weight: 600; background: linear-gradient(135deg, #2563EB, #1D4ED8); color: #fff; border: none; border-radius: 12rpx; }
  .btn-searching { background: linear-gradient(135deg, #95a5a6, #7f8c8d); }
  .btn-red { width: 100%; height: 80rpx; line-height: 80rpx; font-size: 28rpx; font-weight: 500; background: #e74c3c; color: #fff; border: none; border-radius: 12rpx; }
  .status-text { display: block; text-align: center; margin-top: 16rpx; font-size: 26rpx; color: #2ecc71; }

  /* 表格 */
  .node-table-header { display: flex; justify-content: space-evenly; padding: 12rpx 8rpx; background: #f0f2f5; border-radius: 8rpx 8rpx 0 0; font-size: 22rpx; font-weight: bold; color: #555; }
  .node-table-row { display: flex; justify-content: space-evenly; padding: 8rpx 4rpx; font-size: 22rpx; align-items: center; }
  .node-table-row-wrapper { border-bottom: 1rpx solid #f0f0f0; }
  .node-table-row-wrapper:last-child { border-bottom: none; }
  .row-alt { background: #fafbfc; }
  .th-mac, .td-mac { flex: 0 0 200rpx; font-family: monospace; color: #2563EB; }
  .th-online, .td-online { flex: 0 0 110rpx; text-align: center; }
  .th-level, .td-level { flex: 0 0 60rpx; text-align: center; }
  .th-ptei, .td-ptei { flex: 0 0 80rpx; text-align: center; font-family: monospace; font-size: 20rpx; color: #555; }
  .th-tei, .td-tei { flex: 0 0 80rpx; text-align: center; font-family: monospace; font-size: 20rpx; color: #555; }
  .th-role, .td-role { flex: 0 0 70rpx; text-align: center; }

  /* 导出 */
  .total-info { font-size: 22rpx; color: #888; }
  .btn-export { height: 44rpx; line-height: 44rpx; padding: 0 16rpx; font-size: 20rpx; border-radius: 8rpx; border: 1rpx solid #2563EB; color: #2563EB; background: #fff; }
  .node-table-scroll { max-height: 720rpx; }

  /* / 展开按钮 */
  .expand-btn-placeholder { flex: 0 0 36rpx; }
  .expand-btn { flex: 0 0 36rpx; font-size: 20rpx; color: #007aff; text-align: center; }

  /* AD 测量点表格 */
  .stats-row { display: flex; justify-content: space-between; padding: 6rpx 0; border-bottom: 1rpx dashed #e8e8e8; }
  .stats-key { font-size: 22rpx; color: #666; }
  .stats-val { font-size: 22rpx; color: #333; font-weight: 600; }
  .rth-row { display: grid; grid-template-columns: 34% 14% 14% 20% 18%; align-items: center; width: 100%; padding: 12rpx 0; background: #f7f7f7; font-size: 22rpx; font-weight: bold; color: #555; border-radius: 8rpx; box-sizing: border-box; }
  .rth { text-align: center; justify-self: center; }
  .rtr-row { display: grid; grid-template-columns: 34% 14% 14% 20% 18%; align-items: center; width: 100%; padding: 10rpx 0; font-size: 22rpx; color: #333; box-sizing: border-box; }
  .rtr-alt { background: #fafbfc; }
  .rtd { text-align: center; justify-self: center; font-family: monospace; }

  /* 描述符展开面板 */
  .node-desc-panel { background: #f8f9fb; padding: 6rpx 12rpx 6rpx 48rpx; }
  .desc-row { display: flex; padding: 4rpx 0; align-items: flex-start; flex-wrap: wrap; }
  .desc-kv { flex: 1; min-width: 0; font-size: 20rpx; color: #333; font-family: monospace; word-break: break-all; }
  .desc-kv-long { flex: none; display: block; width: 100%; font-size: 20rpx; line-height: 1.5; }
</style>
