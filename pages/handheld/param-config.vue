<template>
  <view class="container">
    <!-- 状态栏占位（对齐调试宝原生导航栏高度） -->
    <view class="status-bar" :style="{height: (statusBarHeight + 44) + 'px'}"></view>
    <view class="top-bar">
      <view class="back-btn"><nav-back /></view>
      <text class="title">参数配置</text>
    </view>
    <view class="main-content">
      <!-- 存储校时（紧凑：设备时间一行 + 两按钮，去掉本机时间行） -->
      <view class="card">
        <view class="card-title"><text class="card-title-text">存储校时</text></view>
        <view class="time-pill">
          <text class="time-label">设备时间</text>
          <text class="time-value" :class="deviceTime ? 'text-blue' : 'text-gray'">{{ deviceTime || '尚未读取' }}</text>
        </view>
        <view class="btn-row">
          <button class="btn-solid" @click="readClock">读取时钟</button>
          <button class="btn-ghost" @click="syncRtcTime(false)">RTC同步</button>
        </view>
      </view>

      <!-- TF卡存储配置（紧凑：查询改标题文字按钮，去掉协议码与实际生效状态面板） -->
      <view class="card">
        <view class="card-title">
          <text class="card-title-text">TF卡存储</text>
          <text class="title-action" @click="queryTfConfig">查询状态</text>
        </view>
        <view class="switch-row">
          <text class="switch-label">节点信息存储</text>
          <switch :checked="tfNodeInfo" @change="v => sendTfCmd(0x28, v.detail.value)" color="#2563EB" style="transform:scale(0.8)" />
        </view>
        <view class="switch-row">
          <text class="switch-label">成功率存储</text>
          <switch :checked="tfSuccessRate" @change="v => sendTfCmd(0x58, v.detail.value)" color="#2563EB" style="transform:scale(0.8)" />
        </view>
        <view class="switch-row switch-row-last">
          <text class="switch-label">业务报文存储</text>
          <switch :checked="tfBusiness" @change="v => sendTfCmd(0x59, v.detail.value)" color="#2563EB" style="transform:scale(0.8)" />
        </view>
        <view class="mini-feedback" v-if="tfOpLog">{{ tfOpLog }}</view>
      </view>

      <!-- 网络管理（紧凑单卡：标题行状态徽章 + 查询；频段/搜索/停止一行；列表两行高；选网/入网一行） -->
      <view class="card">
        <view class="card-title">
          <text class="card-title-text">网络管理</text>
          <text v-if="netStatusBadge" class="badge" :class="'badge-' + netStatusBadge.cls">{{ netStatusBadge.text }}</text>
          <text class="title-action" @click="queryNetworkStatus">查询</text>
        </view>

        <view class="btn-row">
          <view class="picker-slot">
            <picker mode="selector" :range="bandOptions" :value="scanOptionIdx" :disabled="scanning" @change="onBandSelect">
              <view class="mini-select" :class="{ 'mini-select-disabled': scanning }">{{ scanModeLabel }} ▾</view>
            </picker>
          </view>
          <button class="btn-solid btn-sm" :disabled="scanning" @click="startFullScan">{{ scanning ? '搜索中' : '启动搜索' }}</button>
          <button class="btn-soft-danger btn-sm" :disabled="!scanning" @click="stopFullScan">停止</button>
        </view>

        <scroll-view class="net-list" scroll-y="true" v-if="networkList.length > 0">
          <view v-for="(net, idx) in networkList" :key="idx" class="net-row" :class="{ 'net-row-alt': idx % 2 === 1 }">
            <text class="td-num">{{ idx + 1 }}</text>
            <text class="td-mac">{{ net.ccoMacFormatted || net.ccoMac }}</text>
            <text class="td-rssi">{{ net.rssiRaw }}</text>
            <text class="td-band">{{ net.freqBand }}</text>
          </view>
        </scroll-view>
        <view class="net-status-mini" v-if="netStatusText && !scanning">{{ netStatusText }}</view>

        <view class="btn-row btn-row-gap">
          <view class="picker-slot picker-slot-wide">
            <picker mode="selector" :range="networkOptions" @change="onNetworkSelect">
              <view class="mini-select" :class="{ 'mini-select-placeholder': selectedNetIdx < 0 }">{{ selectedNetLabel || '选择网络' }} ▾</view>
            </picker>
          </view>
          <button class="btn-ghost btn-sm" :disabled="networkList.length === 0 || selectedNetIdx < 0" @click="configNetwork">入网配置</button>
        </view>

        <view class="mini-feedback" v-if="scanning">搜索中 (第{{ scanRound }}轮) · {{ scanModeLabel }}</view>
        <view class="mini-feedback" v-if="configuring">配置中...</view>
        <view class="mini-feedback" v-if="configResult">{{ configResult }}</view>
        <view class="mini-feedback" v-if="ntbPolling">NTB 同步轮询中 (第{{ ntbRound }}次)</view>
      </view>

      <!-- 调试命令（默认折叠，点开才展开） -->
      <view class="card debug-card">
        <view class="debug-toggle" @click="debugOpen = !debugOpen">
          <text class="debug-arrow">{{ debugOpen ? '▾' : '▸' }} 调试命令</text>
          <text class="debug-hint">{{ debugOpen ? '收起' : '展开使用' }}</text>
        </view>
        <view v-if="debugOpen">
          <textarea
            class="debug-textarea"
            v-model="debugCommand"
            placeholder="输入十六进制数据，如 55 00 31 00 00 4E"
            :auto-height="true"
            :maxlength="-1"
          />
          <button class="btn-debug-send" @click="sendDebugCommand" :disabled="!debugCommand.trim()">发送</button>
        </view>
      </view>
    </view>
  </view>
