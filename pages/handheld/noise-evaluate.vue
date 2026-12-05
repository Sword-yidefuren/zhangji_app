<template>
  <view class="container">
    <!-- 状态栏占位（对齐调试宝原生导航栏高度） -->
    <view class="status-bar" :style="{height: (statusBarHeight + 44) + 'px'}"></view>
    <!-- 顶部导航栏 -->
    <view class="top-bar">
      <view class="back-btn"><nav-back /></view>
      <text class="title">噪声评估</text>
    </view>

    <!-- ===== 固定区：仪表盘 + 操作按钮（不可滑动） ===== -->
    <view class="fixed-panel">
      <view class="gauge-section">
        <view class="gauge-outer-box">
          <view class="gauge-container">
            <canvas canvas-id="gaugeCanvas" class="gauge-canvas"></canvas>
            <!-- 中间显示标签与大数字 -->
            <view class="gauge-center">
              <text class="gauge-label">整体噪声·去极值均值</text>
              <text class="gauge-value" :class="gradeClass">{{ noiseNorm }}</text>
            </view>
          </view>
          <!-- 小噪声等级徽章（位于圆环正下方） -->
          <text class="gauge-grade-bottom" :class="gradeClass">{{ gradeLabel }}</text>
          <!-- 聚合方式说明 -->
          <text class="agg-summary" v-if="aggSummary">{{ aggSummary }}</text>
        </view>
      </view>

      <!-- 操作按钮（跟随表盘固定） -->
      <view class="controls-bar">
        <button class="btn-pause" @click="toggleMonitor">
          {{ isMonitoring ? '暂停监测' : '开始监测' }}
        </button>
        <button class="btn-clear" @click="clearHistory">清空历史</button>
      </view>
    </view>

    <scroll-view class="main-content" scroll-y="true">
      <view class="page-content">
        <!-- ===== 节点噪声列表（0x22 侦听实时数据） ===== -->
        <view class="node-section">
          <view class="node-header">
            <text class="node-title">节点噪声评估 ({{ nodeList.length }}个)</text>
            <text class="node-hint" v-if="!isMonitoring">启动监测后自动侦听</text>
          </view>

          <view v-if="nodeList.length === 0" class="node-empty">
            <text class="node-empty-text">{{ isMonitoring ? '侦听中，等待节点数据...' : '暂无节点数据' }}</text>
          </view>

          <view v-else class="node-table">
            <view class="node-table-header">
              <text class="th th-mac">电表号</text>
              <text class="th th-rssi">RSSI</text>
              <text class="th th-snr">SNR</text>
              <text class="th th-noise">噪声值</text>
            </view>
            <view
              v-for="(node, idx) in nodeList"
              :key="node.mac"
              class="node-table-row"
              :class="{ 'row-alt': idx % 2 === 1 }"
            >
              <text class="td td-mac">{{ node.mac }}</text>
              <text class="td td-rssi">{{ node.rssi }}</text>
              <text class="td td-snr">{{ node.snr }}</text>
              <text class="td td-noise" :class="node.gradeClass">{{ fmtNoise(node.noiseNorm) }}</text>
            </view>
          </view>
        </view>

        <!-- ===== 抓包日志（复用公共组件，与载波监控一致） ===== -->
        <packet-log :manager="$bluetoothManager" />

        <view class="status-line">
          <text class="status-text">状态: {{ isMonitoring ? '监测中' : '已暂停' }} | 节点数: {{ nodeList.length }}</text>
        </view>

        <!-- ===== 底部模型信息 ===== -->
        <view class="footer" v-if="modelReady">
          <text>训练窗口: {{ modelSummary.totalWindows }} | 训练电表: {{ modelSummary.totalMeters }}台 | p10={{ modelSummary.p10 }} p90={{ modelSummary.p90 }}</text>
        </view>
      </view>
    </scroll-view>
  </view>
</template>

