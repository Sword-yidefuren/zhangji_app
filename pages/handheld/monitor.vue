<template>
  <view class="container">
    <!-- 状态栏占位（对齐其它设备页的原生导航高度） -->
    <view class="status-bar" :style="{height: (statusBarHeight + 44) + 'px'}"></view>

    <!-- 顶部导航栏：左返回 / 中标题 / 右连接状态胶囊 -->
    <view class="top-bar">
      <view class="back-btn"><nav-back /></view>
      <text class="title">监控器</text>
      <view class="top-bar-chip">
        <ble-status-chip @chip-tap="openBleDrawer" />
      </view>
    </view>

    <!-- 内容区：紧凑单屏版式（参照掌机-参数配置页），一页放下全部功能 -->
    <scroll-view class="main-content" scroll-y="true">
      <view class="page-content">

        <!-- ===== 一、版本查询（0x96 主控版本，紧凑：标题行查询按钮 + 结果一行）===== -->
        <view class="card">
          <view class="card-title">
            <text class="card-title-text">版本查询</text>
            <text class="title-action" @click="queryMasterVersion">查询</text>
          </view>
          <view class="mini-line">
            <text class="mini-line-label">主控版本</text>
            <text class="mini-line-val" :class="mcuVersion ? '' : 'mini-line-placeholder'">{{ mcuVersion || '未查询' }}</text>
          </view>
        </view>

        <!-- ===== 二、4G参数（0x5B 配置 + 0x5C 查询 合并一卡）=====
             下行 2 字节：[4G使能 1B][4G上报配置 1B]
               4G使能   ：0x00 关闭4G连接 / 0x01 开启4G连接
               上报配置 ：bit0 业务帧上报 / bit1 成功率上报 / bit2 节点信息上报 /
                          bit3 抄表上报 / bit4 并发抄表上报，bit5 固定 0
             上行：0x5B 回 1 字节（01 成功 / FF 失败）；0x5C 回 4 字节 [使能][位图][端口 2B] -->
        <view class="card">
          <view class="card-title">
            <text class="card-title-text">4G参数</text>
            <text class="title-action" @click="queryG4Params">查询4G</text>
          </view>

          <view class="seg-group">
            <view class="seg-item" :class="{ 'seg-active': g4Enabled === 0 }" @click="g4Enabled = 0">关闭4G</view>
            <view class="seg-item" :class="{ 'seg-active': g4Enabled === 1 }" @click="g4Enabled = 1">开启4G</view>
          </view>

          <view class="bit-grid">
            <view
              class="bit-cell"
              v-for="item in G4_REPORT_BITS"
              :key="item.bit"
              @click="toggleReportBit(item.bit)"
            >
              <view class="bit-check" :class="{ 'bit-checked': g4ReportBits[item.bit] }">
                <text v-if="g4ReportBits[item.bit]" class="bit-checkmark">✓</text>
              </view>
              <text class="bit-label">{{ item.label }}</text>
            </view>
          </view>

          <view class="btn-row btn-row-gap">
            <view class="mini-inline">
              <text class="mini-inline-label">配置字节</text>
              <text class="mini-inline-val">{{ g4ReportByteText }}</text>
            </view>
            <button class="btn-solid btn-sm" @click="configG4Params">下发4G参数</button>
          </view>

          <view class="mini-feedback" v-if="g4ConfigResult">下发结果：{{ g4ConfigResult }}</view>
          <view class="mini-feedback" v-if="g4QueryRaw || g4QueryEnabled">
            <text v-if="g4QueryEnabled">4G使能：{{ g4QueryEnabled }} · 上报：{{ g4QueryReport }} · 端口：{{ g4QueryPort }}</text>
            <text v-else>{{ g4QueryRaw }}</text>
          </view>
        </view>

        <!-- ===== 三、TF卡存储配置（0x28·0x58·0x59·0x5A，紧凑版：开关即状态）=====
             协议组帧/解析与状态逻辑由 common/tf-card.js 的 tfCardMixin 提供，本页不复制 -->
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

        <!-- ===== 四、网络管理（0x31 状态 / 0x33 频段搜索 / 0x32 入网，紧凑单卡）===== -->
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

      </view>
    </scroll-view>

    <!-- 蓝牙连接抽屉：顶栏胶囊 / 「未连接就点功能」的拦截，都落到这里 -->
    <ble-drawer
      ref="bleDrawer"
      title="连接监控器"
      @connect="onDrawerConnected"
      @disconnect="onDrawerDisconnected"
    />
  </view>