</template>

<script>
  import authCheck from '@/common/app-mixin.js';
  // TF卡存储配置的协议与状态逻辑统一收口在公共模块（中继器页共用同一份，勿在本页再写一遍）
  import { tfCardMixin } from '@/common/tf-card.js';
  // 网络管理（原 net-manage 页并入）：0x31 网络状态解析 + 频段搜索(0x33)公共逻辑
  import { parseNetworkInfo31 } from '@/common/parse-node-info.js';
  import {
    getBandOptionLabels,
    getDefaultBandOptionIdx,
    getBandOptionLabel,
    buildBandScanCmdBytes,
    buildNetQueryCmdBytes,
    getScanAckInfo,
    SCAN_POLL_INTERVAL_MS,
    SCAN_TIMEOUT_ROUNDS,
    SCAN_TIMEOUT_MS,
    SCAN_TIMEOUT_LABEL,
  } from '@/common/net-band-scan.js';

  export default {
    mixins: [authCheck, tfCardMixin],
    components: {},
    data() {
      return {
        deviceTime: '',
        debugCommand: '',
        debugOpen: false,      // 调试命令折叠开关（默认收起）
        readTimeoutTimer: null,
        // TF卡相关状态（tfNodeInfo/tfSuccessRate/tfBusiness/tfQueryTime/tfOpLog）
        // 由 common/tf-card.js 的 tfCardMixin 提供，本页不再声明
        statusBarHeight: 0,

        // ===== 网络管理（原 net-manage 页并入） =====
        // 场景标识：guowang(国网) / nanwang(南网)，由掌机入口 scene 参数透传
        scene: 'guowang',
        // 网络状态查询
        querying: false,
        netStatusText: '',
        // 频段搜索
        scanning: false,
        scanRound: 0,
        scanTimer: null,
        scanFuseTimer: null,
        networkList: [],
        scanOptionIdx: 0,
        // 手动配置
        selectedNetIdx: -1,
        configuring: false,
        configResult: '',
        // NTB 轮询
        ntbPolling: false,
        ntbTimer: null,
        ntbRound: 0,
      };
    },

    computed: {
      // 标题行状态徽章：从最近一次 0x31 查询结果提炼（无结果不显示）
      netStatusBadge() {
        const t = this.netStatusText || '';
        if (/已入网/.test(t)) return { text: '已入网', cls: 'ok' };
        if (/搜索中/.test(t)) return { text: '搜索中', cls: 'info' };
        if (/无网络/.test(t)) return { text: '无网络', cls: 'warn' };
        if (/失败|错误/.test(t)) return { text: '异常', cls: 'bad' };
        return null;
      },
      // ── 频段搜索（0x33）档位 ──
      // 选项表由公共模块按 scene 生成：国网 5 项 / 南网 4 项，末项恒为「全频段」
      bandOptions() {
        return getBandOptionLabels(this.scene);
      },
      scanModeLabel() {
        return getBandOptionLabel(this.scene, this.scanOptionIdx);
      },
      // 搜索结果下拉选项（手动配置网络用）
      networkOptions() {
        return this.networkList.map(n => this._formatNetLabel(n));
      },
      selectedNetLabel() {
        if (this.selectedNetIdx < 0) return '';
        return this._formatNetLabel(this.networkList[this.selectedNetIdx]);
      },
    },
    onShow() {
      setTimeout(() => {
        if (this.checkDeviceConnectionSilent()) {
          this.readClockSilent();
        }
      }, 500);
    },
    onHide() {
      this.clearTimers();
    },
    onLoad(options) {
      // 场景标识：国网/南网（网络管理并入后需要按 scene 决定频段档位表）
      this.scene = (options && options.scene === 'nanwang') ? 'nanwang' : 'guowang';
      // 频段下拉默认档位 = 全频段，保证首屏行为与原「一键全频段搜索」一致
      this.scanOptionIdx = getDefaultBandOptionIdx(this.scene);
      try {
        this.statusBarHeight = uni.getSystemInfoSync().statusBarHeight || 20;
      } catch (e) {
        this.statusBarHeight = 20;
      }
      const bm = this.$bluetoothManager;
      if (bm) {
        this.dataReceivedHandler = res => {
          this.handleData(res);
        };
        bm.on('dataReceived', this.dataReceivedHandler);
      }
      //  修复A: 订阅全局广播，将RECV数据喂给handheldBM，确保packetLog被填充+dataReceived事件被触发
      this._globalBleHandler = (res) => {
        // 网络管理帧分发（0x31/0x33/0x32）—— 与原 net-manage 页同一套解析
        const hexStr = res.hexString?.replace(/\s/g, '').toUpperCase() || '';
        if (hexStr.startsWith('AA')) {
          const bytes = [];
          for (let i = 0; i < hexStr.length; i += 2) bytes.push(parseInt(hexStr.substr(i, 2), 16));
          if (bytes.length >= 5) {
            const funcCode = bytes[2];
            const dataLen = (bytes[3] << 8) | bytes[4];
            const data = bytes.slice(5, 5 + dataLen);
            if (funcCode === 0x31) { this.handleQueryResponse(data, dataLen); }
            else if (funcCode === 0x33) { this.handleScanAck(data); }
            else if (funcCode === 0x32) { this.handleConfigResponse(data); }
          }
        }
        const bm2 = this.$bluetoothManager;
        if (bm2 && typeof bm2.processReceivedValue === 'function') {
          bm2.processReceivedValue(res.value, res.deviceId);
        }
      };
      uni.$on('GLOBAL_BLE_DATA_RECEIVED', this._globalBleHandler);
    },
    onUnload() {
      this.clearTimers();
      const bm = this.$bluetoothManager;
      if (bm) {
        if (this.dataReceivedHandler) bm.off('dataReceived', this.dataReceivedHandler);
      }
      if (this._globalBleHandler) {
        uni.$off('GLOBAL_BLE_DATA_RECEIVED', this._globalBleHandler);
      }
      // 网络管理：停止搜索轮询与 NTB 轮询
      this.stopFullScan();
      this.stopNtbPolling();
    },
    methods: {
      goBack() {
        uni.navigateBack();
      },
      clearTimers() {
        if (this.readTimeoutTimer) clearTimeout(this.readTimeoutTimer);
      },
      checkDeviceConnectionSilent() {
        const bm = this.$bluetoothManager;
        return bm && bm.getConnectionStatus().isConnected && bm.getConnectionStatus().connectedDevice;
      },
      checkDeviceConnection() {
        const bm = this.$bluetoothManager;
        if (!bm) return false;
        const status = bm.getConnectionStatus();
        if (status.isConnected && status.connectedDevice) return true;
        uni.showToast({ title: '请先连接设备', icon: 'none' });
        return false;
      },
      async sendCmd(cmdBytes) {
        const bm = this.$bluetoothManager;
        const did = bm.getConnectionStatus().connectedDevice;
        if (!did) return;
        const cs = bm.calculateChecksum(cmdBytes);
        const fullCmd = [...cmdBytes, cs];
        const hexStr = fullCmd.map(b => b.toString(16).padStart(2, '0')).join(' ').toUpperCase();
        
        try {
          await bm.sendCommandToDevice(did, hexStr);
        } catch (e) {
          console.error('[RTC] 发送失败:', e);
          uni.showToast({ title: '发送失败', icon: 'none' });
        }
      },
      readClock() {
        if (!this.checkDeviceConnection()) return;
        if (this.readTimeoutTimer) clearTimeout(this.readTimeoutTimer);
        this.readTimeoutTimer = setTimeout(() => {
          uni.showToast({ title: '读取时钟超时，请重试', icon: 'none' });
        }, 5000);

        this.sendCmd([0x55, 0x00, 0x0A, 0x00, 0x01, 0x00]);
      },
      readClockSilent() {
        this.sendCmd([0x55, 0x00, 0x0A, 0x00, 0x01, 0x00]);
      },
      syncRtcTime(isAuto = false) {
        if (!this.checkDeviceConnection()) return;
        const now = new Date();
        let yy = now.getFullYear() - 2020;
        if (yy < 0) yy = 0;
        this.sendCmd([0x55, 0x00, 0x0B, 0x00, 0x06, yy, now.getMonth() + 1, now.getDate(), now.getHours(), now.getMinutes(), now.getSeconds()]);
        if (!isAuto) {
          uni.showToast({ title: '同步指令已下发', icon: 'none' });
        }
      },
      //  核心修复：通过全局事件总线接收已拼接的完整帧，不再自行缓冲 
      handleData(res) {
        if (!res || !res.value) return;
        const bytes = new Uint8Array(res.value);
        console.log('[RTC] 收到完整帧:', Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join(' '));

        //  修复B: 同时兼容 AA/55 帧头
        if (bytes.length >= 7 && (bytes[0] === 0xAA || bytes[0] === 0x55)) {
          const funcCode = bytes[2];
          const dataLength = (bytes[3] << 8) | bytes[4];
          const data = bytes.slice(5, 5 + dataLength);
          this.parseFullPacket(funcCode, data);
        }
      },
      //  仅保留 0x0A 时钟解析逻辑，由 handleData 调用 
      parseFullPacket(funcCode, data) {
        if (funcCode === 0x0A && data.length === 6) {
          const yy = data[0], mm = data[1], dd = data[2],
                hh = data[3], min = data[4], ss = data[5];
          const fullYear = 2020 + yy;
          const p = n => String(n).padStart(2, '0');
          this.deviceTime = `${fullYear}-${p(mm)}-${p(dd)} ${p(hh)}:${p(min)}:${p(ss)}`;
          uni.showToast({ title: '时钟读取成功', icon: 'success' });

          if (this.readTimeoutTimer) {
            clearTimeout(this.readTimeoutTimer);
            this.readTimeoutTimer = null;
          }

          const devDate = new Date(fullYear, mm - 1, dd, hh, min, ss);
          const now = new Date();
          if (Math.abs(now.getTime() - devDate.getTime()) > 5000) {
            setTimeout(() => this.syncRtcTime(true), 500);
          }
        }

        // TF卡模块指令响应（0x28/0x58/0x59/0x5A）—— 处理逻辑在 common/tf-card.js 的 tfCardMixin 里，
        // 与中继器页共用同一份，本页不再自己解析
        if (this.isTfCardFunc(funcCode)) {
          this.handleTfCardResponse(funcCode, data);
        }
      },

      async sendDebugCommand() {
        const cmd = this.debugCommand.trim();
        if (!cmd) return;
        if (!this.checkDeviceConnection()) return;
        const cleanHex = cmd.replace(/\s/g, '');
        if (!/^[0-9A-Fa-f]+$/.test(cleanHex) || cleanHex.length % 2 !== 0) {
          uni.showToast({ title: '格式错误，需为偶数个十六进制字符', icon: 'none' });
          return;
        }
        const bm = this.$bluetoothManager;
        const did = bm.getConnectionStatus().connectedDevice;
        try {
          await bm.sendCommandToDevice(did, cmd.toUpperCase());
          this.debugCommand = '';
        } catch (e) {
          uni.showToast({ title: '发送失败', icon: 'none' });
        }
      },

      // ==================== 网络管理（原 net-manage 页并入） ====================

      // ========== 通用发送 ==========
      _getBluetooth() {
        const bm = this.$bluetoothManager;
        if (!bm || !bm.getConnectionStatus().isConnected) {
          uni.showToast({ title: '请先连接蓝牙', icon: 'none' });
          return null;
        }
        const did = bm.getConnectionStatus().connectedDevice;
        if (!did) { uni.showToast({ title: '未找到设备ID', icon: 'none' }); return null; }
        return { bm, did };
      },

      _sendFrame(cmdBytes) {
        const bt = this._getBluetooth();
        if (!bt) return;
        const cs = bt.bm.calculateChecksum(cmdBytes);
        const fullCmd = [...cmdBytes, cs];
        const hexStr = fullCmd.map(b => b.toString(16).padStart(2, '0')).join(' ').toUpperCase();
        bt.bm.sendCommandToDevice(bt.did, hexStr);
      },

      // ========== 1. 网络状态查询 (0x31) ==========
      queryNetworkStatus() {
        this.querying = true;
        this.netStatusText = '';
        this._sendFrame(buildNetQueryCmdBytes());
        setTimeout(() => { this.querying = false; }, 3000);
      },

      // ========== 2. 频段搜索 (0x33) ==========
      /**
       * 启动频段搜索（0x33）
       * 数据域由 common/net-band-scan.js 按 scene + 档位下标生成：
       *   全频段   → [00]      （国网/南网一致）
       *   单频段 N → [01, N]   （国网 N=0..3，南网 N=0..2）
       * 上行 0x33 为 1 字节回执（00=正在搜索，其余为失败），由 handleScanAck() 处理；
       * 真正的搜索结果一律靠 0x31 轮询取。_sendFrame 内部自动补 CS。
       */
      async startFullScan() {
        const bt = this._getBluetooth();
        if (!bt) return;
        this.scanning = true;
        this.scanRound = 0;
        this.networkList = [];
        this.selectedNetIdx = -1;

        this._sendFrame(buildBandScanCmdBytes(this.scene, this.scanOptionIdx));

        // 1 秒后开始每 SCAN_POLL_INTERVAL_MS 轮询 0x31
        setTimeout(() => {
          if (!this.scanning) return;
          this.scanTimer = setInterval(() => {
            if (!this.scanning) { this.stopFullScan(); return; }
            this.scanRound++;
            if (this.scanRound > SCAN_TIMEOUT_ROUNDS) {
              this.stopFullScan();
              uni.showToast({ title: '搜索超时(' + SCAN_TIMEOUT_LABEL + ')', icon: 'none' });
              return;
            }
            this._sendFrame(buildNetQueryCmdBytes());
          }, SCAN_POLL_INTERVAL_MS);

          // 保险丝：与轮次上限同为 180s（必须一致，否则先到期的那个会静默生效）
          this.scanFuseTimer = setTimeout(() => {
            if (this.scanning) {
              this.stopFullScan();
              uni.showToast({ title: '搜索超时(' + SCAN_TIMEOUT_LABEL + ')', icon: 'none' });
            }
          }, SCAN_TIMEOUT_MS);
        }, 1000);
      },

      // 频段下拉选择
      onBandSelect(e) {
        this.scanOptionIdx = Number(e.detail.value);
      },

      // 网络条目统一文案：MAC + 信号 + 频段
      _formatNetLabel(n) {
        if (!n) return '';
        return `${n.ccoMacFormatted || n.ccoMac} 信号:${n.rssiRaw} 频段:${n.freqBand}`;
      },

      stopFullScan() {
        this.scanning = false;
        if (this.scanTimer) { clearInterval(this.scanTimer); this.scanTimer = null; }
        if (this.scanFuseTimer) { clearTimeout(this.scanFuseTimer); this.scanFuseTimer = null; }
      },

      /**
       * 0x33 频段搜索回执（上行数据域 1 字节）
       * 0x00=正在搜索 → 继续 0x31 轮询取结果；其余 → 立刻停轮询，否则白等满 180s。
       */
      handleScanAck(data) {
        if (!data || data.length < 1) return;
        const ack = getScanAckInfo(data[0]);
        if (ack.ok) {
          this.netStatusText = '搜索回执: ' + ack.text;
          return;
        }
        this.netStatusText = '搜索失败: ' + ack.text + ack.hint;
        this.stopFullScan();
        uni.showToast({ title: ack.text, icon: 'none' });
      },

      /**
       * 0x31 网络状态查询回包
       * 解析交给公共模块 parseNetworkInfo31(data, scene)，自动适配国网 15B / 南网 13B 块。
       * 搜索中：按 CCO MAC 合并进 networkList；非搜索中：拼成 netStatusText 展示。
       */
      handleQueryResponse(data, dataLen) {
        if (dataLen < 2) return;
        const { networks, meta } = parseNetworkInfo31(data, this.scene);
        const queryStatus = meta.queryStatus;
        const networkCount = meta.networkCount;

        if (networkCount === 0 || networkCount > 16) {
          if (!this.scanning) {
            this.netStatusText = '搜索状态: ' + (queryStatus === 0x00 ? '搜索中' : queryStatus === 0x01 ? '无网络' : '已入网');
          }
          return;
        }

        if (this.scanning) {
          const macMap = new Map(this.networkList.map(n => [n.ccoMac, n]));
          networks.forEach(n => { macMap.set(n.ccoMac, n); });
          this.networkList = [...macMap.values()].sort((a, b) => b.rssiRaw - a.rssiRaw);
        } else {
          const statusMap = { 0x00: '搜索中', 0x01: '无网络', 0x02: '有网络' };
          const statusDesc = statusMap[queryStatus] || `未知(${queryStatus})`;
          let text = `搜索状态: ${statusDesc} | 找到 ${networkCount} 个网络`;
          for (let i = 0; i < Math.min(networks.length, 3); i++) {
            const n = networks[i];
            text += `\n${i + 1}. MAC:${n.ccoMacFormatted} RSSI:${n.rssiRaw} 频段:${n.freqBand}`;
          }
          if (networkCount > 3) text += `\n... 共${networkCount}个`;
          this.netStatusText = text;
        }
      },

      // ========== 3. 手动配置网络 (0x32) ==========
      onNetworkSelect(e) {
        this.selectedNetIdx = e.detail.value;
      },

      configNetwork() {
        const bt = this._getBluetooth();
        if (!bt) return;
        if (this.selectedNetIdx < 0 || !this.networkList[this.selectedNetIdx]) {
          uni.showToast({ title: '请先选择网络', icon: 'none' }); return;
        }

        const net = this.networkList[this.selectedNetIdx];
        const nidBytes = [];
        for (let i = 0; i < net.nid.length; i += 2) {
          const b = parseInt(net.nid.substr(i, 2), 16);
          if (isNaN(b)) { uni.showToast({ title: 'NID格式错误', icon: 'none' }); return; }
          nidBytes.push(b);
        }
        const macBytes = [];
        for (let i = 0; i < net.ccoMac.length; i += 2) {
          const b = parseInt(net.ccoMac.substr(i, 2), 16);
          if (isNaN(b)) { uni.showToast({ title: 'MAC格式错误', icon: 'none' }); return; }
          macBytes.push(b);
        }

        // 0x32 数据域: NID3 + 序号1 + CCOMAC6 + SNR1 + RSSI1 + 调制1 + 信道1 + 频段1 = 15B
        const dataContent = [
          ...nidBytes,
          net.seqNo || 0x00,
          ...macBytes,
          net.snr !== undefined ? net.snr : 0x00,
          net.rssiRaw !== undefined ? net.rssiRaw : 0x00,
          net.modType !== undefined ? net.modType : 0x00,
          net.channel !== undefined ? net.channel : 0x00,
          net.freqBand !== undefined ? net.freqBand : 0x00,
        ];
        const dataLen = dataContent.length;
        const cmdBytes = [0x55, 0x00, 0x32, (dataLen >> 8) & 0xFF, dataLen & 0xFF, ...dataContent];

        this.configuring = true;
        this.configResult = '';
        this._sendFrame(cmdBytes);

        // 15秒配置超时
        setTimeout(() => { if (this.configuring) { this.configuring = false; uni.showToast({ title: '配置超时', icon: 'none' }); } }, 15000);
      },

      handleConfigResponse(data) {
        if (data.length < 1) return;
        const ack = data[0];
        this.configuring = false;
        if (ack === 0x01) {
          this.configResult = '入网配置成功，等待NTB同步...';
          this.startNtbPolling();
        } else {
          const errMap = {
            0x00: '列表中没有该网络',
            0xFB: '网络不存在',
            0xFC: '系统忙碌',
            0xFE: '当前无抄表网络，请重新启动全网搜索',
            0xFF: '无数据传入或其他错误',
          };
          this.configResult = `配置失败: ${errMap[ack] || '未知(0x' + ack.toString(16) + ')'}`;
          uni.showToast({ title: this.configResult, icon: 'none' });
        }
      },

      // ========== NTB 同步轮询 ==========
      startNtbPolling() {
        this.stopNtbPolling();
        this.ntbPolling = true;
        this.ntbRound = 0;

        this._sendFrame(buildNetQueryCmdBytes()); // 立即发一次

        this.ntbTimer = setInterval(() => {
          this.ntbRound++;
          if (this.ntbRound > 15) {
            this.stopNtbPolling();
            uni.showToast({ title: 'NTB同步超时，请重新入网', icon: 'none' });
            return;
          }
          this._sendFrame(buildNetQueryCmdBytes());
        }, 3000);
      },

      stopNtbPolling() {
        this.ntbPolling = false;
        if (this.ntbTimer) { clearInterval(this.ntbTimer); this.ntbTimer = null; }
      },
    }
  };