<script>
  import NoiseModel from '@/noise_common/noise_model.js';
  import modelJson from '@/noise_common/hplc_noise_model.json';
  import PacketLog from '@/components/packet-log.vue';
  import { parseNodeInfo22, parseNodeInfo2A } from '@/common/parse-node-info.js';

  const DETECT_INTERVAL = 2000;

  // 展示字段的初始/重置值（data 初始化与 clearHistory 复位共用，避免两处漂移）
  const INITIAL_DISPLAY = {
    noiseNorm: '--',
    gradeLabel: '未知',
    gradeClass: ''
  };

  export default {
    components: { PacketLog },
    data() {
      return {
        ...INITIAL_DISPLAY,

        isMonitoring: false,
        modelReady: false,
        modelSourceLabel: '本地模型',

        nodeList: [],
        // 整体噪声聚合说明（如「去极值后 26 个节点均值」）
        aggSummary: '',
        // 场景标识：guowang(国网) / nanwang(南网)，由掌机入口 scene 参数透传
        scene: 'guowang',

        modelSummary: {
          version: '--',
          totalFrames: 0,
          totalWindows: 0,
          totalMeters: 0,
          binCount: 0,
          p10: 0,
          p90: 0
        },
        statusBarHeight: 0
      };
    },

    // 实例内部变量
    _model: null,
    _timer: null,
    _gaugeCtx: null,
    _globalBleHandler: null,

    onLoad(options) {
      this.scene = (options && options.scene === 'nanwang') ? 'nanwang' : 'guowang';
      try {
        this.statusBarHeight = uni.getSystemInfoSync().statusBarHeight || 20;
      } catch (e) {
        this.statusBarHeight = 20;
      }
      this._loadModel();

      // 防重复绑定：先卸载再注册
      if (this._globalBleHandler) {
        uni.$off('GLOBAL_BLE_DATA_RECEIVED', this._globalBleHandler);
      }
      this._globalBleHandler = (res) => {
        this._handleBleFrame(res);

        // 喂给 BM 实例，确保抓包日志有 RECV 条目
        const bm2 = this.$bluetoothManager;
        if (bm2 && typeof bm2.processReceivedValue === 'function') {
          bm2.processReceivedValue(res.value, res.deviceId);
        }
      };
      uni.$on('GLOBAL_BLE_DATA_RECEIVED', this._globalBleHandler);
    },

    onReady() {
      // 使用 uni.createCanvasContext 确保跨端兼容
      this._gaugeCtx = uni.createCanvasContext('gaugeCanvas', this);

      // 延时100ms保证DOM渲染完毕后首帧绘制
      setTimeout(() => {
        this._drawGauge(0);
      }, 100);
    },

    onHide() {
      this.stopMonitor();
    },

    onUnload() {
      this.stopMonitor();
      if (this._globalBleHandler) {
        uni.$off('GLOBAL_BLE_DATA_RECEIVED', this._globalBleHandler);
      }
    },

    methods: {
      goBack() {
        uni.navigateBack();
      },

      _loadModel() {
        var cached = uni.getStorageSync('noise_model_json');
        if (cached) {
          this._model = NoiseModel.load(cached);
          this.modelSourceLabel = this._sourceLabel('cloud');
        } else {
          try {
            this._model = NoiseModel.load(modelJson);
            this.modelSourceLabel = this._sourceLabel('local');
          } catch (e) {
            this._model = NoiseModel.load({ bins: [], p10: 180, p90: 202 });
            this.modelSourceLabel = this._sourceLabel('default');
          }
        }

        if (this._model && this._model.isReady) {
          this.modelReady = true;
          this.modelSummary = this._model.getSummary();
        }
        this._checkCloudModel();
      },

      _checkCloudModel() {
        var that = this;
        var fileID = uni.getStorageSync('noise_model_file_id');
        if (!fileID) return;
        if (typeof wx === 'undefined' || !wx.cloud || !wx.cloud.downloadFile) return;

        wx.cloud.downloadFile({
          fileID: fileID,
          success: function(res) {
            try {
              var fs = wx.getFileSystemManager();
              var jsonStr = fs.readFileSync(res.tempFilePath, 'utf8');
              var jsonData = JSON.parse(jsonStr);
              var cloudV = jsonData.v || jsonData.version || '';
              var localV = (that._model && that._model.meta) ? that._model.meta.version : '';
              if (cloudV && cloudV === localV) return;

              that._model = NoiseModel.load(jsonData);
              uni.setStorageSync('noise_model_json', jsonData);
              that.modelReady = true;
              that.modelSummary = that._model.getSummary();
              that.modelSourceLabel = that._sourceLabel('cloud');
            } catch (e) {}
          }
        });
      },

      _sourceLabel(src) {
        if (src === 'cloud') return '云端模型';
        if (src === 'default') return '内置模型';
        return '本地模型';
      },

      toggleMonitor() {
        if (this.isMonitoring) {
          this.stopMonitor();
        } else {
          this.startMonitor();
        }
      },

      startMonitor() {
        if (!this._model) {
          uni.showToast({ title: '模型未加载', icon: 'none' });
          return;
        }
        const bm = this.$bluetoothManager;
        if (!bm || !bm.getConnectionStatus().isConnected) {
          uni.showToast({ title: '请先连接蓝牙', icon: 'none' });
          return;
        }
        this.isMonitoring = true;
        this._sendDetect();

        // 清除可能存在的旧定时器
        if (this._timer) clearInterval(this._timer);
        this._timer = setInterval(() => {
          this._sendDetect();
        }, DETECT_INTERVAL);

        uni.showToast({ title: '监测已启动', icon: 'none', duration: 1000 });
      },

      stopMonitor() {
        this.isMonitoring = false;
        if (this._timer) {
          clearInterval(this._timer);
          this._timer = null;
        }
      },

      _sendDetect() {
        const bm = this.$bluetoothManager;
        if (!bm || !bm.getConnectionStatus().isConnected) {
          this.stopMonitor();
          return;
        }
        const did = bm.getConnectionStatus().connectedDevice;
        if (!did) {
          this.stopMonitor();
          return;
        }

        const cmdBytes = [0x55, 0x00, 0x22, 0x00, 0x01, 0xFF];
        const cs = bm.calculateChecksum(cmdBytes);
        const hexStr = [...cmdBytes, cs].map(b => b.toString(16).padStart(2, '0')).join(' ').toUpperCase();
        bm.sendCommandToDevice(did, hexStr).catch(() => {});
      },

      _handleBleFrame(res) {
        const hexStr = (res.hexString || '').replace(/\s/g, '').toUpperCase();
        if (!hexStr.startsWith('AA')) return;

        const bytes = [];
        for (let i = 0; i < hexStr.length; i += 2) bytes.push(parseInt(hexStr.substr(i, 2), 16));
        if (bytes.length < 5) return;

        const funcCode = bytes[2];
        const dataLen = (bytes[3] << 8) | bytes[4];
        const data = bytes.slice(5, 5 + dataLen);

        // 0x22/0x00 → 搜表多节点；0x2A → 侦听单节点（结构不同）
        if (funcCode === 0x00 || funcCode === 0x22) {
          this._handleNodeData(data, false);
        } else if (funcCode === 0x2A) {
          this._handleNodeData(data, true);
        }
      },

      _handleNodeData(data, is2A) {
        if (!data || data.length < 1) return;

        const parsed = is2A ? parseNodeInfo2A(data, this.scene) : parseNodeInfo22(data, this.scene);
        const { nodes: parsedNodes, meta } = parsed;
        // 0x2A 未侦听到数据：保留历史列表（增量合并策略），仅忽略本包
        if (is2A && meta.status !== 0x01) return;
        // 增量合并策略：空包不清空列表，保留历史节点
        if (meta.nodeCount === 0) return;
        if (meta.nodeCount > 32) return;

        // 噪声模型增强（国网/南网字段已统一，仅依赖 rssi/snr）
        // rssi 为原始无符号字节(0~255)，与模型 0~253 训练值域一致，直接查询
        const nodes = parsedNodes.map(n => {
          const r = this._model ? this._model.query(n.rssi, n.snr) : null;
          return {
            ...n,
            noiseNorm: r ? r.noiseNorm : null,
            grade: r ? r.grade : '--',
            gradeClass: r ? this._gradeClass(r.grade) : ''
          };
        });

        // 按 MAC 增量合并：已有节点覆盖最新数据，新节点追加，未出现节点保留（只增不减）
        const macMap = new Map(this.nodeList.map(n => [n.mac, n]));
        nodes.forEach(n => {
          if (macMap.has(n.mac)) Object.assign(macMap.get(n.mac), n);
          else macMap.set(n.mac, n);
        });
        this.nodeList = [...macMap.values()].sort((a, b) => b.rssi - a.rssi);

        // 整体噪声：对所有节点量化噪声去极值求平均，刷新仪表盘
        this._applyAggregate();
      },

      // 列表噪声值格式化：有效数值保留 1 位小数，无效显示 --
      fmtNoise(v) {
        return (typeof v === 'number' && !isNaN(v)) ? v.toFixed(1) : '--';
      },

      // 由归一化噪声值直接判级（阈值与 noise_model.js 一致：≥-30 大 / ≥-60 中 / 其余 小）
      _gradeFromNorm(noiseNorm) {
        if (noiseNorm >= -30) return { grade: '大', gradeLabel: '大噪声', gradeClass: 'grade-large' };
        if (noiseNorm >= -60) return { grade: '中', gradeLabel: '中噪声', gradeClass: 'grade-medium' };
        return { grade: '小', gradeLabel: '小噪声', gradeClass: 'grade-small' };
      },

      // 聚合所有节点的量化噪声：>2 个时去一个最大+一个最小再平均；≤2 个直接平均
      _computeAggregateNoise() {
        const values = this.nodeList
          .map(n => n.noiseNorm)
          .filter(v => typeof v === 'number' && !isNaN(v));
        if (values.length === 0) return null;

        let kept;
        let trimmed = false;
        if (values.length > 2) {
          const sorted = values.slice().sort((a, b) => a - b);
          kept = sorted.slice(1, sorted.length - 1); // 去最小、去最大各一个
          trimmed = true;
        } else {
          kept = values; // ≤2 不去极值，直接平均
        }

        const avg = kept.reduce((s, v) => s + v, 0) / kept.length;
        const noiseNorm = Math.round(avg * 10) / 10;
        const g = this._gradeFromNorm(noiseNorm);

        return {
          noiseNorm,
          grade: g.grade,
          gradeLabel: g.gradeLabel,
          gradeClass: g.gradeClass,
          nodeCount: values.length,
          keptCount: kept.length,
          trimmed
        };
      },

      // 用聚合结果刷新仪表盘
      _applyAggregate() {
        const agg = this._computeAggregateNoise();
        if (!agg) return;

        this.noiseNorm = agg.noiseNorm;
        this.gradeLabel = agg.gradeLabel;
        this.gradeClass = agg.gradeClass;
        this.aggSummary = agg.trimmed
          ? `整体估算 · 去极值后 ${agg.keptCount} 个节点均值`
          : `整体估算 · ${agg.nodeCount} 个节点直接平均`;

        this._drawGauge(agg.noiseNorm);
      },

      clearHistory() {
        Object.assign(this, INITIAL_DISPLAY);
        this.nodeList = [];
        this.aggSummary = '';

        // 重绘，使仪表盘指针归零
        this._drawGauge(0);

        uni.showToast({
          title: '已重置为初始状态',
          icon: 'success',
          duration: 1000
        });
      },

      _gradeClass(grade) {
        if (grade === '大') return 'grade-large';
        if (grade === '中') return 'grade-medium';
        return 'grade-small';
      },

      _drawGauge(noiseNorm) {
        const ctx = this._gaugeCtx;
        if (!ctx) return;

        const query = uni.createSelectorQuery().in(this);
        query.select('.gauge-canvas').boundingClientRect(rect => {
          if (!rect || rect.width === 0) return;

          const w = rect.width;
          const h = rect.height;
          const cx = w / 2;
          const cy = h / 2;
          const r = Math.min(w, h) / 2 - 16;

          ctx.clearRect(0, 0, w, h);

          const startAngle = Math.PI * 0.75;
          const endAngle = Math.PI * 2.25;
          const totalAngle = endAngle - startAngle;
          const smallEnd = startAngle + totalAngle * 0.5;
          const mediumEnd = startAngle + totalAngle * 0.67;

          // 绘制仪表盘背景弧线（小/中/大三段）
          ctx.setLineWidth(12);
          ctx.setLineCap('round');
          const segments = [
            [startAngle, smallEnd, 'rgba(46, 204, 113, 0.35)'],
            [smallEnd, mediumEnd, 'rgba(230, 126, 34, 0.35)'],
            [mediumEnd, endAngle, 'rgba(231, 76, 60, 0.35)']
          ];
          segments.forEach(([a0, a1, color]) => {
            ctx.beginPath();
            ctx.arc(cx, cy, r, a0, a1);
            ctx.setStrokeStyle(color);
            ctx.stroke();
          });

          // 指针
          let ratio = (noiseNorm - (-90)) / 90;
          ratio = Math.max(0, Math.min(1, ratio));
          const pointerAngle = startAngle + totalAngle * ratio;
          const pointerLen = r - 20;
          const px = cx + Math.cos(pointerAngle) * pointerLen;
          const py = cy + Math.sin(pointerAngle) * pointerLen;

          ctx.beginPath();
          ctx.moveTo(cx, cy);
          ctx.lineTo(px, py);
          ctx.setStrokeStyle('#475569');
          ctx.setLineWidth(3);
          ctx.setLineCap('round');
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(cx, cy, 8, 0, Math.PI * 2);
          ctx.setFillStyle('#475569');
          ctx.fill();

          // 计算 -90 与 0 标签在弧线两端的坐标
          const labelDist = r + 12;

          const startX = cx + Math.cos(startAngle) * labelDist;
          const startY = cy + Math.sin(startAngle) * labelDist + 4;

          const endX = cx + Math.cos(endAngle) * labelDist;
          const endY = cy + Math.sin(endAngle) * labelDist + 4;

          ctx.setFillStyle('#64748b');
          ctx.setFontSize(11);

          ctx.setTextAlign('right');
          ctx.fillText('-90', startX, startY);

          ctx.setTextAlign('left');
          ctx.fillText('0', endX, endY);

          ctx.draw();
        }).exec();
      }
    }
  };
