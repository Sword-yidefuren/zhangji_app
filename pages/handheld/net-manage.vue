<template>
  <view class="container">
    <!-- 状态栏占位（对齐调试宝原生导航栏高度） -->
    <view class="status-bar" :style="{height: (statusBarHeight + 44) + 'px'}"></view>
    <view class="top-bar">
      <view class="back-btn"><nav-back /></view>
      <text class="title">网络管理</text>
    </view>

    <scroll-view class="main-content" scroll-y="true">
      <view class="page-content">

      <!-- 卡片1：网络状态查询 -->
      <view class="card">
        <view class="card-title">
          <text class="card-title-text">网络状态查询</text>
        </view>
        <button class="btn-primary" @click="queryNetworkStatus">查询网络状态</button>
        <view class="status-box" v-if="netStatusText">
          <text class="status-line">{{ netStatusText }}</text>
        </view>
        <view class="status-box" v-else-if="!querying">
          <text class="status-hint">点击按钮查询当前联网状态</text>
        </view>
        <view class="status-box" v-if="querying">
          <text class="status-hint">查询中...</text>
        </view>
      </view>

      <!-- 卡片2：频段搜索（原「全频段搜索」） -->
      <view class="card">
        <view class="card-title">
          <text class="card-title-text">频段搜索</text>
        </view>

        <!-- 频段档位下拉：选项表由 scene 决定（国网 5 项 / 南网 4 项，末项恒为「全频段」） -->
        <picker
          class="scan-picker"
          mode="selector"
          :range="bandOptions"
          :value="scanOptionIdx"
          :disabled="scanning"
          @change="onBandSelect"
        >
          <view class="scan-mode-view" :class="{ 'scan-mode-disabled': scanning }">
            <text class="scan-mode-label">搜索频段</text>
            <text class="scan-mode-value">{{ scanModeLabel }} ▾</text>
          </view>
        </picker>

        <view class="btn-row">
          <button
            class="btn-primary btn-search"
            :class="{ 'btn-disabled': scanning }"
            :disabled="scanning"
            @click="startFullScan"
          >{{ scanning ? '搜索中...' : '启动搜索' }}</button>
          <button class="btn-danger" :disabled="!scanning" @click="stopFullScan">停止</button>
        </view>
        <text class="status-text" v-if="scanning">搜索中... (第{{ scanRound }}轮) · {{ scanModeLabel }}</text>
        <text class="status-text status-green" v-if="networkList.length > 0">找到 {{ networkList.length }} 个网络</text>
        <text class="status-text status-hint" v-else-if="!scanning">选择频段后点击启动搜索</text>

        <!-- 网络列表 -->
        <scroll-view class="net-list-scroll" scroll-y="true" v-if="networkList.length > 0">
          <view v-for="(net, idx) in networkList" :key="idx" class="net-row" :class="{ 'row-alt': idx % 2 === 1 }">
            <text class="td-num">{{ idx + 1 }}</text>
            <text class="td-mac">{{ net.ccoMacFormatted || net.ccoMac }}</text>
            <text class="td-rssi">信号:{{ net.rssiRaw }}</text>
            <text class="td-band">频段:{{ net.freqBand }}</text>
          </view>
        </scroll-view>
      </view>

      <!-- 卡片3：手动配置网络 -->
      <view class="card">
        <view class="card-title">
          <text class="card-title-text">手动配置网络</text>
        </view>
        <view class="no-net-tip" v-if="networkList.length === 0">
          <text>⚠️ 请先搜索网络，再进行入网配置</text>
        </view>
        <view class="form-item" v-if="networkList.length > 0">
          <picker mode="selector" :range="networkOptions" @change="onNetworkSelect">
            <view class="picker">{{ selectedNetLabel || '请选择网络' }}</view>
          </picker>
        </view>
        <button
          class="btn-primary"
          :disabled="networkList.length === 0 || selectedNetIdx < 0"
          @click="configNetwork"
        >入网配置</button>
        <text class="status-text" v-if="configuring">配置中...</text>
        <text class="status-text status-green" v-if="configResult">{{ configResult }}</text>

        <!-- NTB 轮询状态 -->
        <text class="status-text status-hint" v-if="ntbPolling">NTB 同步轮询中... (第{{ ntbRound }}次)</text>
      </view>

      </view>
    </scroll-view>
  </view>
</template>