</script>

<style scoped>
  /* ===== 紧凑单屏版式：小卡 + 紧排 + 主色 #2563EB ===== */
  .container { display: flex; flex-direction: column; height: 100vh; background-color: #f2f4f8; }
  .status-bar { width: 100%; background: #ffffff; flex-shrink: 0; }
  .top-bar { display: flex; align-items: center; justify-content: center; padding: 20rpx; background: #2563EB; color: white; height: 88rpx; box-sizing: border-box; position: relative; }
  .back-btn { position: absolute; left: 30rpx; font-size: 40rpx; }
  .title { font-size: 34rpx; font-weight: 600; letter-spacing: 2rpx; }
  .main-content { flex: 1; padding: 20rpx 20rpx 40rpx; overflow-y: auto; }

  .card { background: #fff; border-radius: 20rpx; padding: 20rpx 24rpx; box-shadow: 0 2rpx 10rpx rgba(15,23,42,0.05); margin-bottom: 16rpx; }
  .card-title { display: flex; align-items: center; gap: 12rpx; margin-bottom: 16rpx; }
  .card-title-text { font-size: 26rpx; font-weight: 600; color: #1e293b; }
  .card-title-text::before { content: ''; display: inline-block; width: 6rpx; height: 24rpx; border-radius: 3rpx; background: #2563EB; margin-right: 12rpx; vertical-align: -3rpx; }
  .title-action { margin-left: auto; font-size: 24rpx; color: #2563EB; padding: 4rpx 8rpx; }

  /* 存储校时 */
  .time-pill { display: flex; justify-content: space-between; align-items: center; background: #f8fafc; border-radius: 12rpx; padding: 12rpx 20rpx; margin-bottom: 14rpx; }
  .time-label { font-size: 24rpx; color: #64748b; }
  .time-value { font-size: 26rpx; font-family: monospace; font-weight: 600; }
  .text-gray { color: #cbd5e1; }
  .text-blue { color: #2563EB; }

  /* 通用按钮行 */
  .btn-row { display: flex; gap: 12rpx; }
  .btn-row-gap { margin-top: 12rpx; }
  .btn-solid { flex: 1; height: 60rpx; line-height: 60rpx; font-size: 25rpx; font-weight: 500; background: #2563EB; color: #fff; border: none; border-radius: 12rpx; padding: 0; margin: 0; }
  .btn-solid::after { border: none; }
  .btn-solid[disabled] { opacity: 0.45; }
  .btn-ghost { flex: 1; height: 60rpx; line-height: 60rpx; font-size: 25rpx; font-weight: 500; background: #e6f1fb; color: #185fa5; border: none; border-radius: 12rpx; padding: 0; margin: 0; }
  .btn-ghost::after { border: none; }
  .btn-ghost[disabled] { color: #94a3b8; background: #f1f5f9; }
  .btn-soft-danger { flex: 0.8; height: 60rpx; line-height: 60rpx; font-size: 25rpx; font-weight: 500; background: #fcebeb; color: #a32d2d; border: none; border-radius: 12rpx; padding: 0; margin: 0; }
  .btn-soft-danger::after { border: none; }
  .btn-soft-danger[disabled] { opacity: 0.45; }
  .btn-sm { flex: 1.2; }

  /* TF卡开关 */
  .switch-row { display: flex; align-items: center; justify-content: space-between; padding: 10rpx 0; border-bottom: 1rpx solid #f1f5f9; }
  .switch-row-last { border-bottom: none; }
  .switch-label { font-size: 26rpx; color: #334155; }

  /* 网络管理 */
  .badge { font-size: 20rpx; padding: 2rpx 14rpx; border-radius: 999rpx; }
  .badge-ok { background: #eaf3de; color: #3b6d11; }
  .badge-info { background: #e6f1fb; color: #185fa5; }
  .badge-warn { background: #faeeda; color: #854f0b; }
  .badge-bad { background: #fcebeb; color: #a32d2d; }

  .picker-slot { flex: 1.2; }
  .picker-slot-wide { flex: 1.6; }
  .mini-select { height: 60rpx; line-height: 60rpx; border: 1rpx solid #e2e8f0; border-radius: 12rpx; padding: 0 16rpx; font-size: 24rpx; color: #334155; background: #f8fafc; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .mini-select-disabled { opacity: 0.5; }
  .mini-select-placeholder { color: #94a3b8; }

  .net-list { max-height: 128rpx; margin-top: 12rpx; border: 1rpx solid #eef2f7; border-radius: 12rpx; overflow: hidden; }
  .net-row { display: flex; align-items: center; padding: 8rpx 14rpx; font-size: 22rpx; background: #f8fafc; }
  .net-row-alt { background: #fff; }
  .td-num { flex: 0 0 40rpx; text-align: center; color: #94a3b8; }
  .td-mac { flex: 1; font-family: monospace; color: #185fa5; }
  .td-rssi { flex: 0 0 90rpx; text-align: center; font-weight: 600; color: #16a34a; }
  .td-band { flex: 0 0 70rpx; text-align: center; color: #b47517; }
  .net-status-mini { margin-top: 12rpx; padding: 10rpx 16rpx; background: #f8fafc; border-radius: 10rpx; font-size: 22rpx; color: #475569; white-space: pre-line; line-height: 1.7; }

  /* 反馈/进度小字 */
  .mini-feedback { margin-top: 10rpx; font-size: 22rpx; color: #64748b; }

  /* 调试命令（折叠） */
  .debug-toggle { display: flex; align-items: center; justify-content: space-between; }
  .debug-arrow { font-size: 26rpx; color: #64748b; }
  .debug-hint { font-size: 22rpx; color: #94a3b8; }
  .debug-textarea { width: 100%; min-height: 130rpx; background: #f8fafc; border: 1rpx solid #e2e8f0; border-radius: 12rpx; padding: 16rpx; font-size: 25rpx; font-family: monospace; color: #1e293b; box-sizing: border-box; line-height: 1.6; margin-top: 16rpx; }
  .btn-debug-send { margin-top: 14rpx; width: 100%; height: 60rpx; line-height: 60rpx; font-size: 25rpx; font-weight: 500; background: #2563EB; color: #fff; border: none; border-radius: 12rpx; padding: 0; }
  .btn-debug-send::after { border: none; }
  .btn-debug-send[disabled] { opacity: 0.45; }
</style>