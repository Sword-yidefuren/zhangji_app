<template>
  <view class="container">
    <!-- 状态栏占位（对齐调试宝原生导航栏高度） -->
    <view class="status-bar" :style="{height: (statusBarHeight + 44) + 'px'}"></view>
    <view class="top-bar">
      <view class="back-btn"><nav-back /></view>
      <text class="title">载波监控</text>
    </view>

    <scroll-view class="main-content" scroll-y="true">
      <view class="page-content">
      <!-- ===== 区域一：侦听控制（三按钮一行） ===== -->
      <view class="card">
        <view class="btn-row">
          <button
            class="btn-detect"
            :class="{ 'btn-searching': listening }"
            :disabled="listening"
            @click="startListening"
          >{{ listening ? '侦听中...' : '开始侦听' }}</button>
          <button
            class="btn-detect btn-stop"
            :disabled="!listening"
            @click="stopListening"
          >停止侦听</button>
          <button
            class="btn-detect btn-clear"
            :disabled="nodeList.length === 0"
            @click="nodeList = []"
          >清空列表</button>
          <button
            class="btn-detect btn-export"
            :disabled="nodeList.length === 0"
            @click="exportNodeListXlsx"
          >导出</button>
        </view>
      </view>

      <!-- ===== 区域二：节点列表（固定方框，始终显示） ===== -->
      <view class="card">
        <view class="card-title">
          <text class="card-title-text">节点列表 ({{ nodeList.length }}个)</text>
        </view>
        <scroll-view class="node-table-scroll" scroll-y="true">
          <!-- 表头 -->
          <view class="node-table-header">
            <text class="th th-mac" style="text-align:center">通信地址</text>
            <text class="th th-nid" @click="sortBy('nid')">网络ID<text class="sort-arrow">{{ sortArrow('nid') }}</text></text>
            <text class="th th-level" @click="sortBy('level')">层级<text class="sort-arrow">{{ sortArrow('level') }}</text></text>
            <text class="th th-rssi" @click="sortBy('rssi')">信号强度<text class="sort-arrow">{{ sortArrow('rssi') }}</text></text>
            <text class="th th-snr" @click="sortBy('snr')">信噪比<text class="sort-arrow">{{ sortArrow('snr') }}</text></text>
            <text class="th th-rate" @click="sortBy('successRate')">成功率<text class="sort-arrow">{{ sortArrow('successRate') }}</text></text>
          </view>
          <!-- 数据行 -->
          <view v-for="(node, idx) in nodeList" :key="node.mac" class="node-table-row" :class="{ 'row-alt': idx % 2 === 1 }">
            <text class="td td-mac">{{ node.mac }}</text>
            <text class="td td-nid">{{ node.nid }}</text>
            <text class="td td-level">{{ node.level }}</text>
            <text class="td td-rssi">{{ node.rssi }}</text>
            <text class="td td-snr">{{ node.snr }}</text>
            <text class="td td-rate">{{ node.successRate }}%</text>
          </view>
          <view v-if="nodeList.length === 0" class="node-empty">暂无节点数据，请先启动侦听</view>
        </scroll-view>
      </view>

      <!-- ===== 区域三：通信质量分析（按网络ID分组，常显） ===== -->
      <view class="card">
        <view class="card-title">
          <text class="card-title-text">通信质量分析</text>
        </view>
        <view class="quality-box">
          <text class="quality-line">多网络信息分析：共计 {{ networkStats.length }} 个网络</text>
          <text v-for="(s, i) in networkStats" :key="s.nid" class="quality-line">
            第{{ i + 1 }}个网络：网络ID:{{ s.nid }}，侦听到节点数量：{{ s.count }}，网络层差：{{ s.levelDiff }} 级
          </text>
        </view>
      </view>
      </view>
    </scroll-view>
  </view>
</template>