</script>

<style scoped>
.container {
  display: flex;
  flex-direction: column;
  height: 100vh;
  background-color: #f5f7fa;
  overflow: hidden;
}
.status-bar {
  width: 100%;
  background: #ffffff;
  flex-shrink: 0;
}
.top-bar {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20rpx;
  background: linear-gradient(135deg, #2563EB 0%, #1D4ED8 100%);
  color: #fff;
  height: 88rpx;
  box-sizing: border-box;
  position: relative;
  flex-shrink: 0;
}
.back-btn {
  position: absolute;
  left: 30rpx;
  font-size: 40rpx;
  color: #fff;
}
.title {
  font-size: 36rpx;
  font-weight: bold;
  color: #fff;
}
.main-content {
  flex: 1;
  overflow: hidden;
}
.page-content {
  padding: 20rpx;
  padding-bottom: 30rpx;
}

/* ===== 固定面板（仪表盘 + 操作按钮，不随下方滚动） ===== */
.fixed-panel {
  flex-shrink: 0;
  background: #f5f7fa;
  padding: 10rpx 20rpx 0;
  border-bottom: 1rpx solid #e8e8e8;
}

/* ===== 仪表盘样式 ===== */
.gauge-section {
  display: flex;
  justify-content: center;
  padding: 10rpx 0 0;
}

.gauge-outer-box {
  display: flex;
  flex-direction: column;
  align-items: center;
  position: relative;
}

.gauge-container {
  position: relative;
  width: 360rpx;
  height: 360rpx;
  margin: 0 auto;
  background: #ffffff;
  border-radius: 50%;
  box-shadow: 0 4rpx 16rpx rgba(0, 0, 0, 0.04);
}

.gauge-canvas {
  width: 360rpx;
  height: 360rpx;
  position: absolute;
  top: 0;
  left: 0;
  z-index: 1; /* 画布在底层 */
}

/* 大数字与标题：位于上半区，避免与指针重叠 */
.gauge-center {
  position: absolute;
  top: 28%;
  left: 50%;
  transform: translate(-50%, -50%);
  text-align: center;
  width: 75%;
  z-index: 10; /* 文字置于指针之上 */
  background: rgba(255, 255, 255, 0.9); /* 半透明白底，遮挡指针线条 */
  padding: 4rpx 0;
  border-radius: 10rpx;
}

.gauge-value {
  font-size: 46rpx;
  font-weight: bold;
  color: #1e293b;
  display: block;
  line-height: 1.1;
}

.gauge-label {
  font-size: 18rpx;
  color: #64748b;
  display: block;
  margin-bottom: 2rpx;
}

/* 小噪声等级标签（位于圆环正下方） */
.gauge-grade-bottom {
  font-size: 28rpx;
  font-weight: bold;
  margin-top: 16rpx;
  padding: 6rpx 32rpx;
  border-radius: 20rpx;
  text-align: center;
}

.gauge-grade-bottom.grade-small {
  color: #4ade80;
  background: rgba(74, 222, 128, 0.15);
}
.gauge-grade-bottom.grade-medium {
  color: #facc15;
  background: rgba(250, 204, 21, 0.15);
}
.gauge-grade-bottom.grade-large {
  color: #f87171;
  background: rgba(248, 113, 113, 0.15);
}

.agg-summary {
  font-size: 20rpx;
  color: #94a3b8;
  margin-top: 8rpx;
  text-align: center;
}

/* 等级文字颜色（供 gauge-value 复用） */
.grade-small {
  color: #4ade80;
}
.grade-medium {
  color: #facc15;
}
.grade-large {
  color: #f87171;
}

/* ===== 节点噪声列表 ===== */
.node-section {
  background: #fff;
  border-radius: 16rpx;
  padding: 24rpx;
  margin-bottom: 16rpx;
  box-shadow: 0 2rpx 8rpx rgba(0, 0, 0, 0.04);
}
.node-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 16rpx;
  border-left: 10rpx solid #007aff;
  padding-left: 20rpx;
}
.node-title {
  font-size: 28rpx;
  font-weight: bold;
  color: #007aff;
}
.node-hint {
  font-size: 20rpx;
  color: #999;
}
.node-empty {
  display: flex;
  justify-content: center;
  align-items: center;
  height: 120rpx;
}
.node-empty-text {
  font-size: 24rpx;
  color: #999;
}
.node-table {
  /* 列表随外层页面一起滚动，不再单独限高，避免与外层滚动冲突 */
  overflow: hidden;
  border-radius: 0 0 8rpx 8rpx;
}
.node-table-header {
  display: flex;
  padding: 12rpx 8rpx;
  background: #f0f2f5;
  border-radius: 8rpx 8rpx 0 0;
  font-size: 22rpx;
  font-weight: bold;
  color: #555;
}
.node-table-row {
  display: flex;
  padding: 12rpx 8rpx;
  border-bottom: 1rpx solid #f0f0f0;
  font-size: 22rpx;
  align-items: center;
}
.row-alt {
  background: #fafbfc;
}
.th-mac, .td-mac {
  flex: 1.4;
  text-align: left;
}
.th-rssi, .td-rssi {
  flex: 0.7;
  text-align: center;
}
.th-snr, .td-snr {
  flex: 0.7;
  text-align: center;
}
.th-noise, .td-noise {
  flex: 1;
  text-align: center;
}
.td-mac {
  font-family: monospace;
  color: #2563EB;
}
.td-rssi, .td-snr {
  color: #333;
}
/* 噪声值：按等级上色（小绿 / 中橙 / 大红），保留等级信息但不占额外空间 */
.td-noise {
  font-size: 24rpx;
  font-weight: bold;
  font-variant-numeric: tabular-nums;
}
.td-noise.grade-small {
  color: #27ae60;
}
.td-noise.grade-medium {
  color: #e67e22;
}
.td-noise.grade-large {
  color: #e74c3c;
}

/* ===== 状态行 ===== */
.status-line {
  display: flex;
  justify-content: center;
  padding: 8rpx 0 16rpx;
}
.status-text {
  font-size: 22rpx;
  color: #999;
  text-align: center;
}

/* ===== 底部模型信息 ===== */
.footer {
  text-align: center;
  padding: 16rpx 0 10rpx;
  font-size: 20rpx;
  color: #999;
}

/* ===== 操作按钮栏（位于表盘与节点列表之间，固定） ===== */
.controls-bar {
  display: flex;
  padding: 12rpx 0 20rpx;
  gap: 20rpx;
}
.btn-pause {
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
.btn-clear {
  flex: 1;
  height: 88rpx;
  line-height: 88rpx;
  font-size: 28rpx;
  font-weight: 500;
  background: #fff;
  color: #666;
  border: 2rpx solid #d0d0d0;
  border-radius: 12rpx;
}
</style>