<script>
  import authCheck from '@/common/app-mixin.js';
  import { parseNetworkInfo31 } from '@/common/parse-node-info.js';
  // 频段档位表 / 0x33 数据域组帧 / 0x31 轮询帧 / 搜索超时保护 / 0x33 回执码表
  // （与反窃电 anti-theft.vue、调试助手 network.vue 共用同一份逻辑）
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
    mixins: [authCheck],
    data() {
      return {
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
        // 频段档位下标（bandOptions 的下标；末项恒为「全频段」）。
        // 真实初值在 onLoad 里按 scene 用 getDefaultBandOptionIdx() 设置，这里只占位。
        scanOptionIdx: 0,

        // 手动配置
        selectedNetIdx: -1,
        configuring: false,
        configResult: '',

        // NTB 轮询
        ntbPolling: false,
        ntbTimer: null,
        ntbRound: 0,
        statusBarHeight: 0,
      };
    },

    computed: {
      networkOptions() {
        return this.networkList.map(n => this._formatNetLabel(n));
      },
      selectedNetLabel() {
        if (this.selectedNetIdx < 0) return '';
        return this._formatNetLabel(this.networkList[this.selectedNetIdx]);
      },
      // ── 频段搜索（0x33）档位 ──
      // 选项表由公共模块按 scene 生成：国网 5 项 / 南网 4 项，末项恒为「全频段」
      bandOptions() {
        return getBandOptionLabels(this.scene);
      },
      // 当前档位文案（下拉框右侧 + 搜索状态行共用）
      scanModeLabel() {
        return getBandOptionLabel(this.scene, this.scanOptionIdx);
      },
    },

    onLoad(options) {
      this.scene = (options && options.scene === 'nanwang') ? 'nanwang' : 'guowang';
      // 频段下拉默认档位 = 全频段，保证首屏行为与改造前的「一键全频段搜索」一致
      this.scanOptionIdx = getDefaultBandOptionIdx(this.scene);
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
        const dataLen = (bytes[3] << 8) | bytes[4];
        const data = bytes.slice(5, 5 + dataLen);

        if (funcCode === 0x31) { this.handleQueryResponse(data, dataLen); }
        else if (funcCode === 0x33) { this.handleScanAck(data); }
        else if (funcCode === 0x32) { this.handleConfigResponse(data); }

        const bm2 = this.$bluetoothManager;
        if (bm2 && typeof bm2.processReceivedValue === 'function') {
          bm2.processReceivedValue(res.value, res.deviceId);
        }
      };
      uni.$on('GLOBAL_BLE_DATA_RECEIVED', this._globalBleHandler);
    },

    onUnload() {
      this.stopFullScan();
      this.stopNtbPolling();
      if (this._globalBleHandler) {
        uni.$off('GLOBAL_BLE_DATA_RECEIVED', this._globalBleHandler);
      }
    },

    methods: {
      goBack() { uni.navigateBack(); },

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
       * 真正的搜索结果一律靠 0x31 轮询取。
       * _sendFrame 内部会自动补校验码 CS，故这里传「不含 CS」的帧。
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

        // 搜索过程中的 0x31 回包也在 handleQueryResponse 中处理，更新 networkList
      },

      // 频段下拉选择：方案A 只更新档位；若想改成"选完即搜"，在此末尾追加 this.startFullScan() 即可
      onBandSelect(e) {
        this.scanOptionIdx = Number(e.detail.value);
      },

      // 网络条目统一文案：MAC + 信号 + 频段（networkOptions / selectedNetLabel 共用，避免两份重复拼接）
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
       * 0x00=正在搜索 → 设备已受理，继续 0x31 轮询取结果；
       * 其余（FF 参数错误 / FE 载波初始化 / FD 扫描繁忙 / FC 频段切换繁忙 / FB 频段非法）
       * → 设备已明确拒绝本次搜索，必须【立刻停轮询】，否则白等满 180s。
       * 码表与分类见 common/net-band-scan.js 的 SCAN_ACK_CODES / getScanAckInfo。
       * ⚠️ 失败时不重置 scanOptionIdx，让用户自己看到当时选的是哪个档位。
       */
      handleScanAck(data) {
        if (!data || data.length < 1) return;
        const ack = getScanAckInfo(data[0]);
        if (ack.ok) {
          this.netStatusText = '搜索回执: ' + ack.text;
          return;
        }
        this.netStatusText = '搜索失败: ' + ack.text + ack.hint;
        this.stopFullScan();   // 会一并清掉 scanTimer 与 scanFuseTimer
        uni.showToast({ title: ack.text, icon: 'none' });
      },

      /**
       * 0x31 网络状态查询回包（本页唯一的实现）
       * 解析交给公共模块 parseNetworkInfo31(data, scene)，自动适配国网 15B / 南网 13B 块。
       * 搜索中：按 CCO MAC 合并进 networkList（供「手动配置网络」下拉使用）；
       * 非搜索中：只把结果拼成 netStatusText 展示。
       *
       * 历史说明：本方法原来有第二份同名实现（写死国网 15B 块解析，且解析出的 networks
       * 只是局部变量、从不写入 this.networkList），JS 对象字面量中本份会静默覆盖它，
       * 那份是死代码，已于 2026-09-14 删除。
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
  .container { display: flex; flex-direction: column; height: 100vh; background-color: #f5f7fa; }
  .status-bar { width: 100%; background: #ffffff; flex-shrink: 0; }
  .top-bar { display: flex; align-items: center; justify-content: center; padding: 20rpx; background: linear-gradient(135deg, #2563EB 0%, #1D4ED8 100%); color: white; height: 88rpx; box-sizing: border-box; position: relative; }
  .back-btn { position: absolute; left: 30rpx; font-size: 40rpx; cursor: pointer; }
  .title { font-size: 36rpx; font-weight: bold; }
  .main-content { flex: 1; }
  .page-content { padding: 20rpx; }

  .card { background: #fff; border-radius: 16rpx; padding: 20rpx; margin-bottom: 20rpx; }
  .card-title { font-size: 36rpx; font-weight: 600; margin-bottom: 20rpx; border-left: 10rpx solid #007aff; padding-left: 20rpx; }
  .card-title-text { color: #007aff; }

  .btn-row { display: flex; gap: 16rpx; margin-bottom: 12rpx; }
  .btn-primary {
    width: 100%; height: 80rpx; line-height: 80rpx; font-size: 30rpx; font-weight: 600;
    background: linear-gradient(135deg, #2563EB, #1D4ED8); color: #fff; border: none; border-radius: 12rpx;
  }
  .btn-search { flex: 1; width: auto; }
  .btn-disabled { background: linear-gradient(135deg, #bdc3c7, #95a5a6); }
  .btn-danger {
    flex: 1; height: 80rpx; line-height: 80rpx; font-size: 30rpx; font-weight: 600;
    background: linear-gradient(135deg, #e74c3c, #c0392b); color: #fff; border: none; border-radius: 12rpx;
  }
  .btn-danger[disabled] { opacity: 0.5; }

  .status-box { margin-top: 16rpx; padding: 16rpx; background: #f0f2f5; border-radius: 10rpx; }
  .status-line { font-size: 26rpx; color: #333; white-space: pre-line; line-height: 1.8; }
  .status-text { display: block; text-align: center; margin-top: 12rpx; font-size: 26rpx; color: #2563EB; }
  .status-green { color: #2ecc71; }
  .status-hint { color: #bdc3c7; }

  .net-list-scroll { max-height: 500rpx; margin-top: 12rpx; }
  .net-row { display: flex; align-items: center; padding: 14rpx 10rpx; border-bottom: 1rpx solid #eee; font-size: 24rpx; }
  .row-alt { background: #fafbfc; }
  .td-num { flex: 0 0 50rpx; text-align: center; color: #999; }
  .td-mac { flex: 1; font-family: monospace; color: #2563EB; }
  .td-rssi { flex: 0 0 140rpx; text-align: center; font-weight: bold; color: #2ecc71; }
  .td-band { flex: 0 0 100rpx; text-align: center; color: #e67e22; }

  .no-net-tip { padding: 20rpx; text-align: center; font-size: 24rpx; color: #e67e22; }
  .form-item { margin: 16rpx 0; }
  .picker {
    padding: 20rpx; border: 2rpx solid #d0d0d0; border-radius: 12rpx;
    font-size: 28rpx; color: #333; background: #fafbfc;
  }
  /* ===== 频段搜索下拉（0x33）===== */
  /* 触发区复刻 .picker 的观感，改为左右分栏：左侧固定标题，右侧显示当前档位 */
  .scan-picker { display: block; margin-bottom: 16rpx; }
  .scan-mode-view {
    display: flex; justify-content: space-between; align-items: center;
    padding: 20rpx; border: 2rpx solid #d0d0d0; border-radius: 12rpx;
    font-size: 28rpx; color: #333; background: #fafbfc;
  }
  .scan-mode-label { color: #666; }
  .scan-mode-value { color: #2563EB; font-weight: 600; }
  /* 搜索中禁用下拉。用 class 而非 [disabled] 属性选择器，避免小程序端兼容差异 */
  .scan-mode-disabled { opacity: .5; }
</style>