<script>
  import authCheck from '@/common/app-mixin.js';
  import { parseNodeInfo22, parseNodeInfo2A } from '@/common/parse-node-info.js';
  import { exportTextToFileSync } from '@/common/log-export.js';
  // SheetJS mini 版（CommonJS/UMD）：必须 default 导入 —— 具名导入会报 "read is not exported"
  import XLSX from '@/common/xlsx.mini.js';

  export default {
    mixins: [authCheck],
    data() {
      return {
        //  载波检测
        listening: false,
        nodeList: [],
        _timerInterval: null,
        sortColumn: '',
        sortAsc: true,
        // 场景标识：guowang(国网) / nanwang(南网)，由掌机入口 scene 参数透传
        scene: 'guowang',
        statusBarHeight: 0,
        _structureWarned: false,   // 结构异常（侦听到节点但无合法电表号）一次性提示标志
      };
    },
    onLoad(options) {
      this.scene = (options && options.scene === 'nanwang') ? 'nanwang' : 'guowang';
      try {
        this.statusBarHeight = uni.getSystemInfoSync().statusBarHeight || 20;
      } catch (e) {
        this.statusBarHeight = 20;
      }
      // 订阅全局广播：解析 0x22 回包 + 喂给 BM 实例使 packetLog 有 RECV 条目
      this._globalBleHandler = (res) => {
        console.log('【页面收到广播】carrier-detect.vue', res.hexString);
        const hexStr = res.hexString?.replace(/\s/g, '').toUpperCase() || '';
        if (!hexStr.startsWith('AA')) return;

        const bytes = [];
        for (let i = 0; i < hexStr.length; i += 2) bytes.push(parseInt(hexStr.substr(i, 2), 16));
        if (bytes.length < 5) return;

        const funcCode = bytes[2];
        const dataLen  = (bytes[3] << 8) | bytes[4];
        const data     = bytes.slice(5, 5 + dataLen);

        // 0x22 / 0x00 回包 → 解析节点列表（多节点）；0x2A 回包 → 侦听单节点（结构不同）
        if (funcCode === 0x00 || funcCode === 0x22) {
          this.handleCarrierNodeInfo(data, false);
        } else if (funcCode === 0x2A) {
          this.handleCarrierNodeInfo(data, true);
        }

        //  喂给 BM 实例，确保 packetLog 有 RECV 条目
        const bm2 = this.$bluetoothManager;
        if (bm2 && typeof bm2.processReceivedValue === 'function') {
          bm2.processReceivedValue(res.value, res.deviceId);
        }
      };
      uni.$on('GLOBAL_BLE_DATA_RECEIVED', this._globalBleHandler);
    },
    onUnload() {
      this.stopListening();
      if (this._globalBleHandler) {
        uni.$off('GLOBAL_BLE_DATA_RECEIVED', this._globalBleHandler);
      }
    },

    computed: {
      // 通信质量分析：按网络ID分组，统计节点数量 + 层差（层级最大-最小），按节点数降序
      networkStats() {
        const map = new Map();
        this.nodeList.forEach(n => {
          const nid = (n.nid !== undefined && n.nid !== null && n.nid !== '') ? String(n.nid) : '--';
          if (!map.has(nid)) map.set(nid, { nid, count: 0, min: Infinity, max: -Infinity });
          const s = map.get(nid);
          s.count++;
          const lv = Number(n.level) || 0;
          if (lv < s.min) s.min = lv;
          if (lv > s.max) s.max = lv;
        });
        const arr = [...map.values()].map(s => ({
          nid: s.nid,
          count: s.count,
          levelDiff: (isFinite(s.min) && isFinite(s.max)) ? (s.max - s.min) : 0
        }));
        arr.sort((a, b) => b.count - a.count);
        return arr;
      }
    },

    methods: {
      goBack() { uni.navigateBack(); },

      // ========== 载波检测：启动/停止侦听 ==========
      async startListening() {
        const bm = this.$bluetoothManager;
        if (!bm || !bm.getConnectionStatus().isConnected) {
          uni.showToast({ title: '请先连接蓝牙', icon: 'none' });
          return;
        }
        this.listening = true;
        this._structureWarned = false;   // 重新侦听，重置结构异常提示
        await this._sendCarrierDetect();
        this._timerInterval = setInterval(() => { this._sendCarrierDetect(); }, 2000);
      },

      stopListening() {
        this.listening = false;
        if (this._timerInterval) { clearInterval(this._timerInterval); this._timerInterval = null; }
        uni.showToast({ title: '侦听已停止', icon: 'none' });
      },

      async _sendCarrierDetect() {
        const bm = this.$bluetoothManager;
        if (!bm || !bm.getConnectionStatus().isConnected) {
          this.stopListening();
          uni.showToast({ title: '蓝牙断开，已自动停止侦听', icon: 'none' });
          return;
        }
        const did = bm.getConnectionStatus().connectedDevice;
        if (!did) { this.stopListening(); return; }

        const cmdBytes = [0x55, 0x00, 0x22, 0x00, 0x01, 0xFF];
        const cs = bm.calculateChecksum(cmdBytes);
        const fullCmd = [...cmdBytes, cs];
        const hexStr = fullCmd.map(b => b.toString(16).padStart(2, '0')).join(' ').toUpperCase();
        try { await bm.sendCommandToDevice(did, hexStr); } catch (e) {}
      },

      // ========== 导出 Excel（微信转发，与反窃电·抄表配置同方案） ==========
      exportNodeListXlsx() {
        if (this.nodeList.length === 0) { uni.showToast({ title: '无数据可导出', icon: 'none' }); return; }
        const buf = this._buildNodeListXlsx();
        if (!buf) { uni.showToast({ title: '导出失败', icon: 'none' }); return; }
        // 必须用同步版：shareFileMessage 要求紧随用户 tap 手势，异步写完再调会被手势校验拒绝
        exportTextToFileSync(buf, null, {
          baseName: '载波监控',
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

      _buildNodeListXlsx() {
        try {
          const header = ['序号', '通信地址', '网络ID', '层级', '信号强度', '信噪比', '成功率'];
          const aoa = [header].concat(this.nodeList.map((n, i) => [
            i + 1,
            String(n.mac || ''),
            String(n.nid || ''),
            String(n.level == null ? '' : n.level),
            String(n.rssi == null ? '' : n.rssi),
            String(n.snr == null ? '' : n.snr),
            String(n.successRate == null ? '' : n.successRate)
          ]));
          const wb = XLSX.utils.book_new();
          const ws = XLSX.utils.aoa_to_sheet(aoa);
          ws['!cols'] = [{ wch: 6 }, { wch: 16 }, { wch: 10 }, { wch: 8 }, { wch: 10 }, { wch: 8 }, { wch: 10 }];
          XLSX.utils.book_append_sheet(wb, ws, '载波监控');
          const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
          if (out instanceof ArrayBuffer) return out;
          if (out && out.buffer) return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength);
          return new Uint8Array(out).buffer;
        } catch (e) {
          const msg = (e && (e.message || e.errMsg)) || String(e);
          console.error('[carrier-detect] 生成 xlsx 失败:', msg);
          uni.showToast({ title: '生成失败:' + msg.slice(0, 30), icon: 'none' });
          return null;
        }
      },

      // ========== 0x22/0x2A 回包解析（国网/南网双分支，公共模块） ==========
      // is2A=true 表示 0x2A 侦听单节点回包（data[0]=查询状态），否则 0x22 搜表多节点
      handleCarrierNodeInfo(data, is2A) {
        if (!data || data.length < 1) return;

        const parsed = is2A ? parseNodeInfo2A(data, this.scene) : parseNodeInfo22(data, this.scene);
        const { nodes, meta } = parsed;
        if (is2A && meta.status !== 0x01) {
          uni.showToast({ title: '未侦听到数据', icon: 'none' });
          return;
        }
        if (meta.nodeCount === 0 || meta.nodeCount > 32) {
          uni.showToast({ title: meta.nodeCount === 0 ? '未发现节点' : '节点数异常', icon: 'none' });
          return;
        }
        // 侦听到原始节点但过滤后无合法 BCD 电表号 → 疑似国网/南网结构与设备不匹配，一次性提示
        if (nodes.length === 0) {
          if (!this._structureWarned) {
            this._structureWarned = true;
            uni.showToast({ title: '未识别到合法电表号，请确认国网/南网设置', icon: 'none', duration: 2800 });
          }
          return;
        }

        const macMap = new Map(this.nodeList.map(n => [n.mac, n]));
        nodes.forEach(n => {
          if (macMap.has(n.mac)) { Object.assign(macMap.get(n.mac), n); }
          else { macMap.set(n.mac, n); }
        });
        this.nodeList = [...macMap.values()].sort((a, b) => b.rssi - a.rssi);
        this.sortColumn = 'rssi';
        this.sortAsc = false;
      },

      // ========== 表格排序 ==========
      sortArrow(col) {
        if (this.sortColumn !== col) return '';
        return this.sortAsc ? '\u25B2' : '\u25BC';
      },
      sortBy(col) {
        if (this.sortColumn === col) {
          this.sortAsc = !this.sortAsc;
        } else {
          this.sortColumn = col;
          this.sortAsc = true;
        }
        const asc = this.sortAsc;
        this.nodeList = [...this.nodeList].sort((a, b) => {
          const va = a[col], vb = b[col];
          return asc ? va - vb : vb - va;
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

  /* ===== 卡片 ===== */
  .card { background: #fff; border-radius: 16rpx; padding: 20rpx; margin-bottom: 20rpx; }
  .card-title { font-size: 36rpx; font-weight: 600; margin-bottom: 24rpx; border-left: 10rpx solid #007aff; padding-left: 20rpx; display: flex; align-items: center; justify-content: space-between; }
  .card-title-text { color: #007aff; }

  /* ===== 检测按钮（三按钮一行等宽） ===== */
  .btn-detect {
    flex: 1;
    height: 88rpx;
    line-height: 88rpx;
    font-size: 30rpx;
    font-weight: 600;
    background: linear-gradient(135deg, #2563EB, #1D4ED8);
    color: #fff;
    border: none;
    border-radius: 12rpx;
  }
  .btn-searching { background: linear-gradient(135deg, #95a5a6, #7f8c8d); }
  .btn-row { display: flex; gap: 16rpx; }
  .btn-stop { background: linear-gradient(135deg, #e74c3c, #c0392b); }
  .btn-stop[disabled] { opacity: 0.5; }
  .btn-clear { background: linear-gradient(135deg, #95a5a6, #7f8c8d); }
  .btn-clear[disabled] { opacity: 0.5; }
  .btn-export { background: #27ae60; }
  .btn-export[disabled] { opacity: 0.5; }

  /* ===== 节点表格（固定方框，始终显示，内容超出滚动） ===== */
  .node-table-scroll { height: 600rpx; }
  .node-table-header { display: flex; padding: 12rpx 8rpx; background: #f0f2f5; border-radius: 8rpx 8rpx 0 0; font-size: 22rpx; font-weight: bold; color: #555; }
  .node-table-row { display: flex; padding: 12rpx 8rpx; border-bottom: 1rpx solid #f0f0f0; font-size: 22rpx; align-items: center; }
  .row-alt { background: #fafbfc; }
  .node-empty { text-align: center; color: #bdc3c7; font-size: 26rpx; padding: 80rpx 0; }
  .th, .td { white-space: nowrap; }

  .th-mac, .td-mac { flex: 0 0 27%; text-align: center; }
  .th-nid, .td-nid { flex: 0 0 15%; text-align: center; }
  .th-level, .td-level { flex: 0 0 11%; text-align: center; }
  .th-rssi, .td-rssi { flex: 0 0 18%; text-align: center; }
  .th-snr, .td-snr { flex: 0 0 13%; text-align: center; }
  .th-rate, .td-rate { flex: 0 0 16%; text-align: center; }

  .td-mac { font-family: monospace; color: #2563EB; }
  .td-nid { font-family: monospace; color: #555; }
  .td-rssi { font-weight: bold; color: #2ecc71; }
  .td-snr { font-weight: bold; color: #e67e22; }

  /* 可排序列手型 */
  .th-nid, .th-level, .th-rssi, .th-snr, .th-rate { cursor: pointer; }
  .sort-arrow { font-size: 16rpx; margin-left: 2rpx; color: #999; display: inline-block; }

  /* ===== 通信质量分析 ===== */
  .quality-box { background: #f7f8fa; border-radius: 12rpx; padding: 20rpx 24rpx; }
  .quality-line { display: block; font-size: 26rpx; color: #333; line-height: 2; }
</style>