</template>

<script>
  // 监控器页（大厅 →「监控器」）
  // 功能：版本查询(0x96) / 4G参数配置+查询(0x5B·0x5C) / TF卡存储配置(0x28·0x58·0x59·0x5A) / 网络管理(0x31·0x33·0x32)
  //
  // ⚠️ 设备边界（别搞混，这页的功能原本被我错放到「中继器」页过）：
  //     监控器  ≠ 中继器（大厅两张并列卡片，各自独立）
  //     监控器  ≠ 移动集中器（`pages/handheld/mobile-concentrator.vue`，只从掌机九宫格第 6 项进）
  import authCheck from '@/common/app-mixin.js';
  // 「未连接拦截 + 连上自动继续」混入
  import ensureConnectedMixin from '@/common/ensure-connected.js';
  // ⚠️ 连接交互两件套必须在这里静态 import + 注册（写进混入的 components 不会被编译器登记）
  import BleDrawer from '@/components/ble-drawer.vue';
  import BleStatusChip from '@/components/ble-status-chip.vue';
  // TF卡存储配置：协议 + 状态逻辑（与「掌机-参数配置」页共用同一份，勿在本页复制）
  import { tfCardMixin } from '@/common/tf-card.js';
  import { parseMasterVersion } from '@/common/meter-protocol.js';
  // 网络管理（与「掌机-参数配置」页同一套）：0x31 网络状态解析 + 频段搜索(0x33)公共逻辑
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

  // ⚠️ Options API 里模块级常量**不会**暴露给 template，必须放进 data 才能 v-for
  // （与 mobile-concentrator.vue 把 CMD_CONFIG 放进 data 是同一个原因）
  const G4_REPORT_BITS = [
    { bit: 0, label: '业务帧上报' },
    { bit: 1, label: '成功率上报' },
    { bit: 2, label: '节点信息上报' },
    { bit: 3, label: '抄表上报' },
    { bit: 4, label: '并发抄表上报' },
  ];

  const FUNC_MASTER_VERSION = 0x96;   // 主控版本查询
  const FUNC_G4_CONFIG      = 0x5B;   // 4G参数配置（下行 2B / 上行 1B）
  const FUNC_G4_QUERY       = 0x5C;   // 4G参数查询

  export default {
    mixins: [authCheck, tfCardMixin, ensureConnectedMixin],
    components: { BleDrawer, BleStatusChip },
    data() {
      return {
        G4_REPORT_BITS,
        statusBarHeight: 0,

        // ---- 版本查询（0x96）----
        mcuVersion: '',

        // ---- 4G参数配置（0x5B）----
        g4Enabled: 0,           // 下行第 1 字节：0x00 关闭 / 0x01 开启
        g4ReportBits: [false, false, false, false, false],  // 下标即 bit 号（bit0~bit4）
        g4ConfigResult: '',

        // ---- 4G参数查询（0x5C）----
        g4QueryEnabled: '',   // '开启4G连接' / '关闭4G连接'
        g4QueryReport: '',    // '0x1F（业务帧上报/…）'
        g4QueryPort: '',      // '8080（原始字节 1F 90）'
        g4QueryRaw: '',       // 长度不符时原样展示的原始 HEX

        // ===== 网络管理（与掌机-参数配置页同一套） =====
        // 场景标识：guowang(国网) / nanwang(南网)，入口 scene 参数透传（缺省国网）
        scene: 'guowang',
        querying: false,
        netStatusText: '',
        scanning: false,
        scanRound: 0,
        scanTimer: null,
        scanFuseTimer: null,
        networkList: [],
        scanOptionIdx: 0,
        selectedNetIdx: -1,
        configuring: false,
        configResult: '',
        ntbPolling: false,
        ntbTimer: null,
        ntbRound: 0,
      };
    },

    computed: {
      // 按位合成（本地计算）：勾选 → 下行第 2 字节
      g4ReportByte() {
        let v = 0;
        this.g4ReportBits.forEach((on, bit) => { if (on) v |= (1 << bit); });
        return v;
      },
      g4ReportByteText() {
        return '0x' + this.g4ReportByte.toString(16).toUpperCase().padStart(2, '0');
      },
      // 标题行状态徽章：从最近一次 0x31 查询结果提炼（无结果不显示）
      netStatusBadge() {
        const t = this.netStatusText || '';
        if (/已入网/.test(t)) return { text: '已入网', cls: 'ok' };
        if (/搜索中/.test(t)) return { text: '搜索中', cls: 'info' };
        if (/无网络/.test(t)) return { text: '无网络', cls: 'warn' };
        if (/失败|错误/.test(t)) return { text: '异常', cls: 'bad' };
        return null;
      },
      // ── 频段搜索（0x33）档位：国网 5 项 / 南网 4 项，末项恒为「全频段」 ──
      bandOptions() {
        return getBandOptionLabels(this.scene);
      },
      scanModeLabel() {
        return getBandOptionLabel(this.scene, this.scanOptionIdx);
      },
      networkOptions() {
        return this.networkList.map(n => this._formatNetLabel(n));
      },
      selectedNetLabel() {
        if (this.selectedNetIdx < 0) return '';
        return this._formatNetLabel(this.networkList[this.selectedNetIdx]);
      },
    },

    onLoad(options) {
      // 场景标识：国网/南网（网络管理按 scene 决定频段档位表），入口透传 ?scene=nanwang 即南网
      this.scene = (options && options.scene === 'nanwang') ? 'nanwang' : 'guowang';
      // 频段下拉默认档位 = 全频段
      this.scanOptionIdx = getDefaultBandOptionIdx(this.scene);
      try {
        this.statusBarHeight = uni.getSystemInfoSync().statusBarHeight || 20;
      } catch (e) {
        this.statusBarHeight = 20;
      }

      const bm = this.$bluetoothManager;
      if (bm) {
        // 订阅已拼接好的完整帧（引擎侧 recvBuffer 拼帧后 emit）
        this._dataReceivedHandler = (res) => { this.handleData(res); };
        bm.on('dataReceived', this._dataReceivedHandler);
      }
      // 把全局广播的原始数据喂回本页的 BM 实例，保证本页解析链路有数据；
      // 同时分发网络管理帧（0x31/0x33/0x32）—— 与掌机-参数配置页同一套解析
      this._globalBleHandler = (res) => {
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

      // 静默重连上次用过的监控器（12 小时内的记录）
      this.autoReconnect();
    },

    onUnload() {
      const bm = this.$bluetoothManager;
      if (bm && this._dataReceivedHandler) bm.off('dataReceived', this._dataReceivedHandler);
      if (this._globalBleHandler) uni.$off('GLOBAL_BLE_DATA_RECEIVED', this._globalBleHandler);
      // 网络管理：停止搜索轮询与 NTB 轮询
      this.stopFullScan();
      this.stopNtbPolling();
    },

    methods: {
      goBack() {
        uni.navigateBack();
      },

      /** 顶栏胶囊 → 打开连接抽屉 */
      openBleDrawer() {
        const d = this.$refs.bleDrawer;
        if (d) d.open();
      },

      // 整体替换数组而非原地改下标：小程序端 setData 对数组下标赋值不可靠
      toggleReportBit(bit) {
        const next = this.g4ReportBits.slice();
        next[bit] = !next[bit];
        this.g4ReportBits = next;
      },

      // ==================== 收发基础设施 ====================

      checkDeviceConnection() {
        const bm = this.$bluetoothManager;
        if (!bm) return false;
        const st = bm.getConnectionStatus();
        if (st && st.isConnected && st.connectedDevice) return true;
        uni.showToast({ title: '请先连接设备', icon: 'none' });
        return false;
      },

      /** 补 CS 后发送一帧（不含 CS 的整帧传入） */
      sendFrame(cmdBytes) {
        if (!this.checkDeviceConnection()) return;
        const bm = this.$bluetoothManager;
        const did = bm.getConnectionStatus().connectedDevice;
        const full = cmdBytes.concat([bm.calculateChecksum(cmdBytes)]);
        const hexStr = full.map((b) => b.toString(16).padStart(2, '0')).join(' ').toUpperCase();
        Promise.resolve(bm.sendCommandToDevice(did, hexStr)).catch((e) => {
          console.error('[监控器] 发送失败:', e);
          uni.showToast({ title: '发送失败', icon: 'none' });
        });
      },

      /** 网络管理通用发送入口（sendFrame 的别名，保持与掌机-参数配置页方法名对齐） */
      _sendFrame(cmdBytes) {
        this.sendFrame(cmdBytes);
      },

      /** 未连接时弹 toast 的取设备方式（网络管理各方法沿用掌机页写法） */
      _getBluetooth() {
        const bm = this.$bluetoothManager;
        if (!bm || !bm.getConnectionStatus().isConnected) {
          uni.showToast({ title: '请先连接设备', icon: 'none' });
          return null;
        }
        const did = bm.getConnectionStatus().connectedDevice;
        if (!did) { uni.showToast({ title: '未找到设备ID', icon: 'none' }); return null; }
        return { bm, did };
      },

      handleData(res) {
        if (!res || !res.value) return;
        const bytes = new Uint8Array(res.value);
        // 兼容 AA/55 帧头（同为 [头][通道][功能码][长度2B][数据][CS]）
        if (bytes.length < 7 || (bytes[0] !== 0xAA && bytes[0] !== 0x55)) return;
        const funcCode = bytes[2];
        const dataLength = (bytes[3] << 8) | bytes[4];
        this.dispatchFrame(funcCode, bytes.slice(5, 5 + dataLength));
      },

      /** 功能码分发：新增功能码必须在这里补分支 */
      dispatchFrame(funcCode, data) {
        // TF卡（0x28/0x58/0x59/0x5A）交给公共 mixin
        if (this.isTfCardFunc(funcCode)) { this.handleTfCardResponse(funcCode, data); return; }
        if (funcCode === FUNC_MASTER_VERSION) { this.handleMasterVersion(data); return; }
        if (funcCode === FUNC_G4_CONFIG) { this.handleG4ConfigAck(data); return; }
        if (funcCode === FUNC_G4_QUERY) { this.handleG4QueryResult(data); return; }
        console.log('[监控器] 未处理的功能码 0x' + funcCode.toString(16).toUpperCase(), data);
      },

      // ==================== ① 版本查询 0x96 ====================
      // 手动点击查询：无 toast、不自动查（三处 0x96 统一口径）。
      // ⚠️ 未连接时 ensureConnected 会弹抽屉，连上后自动补发这一帧，不会丢操作意图。
      queryMasterVersion() {
        this.ensureConnected(() => {
          this.sendFrame([0x55, 0x00, FUNC_MASTER_VERSION, 0x00, 0x01, 0x00]);
        });
      },

      handleMasterVersion(data) {
        this.mcuVersion = parseMasterVersion(data);
      },

      // ==================== ② 4G参数配置 0x5B ====================
      // 下行 2B：[4G使能][4G上报配置]；上行 1B：01 配置成功 / FF 配置失败
      buildG4ConfigCmdBytes() {
        return [0x55, 0x00, FUNC_G4_CONFIG, 0x00, 0x02, this.g4Enabled === 1 ? 0x01 : 0x00, this.g4ReportByte];
      },

      configG4Params() {
        this.ensureConnected(() => {
          this.g4ConfigResult = '下发中…';
          this.sendFrame(this.buildG4ConfigCmdBytes());
        });
      },

      handleG4ConfigAck(data) {
        const val = (data && data.length >= 1) ? data[0] : -1;
        if (val === 0x01) {
          this.g4ConfigResult = '配置成功';
          uni.showToast({ title: '4G参数配置成功', icon: 'success' });
          return;
        }
        const errText = val === 0xFF ? '配置失败'
          : (val < 0 ? '未收到数据' : '未知状态 0x' + val.toString(16).toUpperCase().padStart(2, '0'));
        this.g4ConfigResult = errText;
        uni.showToast({ title: '4G参数配置失败', icon: 'none' });
      },

      // ==================== ③ 4G参数查询 0x5C ====================
      // 下行 1 字节 [00]（长度域 0x0001）；上行 4 字节：[4G使能 1B][4G上报位图 1B][端口号 2B]
      buildG4QueryCmdBytes() {
        return [0x55, 0x00, FUNC_G4_QUERY, 0x00, 0x01, 0x00];
      },

      queryG4Params() {
        this.ensureConnected(() => {
          this._clearG4Query();
          this.g4QueryRaw = '查询中…';
          this.sendFrame(this.buildG4QueryCmdBytes());
        });
      },

      _clearG4Query() {
        this.g4QueryEnabled = '';
        this.g4QueryReport = '';
        this.g4QueryPort = '';
        this.g4QueryRaw = '';
      },

      handleG4QueryResult(data) {
        const hex2 = (b) => b.toString(16).toUpperCase().padStart(2, '0');
        const hexAll = (arr) => Array.from(arr).map(hex2).join(' ');

        if (!data || data.length === 0) { this._clearG4Query(); this.g4QueryRaw = '未收到数据'; return; }

        // 期望 4 字节；长度不符时不作解释，原样打出来便于对照固件
        if (data.length < 4) {
          this._clearG4Query();
          this.g4QueryRaw = '原始回包：' + hexAll(data) + '（长度 ' + data.length + '，与预期 4 字节不符）';
          uni.showToast({ title: '已收到回包', icon: 'none' });
          return;
        }

        const en = data[0], rep = data[1];
        // ⚠️ 端口号 2 字节的字节序 boss 未明确 → 按「高字节在前」解释，并把原始两字节一并显示
        const port = (data[2] << 8) | data[3];

        this.g4QueryEnabled = en === 0x01 ? '开启4G连接'
          : en === 0x00 ? '关闭4G连接'
          : '未知(0x' + hex2(en) + ')';
        this.g4QueryReport = '0x' + hex2(rep);
        this.g4QueryPort = port + '';

        // 回填到配置区，方便「查 → 改 → 下发」
        this.g4Enabled = (en === 0x01) ? 1 : 0;
        const bits = [false, false, false, false, false];
        for (let i = 0; i < bits.length; i++) bits[i] = (rep & (1 << i)) !== 0;
        this.g4ReportBits = bits;

        if (data.length > 4) {
          this.g4QueryRaw = '附加数据：' + hexAll(data.slice(4)) + '（超出预期的 ' + (data.length - 4) + ' 字节）';
        }
        uni.showToast({ title: '查询完成', icon: 'success' });
      },

      // ==================== ④ 网络管理（0x31 状态 / 0x33 搜索 / 0x32 入网） ====================

      // ========== 1. 网络状态查询 (0x31) ==========
      queryNetworkStatus() {
        const bt = this._getBluetooth();
        if (!bt) return;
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
  /* ===== 紧凑单屏版式（参照掌机-参数配置页）：小卡 + 紧排 + 主色 #2563EB ===== */
  .container { display: flex; flex-direction: column; height: 100vh; background-color: #f2f4f8; }
  .status-bar { width: 100%; background: #ffffff; flex-shrink: 0; }
  .top-bar { display: flex; align-items: center; justify-content: center; padding: 20rpx; background: #2563EB; color: white; height: 88rpx; box-sizing: border-box; position: relative; flex-shrink: 0; }
  .back-btn { position: absolute; left: 30rpx; font-size: 40rpx; }
  .title { font-size: 34rpx; font-weight: 600; color: #ffffff; }
  /* 顶栏右侧连接状态胶囊（宿主包装层，保证在绝对定位里被正确量尺） */
  .top-bar-chip { position: absolute; right: 24rpx; display: flex; align-items: center; }

  .main-content { flex: 1; }
  .page-content { padding: 16rpx 16rpx 40rpx; }

  .card { background: #fff; border-radius: 20rpx; padding: 20rpx 24rpx; margin-bottom: 16rpx; box-shadow: 0 2rpx 10rpx rgba(15,23,42,0.05); }
  .card-title { display: flex; align-items: center; gap: 12rpx; margin-bottom: 14rpx; }
  .card-title-text { font-size: 26rpx; font-weight: 600; color: #1e293b; }
  .card-title-text::before { content: ''; display: inline-block; width: 6rpx; height: 24rpx; border-radius: 3rpx; background: #2563EB; margin-right: 12rpx; vertical-align: -3rpx; }
  .title-action { margin-left: auto; font-size: 24rpx; color: #2563EB; padding: 4rpx 8rpx; }

  /* 版本查询：结果一行 */
  .mini-line { display: flex; justify-content: space-between; align-items: center; background: #f8fafc; border-radius: 12rpx; padding: 12rpx 20rpx; }
  .mini-line-label { font-size: 24rpx; color: #64748b; }
  .mini-line-val { font-size: 26rpx; font-family: monospace; font-weight: 600; color: #2563EB; word-break: break-all; }
  .mini-line-placeholder { color: #cbd5e1; font-weight: 400; }

  /* 4G使能：二选一分段控件（紧凑） */
  .seg-group { display: flex; background: #f0f2f5; border-radius: 12rpx; padding: 4rpx; margin-bottom: 12rpx; }
  .seg-item { flex: 1; text-align: center; font-size: 24rpx; color: #64748b; padding: 10rpx 0; border-radius: 10rpx; }
  .seg-active { background: #2563EB; color: #fff; font-weight: 500; }

  /* 4G上报配置：按位多选（两列网格压缩高度） */
  .bit-grid { display: flex; flex-wrap: wrap; }
  .bit-cell { width: 50%; display: flex; align-items: center; padding: 8rpx 8rpx; box-sizing: border-box; }
  .bit-check { width: 30rpx; height: 30rpx; border: 2rpx solid #b9c2cc; border-radius: 6rpx; background: #fff; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
  .bit-checked { background: #2563EB; border-color: #2563EB; }
  .bit-checkmark { color: #fff; font-size: 20rpx; font-weight: bold; line-height: 1; }
  .bit-label { flex: 1; font-size: 24rpx; color: #334155; margin-left: 12rpx; }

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

  /* 配置字节小徽标 */
  .mini-inline { flex: 1; display: flex; align-items: center; gap: 10rpx; background: #f8fafc; border-radius: 12rpx; padding: 0 16rpx; height: 60rpx; box-sizing: border-box; }
  .mini-inline-label { font-size: 22rpx; color: #64748b; }
  .mini-inline-val { font-size: 24rpx; font-family: monospace; font-weight: 600; color: #2563EB; }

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
</style>
