<template>
  <view class="container">
    <!-- 状态栏占位（对齐调试宝原生导航栏高度） -->
    <view class="status-bar" :style="{height: (statusBarHeight + 44) + 'px'}"></view>
    <view class="top-bar">
      <view class="back-btn"><nav-back /></view>
      <text class="title">路由分析</text>
    </view>

    <scroll-view class="main-content" scroll-y="true">
      <view class="page-content">

        <!-- ===== 区域一：数据读取 + 通信分析（按钮顶端 / 表格中 / 条数底端） ===== -->
        <view class="card">
          <!-- 顶端：4 按钮 -->
          <view class="btn-row">
            <button class="btn btn-start" :disabled="reading || opBusy" @click="readAll">
              {{ reading ? '读取中...' : '全部读取' }}
            </button>
            <button class="btn btn-upload" :disabled="entries.length === 0 || uploading" @click="uploadToCloud">
              {{ uploading ? '上传中...' : '上传云端' }}
            </button>
            <button class="btn btn-clear-stats" :disabled="entries.length === 0 || reading" @click="clearLocalStats">清空</button>
            <button class="btn btn-export" :disabled="entries.length === 0" @click="exportEntries">导出</button>
          </view>
          <!-- 读取进度 -->
          <view v-if="reading" class="progress-box">
            <view class="progress-track">
              <view class="progress-fill" :style="{width: readPercent + '%'}"></view>
            </view>
            <text class="progress-text">{{ readProgress.msg }}</text>
          </view>
          <text v-if="periodHint && meterStats.length" class="op-hint">{{ periodHint }}</text>

          <!-- 中间：通信分析表格（滚动窗口） -->
          <scroll-view class="stat-window" scroll-y="true" :scroll-into-view="statJumpId" scroll-with-animation="true">
            <view v-if="meterStats.length === 0" class="stat-empty">
              <text>暂无统计数据，请先「全部读取」</text>
            </view>
            <scroll-view v-else class="stat-scroll" scroll-x="true">
              <view class="stat-table">
                <view class="stat-header">
                  <text class="c-mac">表号</text>
                  <text class="c-tei">节点TEI</text>
                  <text class="c-path" :class="{ 'sort-on': statSort.key === 'pathAvg' }" @click="sortStat('pathAvg')">成功率{{ sortMark('pathAvg') }}</text>
                  <text class="c-offline" :class="{ 'sort-on': statSort.key === 'offline' }" @click="sortStat('offline')">离线次数{{ sortMark('offline') }}</text>
                  <text class="c-offmin" :class="{ 'sort-on': statSort.key === 'offlineMin' }" @click="sortStat('offlineMin')">离线时长(分){{ sortMark('offlineMin') }}</text>
                  <text class="c-change" :class="{ 'sort-on': statSort.key === 'changeSum' }" @click="sortStat('changeSum')">变更总和{{ sortMark('changeSum') }}</text>
                  <text class="c-count" :class="{ 'sort-on': statSort.key === 'count' }" @click="sortStat('count')">点数{{ sortMark('count') }}</text>
                </view>
                <view v-for="s in meterStats" :key="s.mac" class="stat-row" :id="'statrow-' + s.mac" :class="{ 'stat-row-hit': statHitMac === s.mac }">
                  <text class="c-mac c-mac-link" @click.stop="openMeterCurve(s.mac)">{{ s.mac }}</text>
                  <text class="c-tei">{{ s.nodeTei == null ? '--' : s.nodeTei }}</text>
                  <text class="c-path">{{ s.pathAvg == null ? '--' : s.pathAvg }}</text>
                  <text class="c-offline">{{ s.offline }}</text>
                  <text class="c-offmin">{{ s.offlineMin == null ? '--' : s.offlineMin }}</text>
                  <text class="c-change">{{ s.changeSum }}</text>
                  <text class="c-count">{{ s.count }}</text>
                </view>
              </view>
            </scroll-view>
          </scroll-view>

          <!-- 底端：表号检索 + 条数 + 导出统计 -->
          <view class="stat-footer">
            <input
              class="stat-search"
              :value="statSearch"
              @input="onStatSearch"
              type="number"
              confirm-type="search"
              :cursor-spacing="20"
              placeholder="输表号几位，定位电表"
              placeholder-class="stat-search-ph"
            />
            <text class="card-count" v-if="entries.length">共 {{ entries.length }} 条 · {{ meterStats.length }} 表</text>
            <text class="mini-btn" v-if="meterStats.length" @click="exportStats">导出统计</text>
          </view>
        </view>

        <!-- ===== 区域三：配置与控制（折叠，默认收起） ===== -->
        <view class="card">
          <view class="cfg-toggle" @click="cfgOpen = !cfgOpen">
            <text class="cfg-title-text">配置与控制</text>
            <text class="cfg-arrow">{{ cfgOpen ? '▾ 收起' : '▸ 展开' }}</text>
          </view>
          <view v-show="cfgOpen">
            <!-- 任务控制 -->
            <view class="cfg-section">
              <text class="cfg-section-title">任务控制</text>
              <view class="btn-row">
                <button class="btn btn-stop" :disabled="opBusy" @click="stopTask">停止任务</button>
                <button class="btn btn-start" :disabled="opBusy" @click="startTask">启动任务</button>
                <button class="btn btn-resume" :disabled="opBusy" @click="resumeTask">恢复任务</button>
                <button class="btn btn-danger" :disabled="opBusy" @click="deleteData">删除数据</button>
              </view>
              <text class="op-hint">任务停止/启动均通过按钮手动操作，小程序不会自动干预</text>
            </view>
            <!-- 参数配置 -->
            <view class="cfg-section">
              <text class="cfg-section-title">参数配置</text>
              <view class="form-row">
                <text class="form-label">网络ID(NID)</text>
                <input class="form-input" v-model="cfgNid" placeholder="如 43EA5C" maxlength="6" />
                <button class="btn-nid-query" :disabled="nidQuerying" @click="queryNid">{{ nidQuerying ? '查询中...' : '查询' }}</button>
              </view>
              <view v-if="nidNetworks.length >= 2" class="net-list">
                <text class="net-list-title">搜索到多个网络，点选填入 NID：</text>
                <view v-for="(n, i) in nidNetworks" :key="(n.ccoMac || '') + '_' + i" class="net-item" @click="pickNidNetwork(n)">
                  <text class="net-nid">{{ n.nid }}</text>
                  <text class="net-info">MAC:{{ n.ccoMacFormatted || n.ccoMac }} 信号:{{ n.rssiRaw }} 频段:{{ n.freqBand }}</text>
                </view>
              </view>
              <view class="form-row">
                <text class="form-label">冻结周期(分)</text>
                <input class="form-input" type="number" v-model="cfgPeriod" placeholder="如 2" />
              </view>
              <view class="form-row">
                <text class="form-label">冻结时长(时)</text>
                <input class="form-input" type="number" v-model="cfgHours" placeholder="如 5" />
              </view>
              <view class="form-row">
                <text class="form-label">启动方式</text>
                <view class="mode-group">
                  <text class="mode-pill" :class="{ 'mode-on': startMode === 'new' }" @click="startMode = 'new'">新任务(清旧数据)</text>
                  <text class="mode-pill" :class="{ 'mode-on': startMode === 'append' }" @click="startMode = 'append'">追加(保留旧数据)</text>
                </view>
              </view>
            </view>
            <!-- 参数查询 -->
            <view class="cfg-section">
              <text class="cfg-section-title">参数查询</text>
              <view class="btn-row">
                <button class="btn btn-start" :disabled="opBusy" @click="queryRunning">查询运行数据</button>
                <button class="btn btn-resume" :disabled="opBusy" @click="queryStorage">查询存储信息</button>
              </view>
              <!-- 运行数据 -->
              <view v-if="runningInfo" class="info-box">
                <text class="info-title">运行数据</text>
                <text class="info-line">任务状态：{{ runningInfo.status === 0x01 ? '正在运行' : '未运行' }}</text>
                <text class="info-line" v-if="runningInfo.status === 0x01">距下次冻结：{{ nextFreezeText }}</text>
                <text class="info-line">NID：{{ runningInfo.nid }}</text>
                <text class="info-line">冻结周期：{{ runningInfo.periodMin }} 分钟</text>
                <text class="info-line">冻结时长：{{ runningInfo.totalHours }} 小时</text>
                <text class="info-line">总段数：{{ runningInfo.totalSegments }}</text>
                <text class="info-line">当前段：{{ runningInfo.currentSegment }}</text>
                <text class="info-line">最大条目：{{ runningInfo.maxEntries }}</text>
                <text class="info-line">活跃条目：{{ runningInfo.activeEntries }}</text>
              </view>
              <!-- 存储信息 -->
              <view v-if="storageInfo" class="info-box">
                <text class="info-title">存储信息</text>
                <text class="info-line">总段数：{{ storageInfo.totalSegments }}</text>
                <text class="info-line">活跃段数：{{ storageInfo.activeSegments }}</text>
                <text class="info-line">非空段数：{{ storageNonEmpty }} 段</text>
                <text class="info-line">总条目：{{ storageTotalEntries }} 条</text>
              </view>
            </view>
          </view>
        </view>

        <!-- ===== 区域五：抓包日志 ===== -->
        <view class="card">
          <view class="card-title">
            <text class="card-title-text">抓包日志 ({{ packetLogs.length }}条)</text>
          </view>
          <view class="btn-row">
            <button class="btn btn-clear" @click="clearPackets">清空</button>
            <button class="btn btn-export" :disabled="packetLogs.length === 0" @click="exportPackets">导出日志</button>
          </view>
          <scroll-view class="packet-list-scroll" scroll-y="true" :scroll-into-view="scrollToPacketId">
            <view v-if="packetLogs.length === 0" class="packet-empty">
              <text>暂无抓包数据，操作后收发帧将实时显示</text>
            </view>
            <view v-for="(p, idx) in packetLogs" :key="p.id" :id="'pkt-' + p.id" class="packet-item" :class="{ 'row-alt': idx % 2 === 1 }">
              <view class="packet-header">
                <text class="p-seq">[{{ p.id }}]</text>
                <text class="p-dir" :class="p.dir === 'TX' ? 'dir-tx' : 'dir-rx'">{{ p.dir === 'TX' ? '发送' : '接收' }}</text>
                <text class="p-fc" v-if="p.fc">{{ p.fc }}</text>
                <text class="p-time">{{ p.time }}</text>
              </view>
              <text class="p-hex" selectable="true">{{ p.hex }}</text>
            </view>
            <view id="packet-bottom"></view>
          </scroll-view>
        </view>

      </view>
    </scroll-view>

    <!-- 单表路径成功率曲线弹窗（横屏查看，内容旋转 90°；尺寸 JS 实测，避开顶部胶囊） -->
    <view v-if="curvePopup" class="curve-pop-mask" @click="closeCurvePopup">
      <view class="curve-rot-wrap" :style="popWrapStyle" @click.stop @touchstart="onCurveTap">
        <view class="curve-pop-panel" :style="popPanelStyle">
          <view class="curve-pop-head">
            <text class="curve-pop-title">表号 {{ curvePopup.mac }}</text>
            <view class="cl-legend">
              <text class="cl-dot"></text>
              <text class="cl-text">路径成功率(%)</text>
            </view>
            <text class="curve-pop-close" @click="closeCurvePopup">关闭 ✕</text>
          </view>
          <view v-if="curveLoading" class="curve-pop-loading">正在查询曲线数据…</view>
          <view v-else-if="meterCurve.length > 0" class="curve-pop-body">
            <canvas type="2d" id="curvePopCanvas" class="curve-pop-canvas" :style="popCanvasStyle"></canvas>
          </view>
          <view v-else class="curve-pop-loading">{{ curvePopup.hint || '该表暂无冻结数据' }}</view>
          <view v-if="!curveLoading && meterCurve.length > 0" class="curve-pop-foot">
            <text class="foot-line">数据点 {{ meterCurve.length }} 个 · {{ curveTimeRange }}</text>
            <text class="foot-tip">点击曲线上的点可查看该时刻冻结参数</text>
          </view>
        </view>
      </view>
    </view>

    <!-- 单表单线路由拓扑图弹窗（横屏查看，内容旋转 90°） -->
    <view v-if="curveDetail" class="detail-mask" @click="closeCurveDetail">
      <view class="detail-rot-wrap" :style="popWrapStyle" @click.stop>
        <view class="detail-panel" :style="popPanelStyle">
          <view class="detail-head">
            <view class="detail-head-left">
              <text class="detail-title">表号 {{ curveDetail.mac }} · 最低路径成功率 {{ pathRateText }}</text>
              <text class="detail-time">冻结时刻：{{ freezeTimeText }}</text>
            </view>
            <text class="detail-close" @click="closeCurveDetail">关闭 ✕</text>
          </view>
          <view class="topo-body">
            <scroll-view class="topo-scroll" scroll-x="true" :class="{ 'topo-dense': topoDense }">
              <view class="topo-chain" :class="{ 'topo-dense': topoDense }">
                <view v-for="(n, i) in topoNodes" :key="i" class="topo-node">
                  <view class="topo-label">{{ n.isCco ? '' : (n.mac || n.tei) }}</view>
                  <view class="topo-mid">
                    <view class="topo-line" :class="{ 'topo-line-hide': i === 0 }"></view>
                    <view v-if="n.isCco" class="topo-circle topo-cco-box">CCO</view>
                    <view v-else class="topo-circle" :class="{ 'topo-current': n.isLast }">{{ n.levelLabel }}</view>
                    <view class="topo-line" :class="{ 'topo-line-hide': i === topoNodes.length - 1 }"></view>
                  </view>
                  <view class="topo-rates">
                    <text v-if="!n.isCco" class="tr-line">上行 {{ rateText(n.uplinkRate) }}</text>
                    <text v-if="!n.isCco" class="tr-line">下行 {{ rateText(n.downlinkRate) }}</text>
                  </view>
                </view>
              </view>
            </scroll-view>
            <view class="topo-foot">
              <text v-if="weakNode" class="weak-line">链路最弱点：{{ weakNode.name }} · {{ weakNode.dir }} {{ weakNode.rate }}%</text>
              <text v-else class="weak-line weak-none">链路数据不全</text>
            </view>
          </view>
        </view>
      </view>
    </view>
  </view>
</template>

<script>
  import authCheck from '@/common/app-mixin.js';
  import {
    buildFreezeStop, buildFreezeStartNew, buildFreezeResume, buildFreezeStartAppend,
    buildFreezeQueryRunning, buildFreezeQueryStorage, buildFreezeDelete, buildFreezeRead,
    parse5dRunning, parse5dStorage, parse5cResponse, parse5fResponse, parse5eResponse,
    freezeHexToBytes, freezeBytesToHexStr, freezeSliceData,
  } from '@/common/freeze-protocol.js';
  import { exportTextToFileSync } from '@/common/log-export.js';
  import { buildNetQueryCmdBytes } from '@/common/net-band-scan.js';
  import { parseNetworkInfo31 } from '@/common/parse-node-info.js';

  // 单批读取条目数上限：实测掌机固件 0x5C 一次回 24 条(868B)。联调可试探更大值（如 40）进一步提速
  const READ_BATCH = 24;

  export default {
    mixins: [authCheck],
    data() {
      return {
        statusBarHeight: 0,
        scene: 'guowang',
        opBusy: false,

        // 参数配置
        cfgNid: '',
        cfgPeriod: '2',
        cfgHours: '5',
        startMode: 'new',   // new=新任务(清旧) / append=追加(保留)

        // NID 网络查询 (0x31)
        nidQuerying: false,
        nidNetworks: [],
        nidQueryRound: 0,
        nidQueryTimer: null,

        // 参数查询结果
        runningInfo: null,
        storageInfo: null,

        // 数据读取
        reading: false,
        entries: [],
        readProgress: { seg: 0, totalSegs: 0, entries: 0, msg: '' },
        savedAt: '',

        // 云端
        uploading: false,

        // 单表曲线（点表号弹窗）
        curvePopup: null,     // { mac, hint } 曲线弹窗
        curveLoading: false,
        meterCurve: [],
        curveDetail: null,   // 点选弹窗数据（该时刻冻结条目）
        popRect: null,       // 横屏弹窗实测尺寸 { top, left, wrapW, wrapH, cw, ch, dpr }

        // 抓包日志
        packetLogs: [],
        packetIdSeq: 0,
        scrollToPacketId: '',

        // 配置与控制折叠（默认收起）
        cfgOpen: false,

        // 通信分析表头排序：key=排序字段, dir=desc降序/asc升序（默认离线时长降序）
        statSort: { key: 'offlineMin', dir: 'desc' },
        statSearch: '',      // 表号检索输入（纯数字）
        statJumpId: '',      // scroll-into-view 目标行 id
        statHitMac: '',      // 命中高亮的表号
      };
    },

    onLoad(options) {
      this.scene = (options && options.scene === 'nanwang') ? 'nanwang' : 'guowang';
      try {
        this.statusBarHeight = uni.getSystemInfoSync().statusBarHeight || 20;
      } catch (e) {
        this.statusBarHeight = 20;
      }
      // 抓包日志：持久监听所有接收帧（与一问一答的临时监听互不干扰）
      this._capturePacketHandler = (res) => {
        const hexStr = (res && res.hexString ? res.hexString : '').replace(/\s/g, '').toUpperCase();
        if (!hexStr.startsWith('AA00')) return;
        const bytes = freezeHexToBytes(hexStr);
        if (!bytes || bytes.length < 3) return;
        this._logPacket('RX', bytes);
      };
      uni.$on('GLOBAL_BLE_DATA_RECEIVED', this._capturePacketHandler);

      // 恢复本地缓存的读取数据
      this._restoreLocalCache();
    },

    onUnload() {
      this._stopNidQuery();
      if (this._capturePacketHandler) {
        uni.$off('GLOBAL_BLE_DATA_RECEIVED', this._capturePacketHandler);
      }
    },

    computed: {
      // ===== 横屏弹窗内联样式（尺寸来自 popRect 实测，避开顶部胶囊） =====
      popWrapStyle() {
        const r = this.popRect;
        if (!r) return '';
        return 'width:' + r.wrapW + 'px;height:' + r.wrapH + 'px;top:' + r.top + 'px;left:' + r.left + 'px;';
      },
      popPanelStyle() {
        const r = this.popRect;
        if (!r) return '';
        return 'width:' + r.wrapH + 'px;height:' + r.wrapW + 'px;left:' + r.wrapW + 'px;top:0;';
      },
      popCanvasStyle() {
        const r = this.popRect;
        if (!r) return '';
        return 'width:' + r.cw + 'px;height:' + r.ch + 'px;';
      },
      // 时间范围压缩显示：同日 "10-08 17:08 ~ 18:09"，跨日 "10-08 17:08 ~ 10-10 18:09"
      curveTimeRange() {
        const d = this.meterCurve;
        if (!d || d.length === 0) return '';
        const f = ts => (ts || '').replace(/^(\d{4})-/, '');
        const a = f(d[0].freezeTimestamp);
        const b = f(d[d.length - 1].freezeTimestamp);
        if (a.slice(0, 5) === b.slice(0, 5)) return a + ' ~ ' + b.slice(6);
        return a + ' ~ ' + b;
      },

      // 存储信息派生
      storageNonEmpty() {
        if (!this.storageInfo || !this.storageInfo.segmentEntryCounts) return 0;
        return this.storageInfo.segmentEntryCounts.filter(c => c > 0).length;
      },
      storageTotalEntries() {
        if (!this.storageInfo || !this.storageInfo.segmentEntryCounts) return 0;
        return this.storageInfo.segmentEntryCounts.reduce((a, b) => a + b, 0);
      },
      readPercent() {
        const t = this.readProgress.totalSegs;
        if (!t) return 0;
        return Math.min(100, Math.round((this.readProgress.seg / t) * 100));
      },
      // 距下次冻结倒计时（协议：4 字节秒数，任务未运行时为 0）
      nextFreezeText() {
        const s = this.runningInfo ? this.runningInfo.nextFreezeSeconds : null;
        if (s == null || !(s > 0)) return '--';
        const m = Math.floor(s / 60);
        const sec = s % 60;
        return m > 0 ? (m + ' 分 ' + sec + ' 秒') : (sec + ' 秒');
      },
      // 冻结周期(分钟)：优先运行数据查询结果，否则取参数配置输入
      freezePeriodMin() {
        if (this.runningInfo && this.runningInfo.periodMin > 0) return this.runningInfo.periodMin;
        const p = parseInt(this.cfgPeriod, 10);
        return (p > 0) ? p : null;
      },
      // 本地缓存保存时间文本
      savedAtText() {
        return this.savedAt ? ('，保存于 ' + this.savedAt) : '';
      },
      // 冻结周期提示
      periodHint() {
        return this.freezePeriodMin == null
          ? '提示：冻结周期未知，请先「查询运行数据」或填写参数配置中的冻结周期，以计算离线时长'
          : '';
      },
      // 通信分析统计（按表号分组）
      meterStats() {
        if (!this.entries.length) return [];
        const map = {};
        this.entries.forEach(e => {
          const key = e.mac;
          if (!map[key]) {
            map[key] = { mac: key, nodeTei: null, count: 0, upSum: 0, upN: 0, downSum: 0, downN: 0, pathSum: 0, pathN: 0, offline: 0, changeSum: 0 };
          }
          const g = map[key];
          if (g.nodeTei == null && e.nodeTei != null) g.nodeTei = e.nodeTei;   // 节点TEI（取该表首条）
          g.count++;
          if (e.uplinkRate != null) { g.upSum += e.uplinkRate; g.upN++; }
          if (e.downlinkRate != null) { g.downSum += e.downlinkRate; g.downN++; }
          if (e.pathRate != null) { g.pathSum += e.pathRate; g.pathN++; }
          if (e.heartbeat === 0) g.offline++;
          g.changeSum += (e.proxyChanges || 0);
        });
        const list = Object.values(map).map(g => {
          const avg = (sum, n) => (n > 0 ? Math.round((sum / n) * 10) / 10 : null);
          return {
            mac: g.mac,
            nodeTei: g.nodeTei,
            count: g.count,
            upAvg: avg(g.upSum, g.upN),
            downAvg: avg(g.downSum, g.downN),
            pathAvg: avg(g.pathSum, g.pathN),
            offline: g.offline,
            offlineMin: (this.freezePeriodMin != null) ? (g.offline * this.freezePeriodMin) : null,
            changeSum: g.changeSum,
          };
        });
        // 排序：按 statSort（表头点击切换），null 值永远排最后
        const key = this.statSort.key;
        const dir = this.statSort.dir === 'asc' ? 1 : -1;
        list.sort((a, b) => {
          const av = a[key], bv = b[key];
          const aNull = (av == null), bNull = (bv == null);
          if (aNull && bNull) return 0;
          if (aNull) return 1;
          if (bNull) return -1;
          if (bv !== av) return (bv - av) * dir;
          return b.offline - a.offline;   // 同值次按离线次数降序
        });
        return list;
      },
      // 拓扑图：CCO(0级，方块) + 该节点沿父链上溯的 1级及以上节点（CCO侧 → 该节点）
      topoNodes() {
        const e = this.curveDetail;
        if (!e) return [];
        // 同冻结时刻的 nodeTei → entry 索引
        const byTei = {};
        (this.entries || []).forEach(x => { if (x.freezeTimestamp === e.freezeTimestamp) byTei[x.nodeTei] = x; });
        // CCO 本体（level 0）不画圆圈，圆圈从 1 级开始
        const chain = [];
        const visited = {};
        let cur = e, depth = 0;
        while (cur && depth < 16) {
          if (visited[cur.nodeTei]) break;          // 防环
          visited[cur.nodeTei] = true;
          if (cur.level === 0) break;               // level0 = CCO 本体
          chain.unshift(cur);
          const parent = byTei[cur.proxyTei];
          if (!parent || parent === cur) break;
          cur = parent;
          depth++;
        }
        const nodes = [{ isCco: true, isLast: false, mac: '', tei: '', levelLabel: '', uplinkRate: null, downlinkRate: null }];
        chain.forEach((n, i) => {
          nodes.push({
            isCco: false,
            isLast: i === chain.length - 1,
            mac: n.mac,
            tei: n.nodeTei,
            levelLabel: (n.level == null ? '?' : n.level) + '级',
            uplinkRate: n.uplinkRate,
            downlinkRate: n.downlinkRate,
          });
        });
        return nodes;
      },
      // 链路最弱点 = 沿途所有节点上下行成功率最低者
      weakNode() {
        let best = null, bestV = Infinity;
        this.topoNodes.forEach(n => {
          if (n.isCco) return;
          [['上行', n.uplinkRate], ['下行', n.downlinkRate]].forEach(([dir, v]) => {
            if (v == null) return;
            if (v < bestV) { bestV = v; best = { name: n.mac || n.tei, dir, rate: v }; }
          });
        });
        // 点的是 CCO 本体（0级）时链上无圆圈，用 CCO 自身上下行显示
        if (!best && this.curveDetail && this.curveDetail.level === 0) {
          const e = this.curveDetail;
          [['上行', e.uplinkRate], ['下行', e.downlinkRate]].forEach(([dir, v]) => {
            if (v == null) return;
            if (v < bestV) { bestV = v; best = { name: 'CCO', dir, rate: v }; }
          });
        }
        return best;
      },
      // 拓扑图对应的冻结时刻（去掉年份，如 10-11 19:08）
      freezeTimeText() {
        const ts = (this.curveDetail && this.curveDetail.freezeTimestamp) || '';
        return ts.replace(/^(\d{4})-/, '');
      },
      pathRateText() {
        const v = this.curveDetail && this.curveDetail.pathRate;
        return v == null ? '--' : v + '%';
      },
      topoDense() {
        return this.topoNodes.length >= 7;   // CCO + ≥6 层级时缩小节点
      },
    },

    methods: {
      goBack() { uni.navigateBack(); },

      // ===== 基础工具 =====
      _checkConn() {
        const bm = this.$bluetoothManager;
        if (!bm || !bm.getConnectionStatus().isConnected) {
          uni.showToast({ title: '请先连接蓝牙', icon: 'none' });
          return false;
        }
        return true;
      },

      _sendFrame(frameBytes) {
        const bm = this.$bluetoothManager;
        const did = bm.getConnectionStatus().connectedDevice;
        this._logPacket('TX', frameBytes);
        return bm.sendCommandToDevice(did, freezeBytesToHexStr(frameBytes));
      },

      // 发送命令并等待对应功能码响应（一问一答）
      _waitResponse(fc, timeoutMs = 3000) {
        return new Promise((resolve) => {
          let settled = false;
          const cleanup = () => { uni.$off('GLOBAL_BLE_DATA_RECEIVED', handler); clearTimeout(timer); };
          const finish = (bytes) => { if (settled) return; settled = true; cleanup(); resolve(bytes); };
          const handler = (res) => {
            const hexStr = (res.hexString || '').replace(/\s/g, '').toUpperCase();
            if (!hexStr.startsWith('AA00')) return;
            const bytes = freezeHexToBytes(hexStr);
            if (!bytes || bytes.length < 3) return;
            if (bytes[0] === 0xAA && bytes[1] === 0x00 && bytes[2] === fc) finish(bytes);
          };
          const timer = setTimeout(() => finish(null), timeoutMs);
          uni.$on('GLOBAL_BLE_DATA_RECEIVED', handler);
        });
      },

      async _ask(frameBytes, fc, timeoutMs) {
        try {
          await this._sendFrame(frameBytes);
        } catch (e) {
          return null;
        }
        return await this._waitResponse(fc, timeoutMs);
      },

      _parseNidInput() {
        const hex = (this.cfgNid || '').replace(/\s/g, '');
        if (!/^[0-9A-Fa-f]{6}$/.test(hex)) return null;
        return freezeHexToBytes(hex);
      },

      // ===== NID 网络查询 (0x31) =====
      // 0x31 查询帧 = 55 00 31 00 01 00 [CS]，CS 由蓝牙管理器 calculateChecksum 补齐
      _buildNidQueryFrame() {
        const cmd = buildNetQueryCmdBytes(); // [55 00 31 00 01 00]
        const bm = this.$bluetoothManager;
        const cs = (bm && typeof bm.calculateChecksum === 'function')
          ? bm.calculateChecksum(cmd)
          : (cmd.reduce((a, b) => a + b, 0) & 0xFF) ^ 0xFF;
        return [...cmd, cs];
      },

      _stopNidQuery() {
        this.nidQuerying = false;
        if (this.nidQueryTimer) { clearTimeout(this.nidQueryTimer); this.nidQueryTimer = null; }
      },

      // 点选某个网络 → 填入 NID 并收起列表
      pickNidNetwork(n) {
        if (!n || !n.nid) return;
        this.cfgNid = n.nid;
        this.nidNetworks = [];
        uni.showToast({ title: '已填入网络ID: ' + n.nid, icon: 'none' });
      },

      // 查询网络：单网络自动填入，多网络弹选择列表；「搜索中」则每 2s 轮询
      async queryNid() {
        if (!this._checkConn()) return;
        if (this.nidQuerying) return;
        this.nidQuerying = true;
        this.nidNetworks = [];
        this.nidQueryRound = 0;

        // 解析一次完整响应 → 返回结果代号
        const parseAndHandle = (fullBytes) => {
          const data = freezeSliceData(fullBytes, 0x31);
          if (!data || data.length < 2) return 'nodata';
          const { networks, meta } = parseNetworkInfo31(data, this.scene);
          if (meta.queryStatus === 0x00) return 'searching';
          if (meta.queryStatus === 0x01 || meta.networkCount === 0 || networks.length === 0) return 'none';
          if (networks.length === 1) {
            this.cfgNid = networks[0].nid;
            return 'filled:' + networks[0].nid;
          }
          this.nidNetworks = networks.slice().sort((a, b) => b.rssiRaw - a.rssiRaw);
          return 'multi';
        };

        const doQuery = async () => {
          const bytes = await this._ask(this._buildNidQueryFrame(), 0x31, 3000);
          return bytes ? parseAndHandle(bytes) : 'timeout';
        };

        const finishResult = (r) => {
          this._stopNidQuery();
          if (r === 'none') { uni.showToast({ title: '未搜索到网络', icon: 'none' }); }
          else if (r === 'timeout' || r === 'nodata') { uni.showToast({ title: '查询无响应', icon: 'none' }); }
          else if (r.indexOf('filled:') === 0) { uni.showToast({ title: '已填入网络ID: ' + r.slice(7), icon: 'none' }); }
          else if (r === 'multi') { uni.showToast({ title: '请选择网络', icon: 'none' }); }
        };

        const first = await doQuery();
        if (first !== 'searching') { finishResult(first); return; }

        // 仍在搜索中 → 每 2s 轮询，最多 15 次（约 30s）
        const poll = async () => {
          this.nidQueryRound++;
          if (this.nidQueryRound > 15) {
            this._stopNidQuery();
            uni.showToast({ title: '查询超时，请稍后重试', icon: 'none' });
            return;
          }
          const r = await doQuery();
          if (r === 'searching' || r === 'timeout') {
            this.nidQueryTimer = setTimeout(poll, 2000);
          } else {
            finishResult(r);
          }
        };
        this.nidQueryTimer = setTimeout(poll, 2000);
      },

      // ===== 本地缓存存取 =====
      // 表头点击排序：同列切换升/降序，新列默认降序
      sortStat(key) {
        if (this.statSort.key === key) {
          this.statSort.dir = this.statSort.dir === 'desc' ? 'asc' : 'desc';
        } else {
          this.statSort = { key, dir: 'desc' };
        }
      },

      // 表头排序箭头
      sortMark(key) {
        if (this.statSort.key !== key) return '';
        return this.statSort.dir === 'desc' ? ' ▼' : ' ▲';
      },

      // ===== 表号检索定位 =====
      // 输入部分数字，实时定位到第一个包含该数字串的表号行并高亮
      onStatSearch(e) {
        const raw = (e && e.detail && e.detail.value != null) ? e.detail.value : this.statSearch;
        const v = String(raw || '').replace(/\D/g, '');
        this.statSearch = v;
        if (!v || !this.meterStats.length) {
          this.statHitMac = '';
          this.statJumpId = '';
          return;
        }
        const hit = this.meterStats.find(s => s.mac.indexOf(v) >= 0);
        if (!hit) {
          this.statHitMac = '';
          return;
        }
        this.statHitMac = hit.mac;
        const id = 'statrow-' + hit.mac;
        if (this.statJumpId === id) return;
        // 先清空再下一帧设置，保证同一条目重复检索时仍能触发滚动
        this.statJumpId = '';
        this.$nextTick(() => { this.statJumpId = id; });
      },

      _nowFullTime() {
        const d = new Date();
        const p = n => (n < 10 ? '0' + n : '' + n);
        return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
      },

      _saveLocalCache() {
        try {
          const data = {
            savedAt: this._nowFullTime(),
            nid: (this.runningInfo && this.runningInfo.nid) || this.cfgNid || '',
            periodMin: this.freezePeriodMin,
            entries: this.entries,
          };
          uni.setStorageSync('freeze_entries_last', data);
          this.savedAt = data.savedAt;
        } catch (e) {
          // 本地存储失败不阻断主流程（数据仍在内存）
        }
      },

      _restoreLocalCache() {
        try {
          const c = uni.getStorageSync('freeze_entries_last');
          if (c && Array.isArray(c.entries) && c.entries.length) {
            this.entries = c.entries;
            this.fillPathRates(this.entries);   // 旧缓存兜底补齐
            this.savedAt = c.savedAt || '';
            if (c.nid && !this.cfgNid) this.cfgNid = c.nid;
            if (c.periodMin && parseInt(this.cfgPeriod, 10) <= 0) this.cfgPeriod = String(c.periodMin);
          }
        } catch (e) {
          // 忽略恢复异常
        }
      },

      // ===== 清空本地统计信息（读取新数据前的重置入口） =====
      clearLocalStats() {
        if (!this.entries.length) {
          uni.showToast({ title: '暂无本地统计数据', icon: 'none' });
          return;
        }
        uni.showModal({
          title: '清空确认',
          content: `将清空本地 ${this.entries.length} 条统计信息（含本地缓存），云端已上传的数据不受影响。确定清空？`,
          confirmText: '清空',
          confirmColor: '#e74c3c',
          success: (r) => {
            if (!r.confirm) return;
            this.entries = [];
            this.savedAt = '';
            this.readProgress = { seg: 0, totalSegs: 0, entries: 0, msg: '' };
            // 关闭曲线/拓扑弹窗并清空检索状态
            this.meterCurve = [];
            this.curvePopup = null;
            this.curveDetail = null;
            this.statSearch = '';
            this.statHitMac = '';
            this.statJumpId = '';
            try { uni.removeStorageSync('freeze_entries_last'); } catch (e) {}
            uni.showToast({ title: '已清空', icon: 'success' });
          },
        });
      },

      // ===== 抓包日志 =====
      _nowTime() {
        const d = new Date();
        return `${d.getHours().toString().padStart(2, '0')}:${d.getMinutes().toString().padStart(2, '0')}:${d.getSeconds().toString().padStart(2, '0')}`;
      },

      _fmtHex(bytesOrHex) {
        if (Array.isArray(bytesOrHex)) {
          return bytesOrHex.map(b => b.toString(16).padStart(2, '0')).join(' ').toUpperCase();
        }
        const s = String(bytesOrHex || '').replace(/\s/g, '').toUpperCase();
        return s.replace(/([0-9A-F]{2})/g, '$1 ').trim();
      },

      _logPacket(dir, bytes) {
        if (!bytes || bytes.length < 3) return;
        const fc = bytes[2];
        const fcNames = { 0x5F: '任务配置', 0x5D: '参数查询', 0x5C: '数据读取', 0x5E: '删除数据', 0x31: '网络查询' };
        this.packetIdSeq++;
        this.packetLogs.push({
          id: this.packetIdSeq,
          dir,
          fc: '0x' + fc.toString(16).padStart(2, '0').toUpperCase() + (fcNames[fc] ? ' ' + fcNames[fc] : ''),
          time: this._nowTime(),
          hex: this._fmtHex(bytes),
        });
        if (this.packetLogs.length > 500) {
          this.packetLogs.splice(0, this.packetLogs.length - 500);
        }
        this.$nextTick(() => { this.scrollToPacketId = 'packet-bottom'; });
      },

      clearPackets() {
        uni.showModal({
          title: '确认清空',
          content: '确定清空抓包日志吗？',
          success: (res) => {
            if (res.confirm) { this.packetLogs = []; this.packetIdSeq = 0; }
          }
        });
      },

      exportPackets() {
        if (this.packetLogs.length === 0) { uni.showToast({ title: '无日志可导出', icon: 'none' }); return; }
        const ts = new Date().toISOString().replace(/[:.]/g, '-').substring(0, 19);
        const lines = ['路由曲线抓包日志 - ' + ts, '共 ' + this.packetLogs.length + ' 条', ''];
        this.packetLogs.forEach(p => {
          lines.push('[' + p.id + '] ' + (p.dir === 'TX' ? '发送' : '接收') + (p.fc ? ' ' + p.fc : '') + '  ' + p.time);
          lines.push(p.hex);
          lines.push('');
        });
        const content = '\uFEFF' + lines.join('\r\n');
        exportTextToFileSync(content, null, {
          baseName: '路由曲线抓包日志',
          ext: 'txt',
          shareSuccessText: '已转发',
          previewSuccessText: '文件已生成',
          shareFailText: '文件已保存，可手动发送',
          failText: '导出失败',
        });
      },

      // ===== 任务控制 =====
      async stopTask() {
        if (!this._checkConn()) return;
        this.opBusy = true;
        const bytes = await this._ask(buildFreezeStop(), 0x5F, 3000);
        this.opBusy = false;
        if (!bytes) { uni.showToast({ title: '停止命令无响应', icon: 'none' }); return; }
        const r = parse5fResponse(bytes);
        uni.showToast({ title: r.ok ? '任务已停止' : ('停止失败: ' + r.msg), icon: 'none' });
      },

      async startTask() {
        if (!this._checkConn()) return;
        const nid = this._parseNidInput();
        if (!nid) { uni.showToast({ title: 'NID 需为 6 位十六进制', icon: 'none' }); return; }
        const period = parseInt(this.cfgPeriod, 10);
        const hours = parseInt(this.cfgHours, 10);
        if (!(period > 0) || !(hours > 0)) { uni.showToast({ title: '周期/时长需为正整数', icon: 'none' }); return; }

        this.opBusy = true;
        const cmd = this.startMode === 'append'
          ? buildFreezeStartAppend(nid, period, hours)
          : buildFreezeStartNew(nid, period, hours);
        const bytes = await this._ask(cmd, 0x5F, 3000);
        this.opBusy = false;
        if (!bytes) { uni.showToast({ title: '启动命令无响应', icon: 'none' }); return; }
        const r = parse5fResponse(bytes);
        uni.showToast({ title: r.ok ? '任务已启动' : ('启动失败: ' + r.msg), icon: 'none' });
      },

      async resumeTask() {
        if (!this._checkConn()) return;
        this.opBusy = true;
        const bytes = await this._ask(buildFreezeResume(), 0x5F, 3000);
        this.opBusy = false;
        if (!bytes) { uni.showToast({ title: '恢复命令无响应', icon: 'none' }); return; }
        const r = parse5fResponse(bytes);
        uni.showToast({ title: r.ok ? '任务已恢复' : ('恢复失败: ' + r.msg), icon: 'none' });
      },

      deleteData() {
        if (!this._checkConn()) return;
        uni.showModal({
          title: '确认删除',
          content: '将删除设备上的所有冻结数据，此操作不可恢复，确认继续？',
          confirmColor: '#e74c3c',
          success: async (res) => {
            if (!res.confirm) return;
            this.opBusy = true;
            const bytes = await this._ask(buildFreezeDelete(), 0x5E, 3000);
            this.opBusy = false;
            if (!bytes) { uni.showToast({ title: '删除命令无响应', icon: 'none' }); return; }
            const r = parse5eResponse(bytes);
            uni.showToast({ title: r.ok ? '数据已删除' : ('删除失败: ' + r.msg), icon: 'none' });
          }
        });
      },

      // ===== 参数查询 =====
      async queryRunning() {
        if (!this._checkConn()) return;
        this.opBusy = true;
        const bytes = await this._ask(buildFreezeQueryRunning(), 0x5D, 3000);
        this.opBusy = false;
        if (!bytes) { uni.showToast({ title: '查询无响应', icon: 'none' }); return; }
        const info = parse5dRunning(bytes);
        if (!info) { uni.showToast({ title: '运行数据解析失败', icon: 'none' }); return; }
        this.runningInfo = info;
        uni.showToast({ title: '查询成功', icon: 'none' });
      },

      async queryStorage() {
        if (!this._checkConn()) return;
        this.opBusy = true;
        const bytes = await this._ask(buildFreezeQueryStorage(), 0x5D, 3000);
        this.opBusy = false;
        if (!bytes) { uni.showToast({ title: '查询无响应', icon: 'none' }); return; }
        const info = parse5dStorage(bytes);
        if (!info) { uni.showToast({ title: '存储信息解析失败', icon: 'none' }); return; }
        this.storageInfo = info;
        uni.showToast({ title: '查询成功', icon: 'none' });
      },

      // ===== 全部读取 =====
      async readAll() {
        if (!this._checkConn() || this.reading) return;
        this.reading = true;
        this.entries = [];
        this.readProgress = { seg: 0, totalSegs: 0, entries: 0, msg: '准备读取...' };

        // 1. 先查存储信息，拿总段数 + 各段条目数
        const stoBytes = await this._ask(buildFreezeQueryStorage(), 0x5D, 3000);
        const sto = stoBytes ? parse5dStorage(stoBytes) : null;
        if (!sto || sto.status !== 0x01) {
          this.reading = false;
          uni.showToast({ title: '查询存储信息失败', icon: 'none' });
          return;
        }
        const totalSegs = sto.totalSegments;
        const segCounts = sto.segmentEntryCounts || [];
        this.readProgress.totalSegs = totalSegs;

        // 2. 逐段读取（全部读取，不设段数上限；跳过空段）
        let skipped = 0;
        for (let seg = 0; seg < totalSegs; seg++) {
          if (segCounts[seg] === 0) { skipped++; continue; }
          this.readProgress.seg = seg + 1;
          this.readProgress.msg = `读取段 ${seg + 1}/${totalSegs}（已 ${this.entries.length} 条）`;

          // 用存储信息预知本段条数，首批发满，避免「试探批」二次往返
          let totalInSeg = (segCounts[seg] > 0) ? segCounts[seg] : -1;
          let offset = 0;
          let failStreak = 0;
          while (offset < totalInSeg || totalInSeg < 0) {
            const count = totalInSeg < 0 ? READ_BATCH : Math.min(READ_BATCH, totalInSeg - offset);
            const bytes = await this._ask(buildFreezeRead(seg, offset, count), 0x5C, 5000);
            if (!bytes) {
              failStreak++;
              if (failStreak >= 2) { this.readProgress.msg = `段${seg + 1} offset${offset} 无响应，跳过`; break; }
              continue;
            }
            const r = parse5cResponse(bytes);
            if (r.status === 0x00) { totalInSeg = 0; break; }        // 空段
            if (r.status !== 0x01) {
              failStreak++;
              if (failStreak >= 2) { this.readProgress.msg = `段${seg + 1} 读取失败，跳过`; break; }
              continue;
            }
            totalInSeg = r.totalInSeg;
            if (r.entries.length === 0) {
              failStreak++;
              if (failStreak >= 2) break;
              continue;
            }
            failStreak = 0;
            this.entries.push(...r.entries);
            this.readProgress.entries = this.entries.length;
            offset += r.entries.length;
            if (totalInSeg > 0 && offset >= totalInSeg) break;
          }
        }

        this.reading = false;
        const total = this.entries.length;
        this.fillPathRates(this.entries);   // 补齐路径成功率（优先于缓存/上传/统计）
        this.readProgress.msg = `完成！共 ${total} 条，跳过 ${skipped} 个空段`;
        this._saveLocalCache();
        uni.showToast({ title: `读取完成 ${total} 条`, icon: 'none' });
      },

      // ===== 上传云端 =====
      async uploadToCloud() {
        if (this.entries.length === 0) { uni.showToast({ title: '无数据可上传', icon: 'none' }); return; }
        const user = uni.getStorageSync('userInfo');
        const token = uni.getStorageSync('token');
        if (!user || !token) { uni.showToast({ title: '请先登录', icon: 'none' }); return; }

        this.uploading = true;
        const BATCH = 200;
        let uploaded = 0;
        try {
          for (let i = 0; i < this.entries.length; i += BATCH) {
            const batch = this.entries.slice(i, i + BATCH);
            const res = await wx.cloud.callFunction({
              name: 'freeze_data_service',
              data: {
                action: 'upload',
                username: user.username,
                token,
                nid: (this.runningInfo && this.runningInfo.nid) || '',
                entries: batch,
              }
            });
            const r = res.result || {};
            if (!r.ok) {
              this.uploading = false;
              uni.showToast({ title: '上传失败: ' + (r.err || '未知错误'), icon: 'none' });
              return;
            }
            uploaded += (r.count || 0);
          }
          this.uploading = false;
          uni.showToast({ title: '已上传 ' + uploaded + ' 条', icon: 'none' });
        } catch (e) {
          this.uploading = false;
          uni.showToast({ title: '上传异常', icon: 'none' });
        }
      },

      // ===== 导出 CSV =====
      exportEntries() {
        if (this.entries.length === 0) { uni.showToast({ title: '无数据可导出', icon: 'none' }); return; }
        const header = '表号,冻结时间,NID,层级,RSSI,SNR,上行成功率,下行成功率,路径成功率,节点TEI,代理TEI,候选代理TEI0,候选代理TEI1,候选代理TEI2,候选代理TEI3,候选代理TEI4,心跳标识,代理变更次数';
        // 候选 TEI 为 0 表示无候选代理，输出空白
        const tei = v => (v === 0 ? '' : v);
        const rows = this.entries.map(e => [
          e.mac, e.freezeTimestamp, e.nid, e.level, e.rssi, e.snr,
          e.uplinkRate == null ? '' : e.uplinkRate,
          e.downlinkRate == null ? '' : e.downlinkRate,
          e.pathRate == null ? '' : e.pathRate,
          e.nodeTei, e.proxyTei,
          tei(e.candidateTeis ? e.candidateTeis[0] : 0),
          tei(e.candidateTeis ? e.candidateTeis[1] : 0),
          tei(e.candidateTeis ? e.candidateTeis[2] : 0),
          tei(e.candidateTeis ? e.candidateTeis[3] : 0),
          tei(e.candidateTeis ? e.candidateTeis[4] : 0),
          e.heartbeat, e.proxyChanges,
        ].join(','));
        const csv = '\uFEFF' + [header, ...rows].join('\r\n');
        exportTextToFileSync(csv, null, {
          baseName: '路由冻结曲线',
          ext: 'csv',
          failText: '导出失败',
          shareSuccessText: '已转发',
        });
      },

      // ===== 导出统计 CSV =====
      exportStats() {
        if (this.meterStats.length === 0) { uni.showToast({ title: '无统计数据可导出', icon: 'none' }); return; }
        const header = '表号,数据点数,上行平均成功率,下行平均成功率,路径平均成功率,离线次数,离线时长(分钟),变更次数总和';
        const rows = this.meterStats.map(s => [
          s.mac, s.count,
          s.upAvg == null ? '' : s.upAvg,
          s.downAvg == null ? '' : s.downAvg,
          s.pathAvg == null ? '' : s.pathAvg,
          s.offline,
          s.offlineMin == null ? '' : s.offlineMin,
          s.changeSum,
        ].join(','));
        const csv = '\uFEFF' + [header, ...rows].join('\r\n');
        exportTextToFileSync(csv, null, {
          baseName: '路由曲线通信分析',
          ext: 'csv',
          failText: '导出失败',
          shareSuccessText: '已转发',
        });
      },

      // ===== 单表曲线（点表号弹窗） =====
      openMeterCurve(mac) {
        const target = (mac || '').toUpperCase();
        this._ensurePopRect();          // 先实测尺寸（避开顶部胶囊）
        this.curvePopup = { mac: target, hint: '' };
        this.meterCurve = [];
        this.curveLoading = true;
        // 先查本地缓存
        const matched = this.entries.filter(e => e.mac === target)
          .sort((a, b) => (a.freezeTimestamp < b.freezeTimestamp ? -1 : 1));
        if (matched.length > 0) {
          this.meterCurve = matched;
          this.curveLoading = false;
          this.$nextTick(() => this.drawCurve());
          return;
        }
        // 本地无 → 自动云端查询
        this._queryCurveCloud(target);
      },

      closeCurvePopup() {
        this.curvePopup = null;
        this.curveLoading = false;
        this.meterCurve = [];
        this.curveDetail = null;
      },

      async _queryCurveCloud(meterNo) {
        const user = uni.getStorageSync('userInfo');
        const token = uni.getStorageSync('token');
        if (!user || !token) {
          this.curveLoading = false;
          this.curvePopup.hint = '未登录，无法云端查询';
          return;
        }
        try {
          const res = await wx.cloud.callFunction({
            name: 'freeze_data_service',
            data: { action: 'query_meter', username: user.username, token, meterNo }
          });
          const r = res.result || {};
          this.curveLoading = false;
          if (!r.ok) {
            this.curvePopup.hint = r.err || '云端查询失败';
            return;
          }
          const list = (r.list || []).sort((a, b) => (a.freezeTimestamp < b.freezeTimestamp ? -1 : 1));
          if (list.length === 0) {
            this.curvePopup.hint = '云端无该表号的冻结数据';
            return;
          }
          this.meterCurve = list;
          this.fillPathRates(list);   // 云端数据仅展示层补齐（不回写云端）
          this.$nextTick(() => this.drawCurve());
        } catch (e) {
          this.curveLoading = false;
          this.curvePopup.hint = '云端查询异常';
        }
      },

      // ===== 横屏弹窗尺寸实测：整体放在微信胶囊底部以下，不遮挡 ···/⊙ =====
      _ensurePopRect() {
        let sys;
        try { sys = uni.getSystemInfoSync(); } catch (e) { sys = {}; }
        const ww = sys.windowWidth || 375;
        const wh = sys.windowHeight || 700;
        // 顶部从胶囊（右上角 ···/⊙）底部以下开始
        let top = 12;
        try {
          const mb = uni.getMenuButtonBoundingClientRect();
          if (mb && mb.bottom) top = mb.bottom + 10;
        } catch (e) {}
        if (!top || top > wh * 0.2) top = Math.round(wh * 0.15);  // 异常兜底
        const left = 8;
        const wrapW = ww - left * 2;          // 视觉宽（竖屏横向）
        const wrapH = wh - top - 16;          // 视觉高（竖屏纵向）
        // 旋转后面板内 canvas：顶栏 46 + 边距 8 + 底部统计约 52，留余量
        const cw = wrapH - 24;                          // canvas 宽 = 面板宽 - 左右各 12
        const ch = Math.max(140, wrapW - 140);          // canvas 高
        this.popRect = { top, left, wrapW, wrapH, cw, ch, dpr: sys.pixelRatio || 2 };
      },

      // ===== 绘制曲线（type=2d 同层渲染，跟随面板 CSS 旋转） =====
      // 注意：不能取 fields({size:true}) 的返回尺寸——旋转后 boundingClientRect 返回的是
      // 视觉包围盒（宽高对调），会导致缓冲区尺寸错位、图像拉伸失真、点选坐标错位。
      // 必须直接用 _ensurePopRect 实测的面板坐标系尺寸 cw/ch。
      drawCurve() {
        const r = this.popRect;
        if (!r) return;
        uni.createSelectorQuery().in(this)
          .select('#curvePopCanvas').fields({ node: true })
          .exec(res => {
            const canvas = res && res[0] && res[0].node;
            if (!canvas) return;
            canvas.width = Math.round(r.cw * r.dpr);
            canvas.height = Math.round(r.ch * r.dpr);
            const ctx = canvas.getContext('2d');
            ctx.scale(r.dpr, r.dpr);
            this._renderCurve(ctx, r.cw, r.ch);
          });
      },

      _renderCurve(ctx, W, H) {
        const data = this.meterCurve;
        if (!data || data.length === 0) return;
        ctx.clearRect(0, 0, W, H);
        const padL = 30, padR = 10, padT = 12, padB = 26;
        const plotW = W - padL - padR;
        const plotH = H - padT - padB;

        const mapX = i => padL + (data.length === 1 ? plotW / 2 : (i / (data.length - 1)) * plotW);
        // 路径成功率 0~100 固定范围
        const mapY = v => padT + (1 - v / 100) * plotH;

        // 网格 + Y 轴刻度（0/25/50/75/100）
        ctx.strokeStyle = '#eef1f5';
        ctx.lineWidth = 1;
        ctx.fillStyle = '#8a94a6';
        ctx.font = '10px sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        [0, 25, 50, 75, 100].forEach(v => {
          const y = mapY(v);
          ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(W - padR, y); ctx.stroke();
          ctx.fillText(String(v), 4, y);
        });

        // 缓存可点击点坐标（仅非 null 路径成功率点）
        const pts = [];
        data.forEach((d, i) => {
          if (d.pathRate == null) return;
          pts.push({ i, x: mapX(i), y: mapY(d.pathRate), entry: d });
        });
        this._curvePoints = pts;

        // 路径成功率折线（null 处断开）
        ctx.strokeStyle = '#2563EB';
        ctx.lineWidth = 2;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.beginPath();
        let started = false;
        data.forEach((d, i) => {
          if (d.pathRate == null) { started = false; return; }
          const x = mapX(i), y = mapY(d.pathRate);
          if (!started) { ctx.moveTo(x, y); started = true; } else { ctx.lineTo(x, y); }
        });
        ctx.stroke();

        // 数据点实心圆（可点击）
        ctx.fillStyle = '#2563EB';
        pts.forEach(p => {
          ctx.beginPath();
          ctx.arc(p.x, p.y, 3.5, 0, Math.PI * 2);
          ctx.fill();
        });

        // 时间轴刻度（均匀取 5~6 个，只显示 时:分）
        ctx.fillStyle = '#8a94a6';
        ctx.textBaseline = 'top';
        const n = data.length;
        const fmt = ts => (ts && ts.length >= 16) ? ts.slice(11, 16) : (ts || '');
        if (n === 1) {
          ctx.fillText(fmt(data[0].freezeTimestamp), padL, H - 16);
        } else {
          const tickCount = Math.min(6, n);
          for (let k = 0; k < tickCount; k++) {
            const idx = Math.round((k / (tickCount - 1)) * (n - 1));
            const x = mapX(idx);
            ctx.textAlign = k === 0 ? 'left' : (k === tickCount - 1 ? 'right' : 'center');
            ctx.fillText(fmt(data[idx].freezeTimestamp), x, H - 16);
          }
        }
      },

      // 点击曲线 → 找最近点弹窗（面板旋转 90°：视觉纵向位移 = canvas x，视觉横向位移 = canvas y 反向）
      onCurveTap(e) {
        const pts = this._curvePoints;
        const r = this.popRect;
        if (!pts || !pts.length || !r) return;
        const t = e && e.touches && e.touches[0];
        if (!t) return;
        const visX = (t.clientX || t.pageX || 0) - (r.left || 0);
        const visY = (t.clientY || t.pageY || 0) - (r.top || 0);
        const cx = visY - 12;               // canvas 距面板左缘 12px
        const cy = (r.wrapW - visX) - 54;   // canvas 距面板顶缘 46(顶栏) + 8(边距)
        let best = null, bestDist = Infinity;
        pts.forEach(p => {
          const d = Math.sqrt((p.x - cx) * (p.x - cx) + (p.y - cy) * (p.y - cy));
          if (d < bestDist) { bestDist = d; best = p; }
        });
        if (!best || bestDist > 32) return;  // 阈值防误触（放宽便于点选圆点）
        this.curveDetail = best.entry;
      },

      closeCurveDetail() {
        this.curveDetail = null;
      },

      rateText(v) {
        return v == null ? '--' : v + '%';
      },

      // ===== 路径成功率补齐：pathRate 为空时，取该节点及所有父节点上下行成功率最低值 =====
      fillPathRates(entries) {
        if (!entries || !entries.length) return;
        const byTime = {};
        entries.forEach(e => { const k = e.freezeTimestamp; (byTime[k] = byTime[k] || []).push(e); });
        Object.keys(byTime).forEach(k => {
          const list = byTime[k];
          const idx = {};
          list.forEach(e => { idx[e.nodeTei] = e; });
          list.forEach(e => {
            if (e.pathRate != null) return;
            const rates = [];
            let cur = e, depth = 0;
            const visited = {};
            while (cur && depth < 16) {
              if (visited[cur.nodeTei]) break;          // 防环
              visited[cur.nodeTei] = true;
              if (cur.uplinkRate != null) rates.push(cur.uplinkRate);
              if (cur.downlinkRate != null) rates.push(cur.downlinkRate);
              if (cur.level === 0) break;               // 已到 CCO 直属
              const parent = idx[cur.proxyTei];
              if (!parent || parent === cur) break;     // 父节点缺失
              cur = parent;
              depth++;
            }
            if (rates.length > 0) e.pathRate = Math.min.apply(null, rates);
          });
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
  .card-title { font-size: 36rpx; font-weight: 600; margin-bottom: 20rpx; border-left: 10rpx solid #2563EB; padding-left: 20rpx; display: flex; align-items: center; justify-content: space-between; }
  .card-title-text { color: #2563EB; }
  .card-count { font-size: 24rpx; color: #999; font-weight: normal; }

  /* 按钮 */
  .btn-row { display: flex; gap: 14rpx; flex-wrap: wrap; }
  .btn { flex: 1; min-width: 140rpx; height: 80rpx; line-height: 80rpx; font-size: 28rpx; font-weight: 600; color: #fff; border: none; border-radius: 12rpx; padding: 0 10rpx; }
  .btn[disabled] { opacity: 0.5; }
  .btn-stop { background: linear-gradient(135deg, #e74c3c, #c0392b); }
  .btn-start { background: linear-gradient(135deg, #2563EB, #1D4ED8); }
  .btn-resume { background: linear-gradient(135deg, #16a085, #0e7c6b); }
  .btn-danger { background: linear-gradient(135deg, #e67e22, #d35400); }
  .btn-upload { background: linear-gradient(135deg, #8e44ad, #6c3483); }
  .btn-export { background: #27ae60; }
  .btn-clear-stats { background: #fff; color: #e74c3c; border: 2rpx solid #e74c3c; box-sizing: border-box; }

  .op-hint { display: block; font-size: 22rpx; color: #999; margin-top: 12rpx; line-height: 1.5; }

  /* 表单 */
  .form-row { display: flex; align-items: center; margin-bottom: 16rpx; }
  .form-label { flex: 0 0 180rpx; font-size: 28rpx; color: #333; }
  .form-input { flex: 1; height: 64rpx; background: #f5f7fa; border-radius: 10rpx; padding: 0 20rpx; font-size: 28rpx; }
  .btn-nid-query { flex: 0 0 auto; margin-left: 12rpx; height: 64rpx; line-height: 64rpx; padding: 0 22rpx; font-size: 24rpx; color: #fff; background: #2563EB; border-radius: 10rpx; border: none; }
  .btn-nid-query::after { border: none; }
  .btn-nid-query[disabled] { opacity: 0.5; }
  .net-list { margin: 0 0 16rpx 180rpx; background: #f7f8fa; border-radius: 12rpx; padding: 8rpx 0; }
  .net-list-title { display: block; font-size: 22rpx; color: #999; padding: 10rpx 20rpx; }
  .net-item { display: flex; align-items: center; justify-content: space-between; padding: 16rpx 20rpx; border-top: 1rpx solid #eef1f5; }
  .net-nid { font-family: monospace; font-size: 28rpx; font-weight: bold; color: #2563EB; }
  .net-info { font-size: 22rpx; color: #666; }
  .mode-group { display: flex; gap: 12rpx; }
  .mode-pill { padding: 10rpx 22rpx; font-size: 24rpx; border-radius: 30rpx; background: #f0f2f5; color: #666; border: 2rpx solid transparent; }
  .mode-on { background: rgba(37, 99, 235, 0.1); color: #2563EB; border-color: #2563EB; }

  /* 信息展示 */
  .info-box { background: #f7f8fa; border-radius: 12rpx; padding: 18rpx 22rpx; margin-top: 18rpx; }
  .info-title { display: block; font-size: 28rpx; font-weight: 600; color: #2563EB; margin-bottom: 8rpx; }
  .info-line { display: block; font-size: 26rpx; color: #333; line-height: 1.9; }

  /* 进度 */
  .progress-box { margin-top: 16rpx; }
  .progress-track { height: 14rpx; background: #eef1f5; border-radius: 7rpx; overflow: hidden; }
  .progress-fill { height: 100%; background: linear-gradient(90deg, #2563EB, #4f8cff); border-radius: 7rpx; transition: width 0.3s; }
  .progress-text { display: block; font-size: 24rpx; color: #666; margin-top: 8rpx; }

  /* 通信分析表格 */
  .title-right { display: flex; align-items: center; gap: 16rpx; }
  .mini-btn { font-size: 24rpx; color: #fff; background: #27ae60; border-radius: 8rpx; padding: 8rpx 22rpx; line-height: 1.4; }
  .stat-window { height: 60vh; margin-top: 16rpx; }
  .stat-empty { padding: 140rpx 0; text-align: center; font-size: 26rpx; color: #bdc3c7; }
  .stat-scroll { width: 100%; }
  .stat-table { min-width: 920rpx; }
  .stat-header, .stat-row { display: flex; align-items: center; font-size: 22rpx; }
  .stat-header { background: #f0f2f5; border-radius: 8rpx 8rpx 0 0; font-weight: bold; color: #555; }
  .stat-row { border-bottom: 1rpx solid #f0f0f0; background: #fff; }
  .stat-row:nth-child(odd) { background: #fafbfc; }
  .c-mac { flex: 0 0 180rpx; text-align: center; font-family: monospace; color: #2563EB; }
  .c-mac-link { text-decoration: underline; }
  .c-tei { flex: 0 0 140rpx; text-align: center; font-family: monospace; color: #666; }
  .c-count { flex: 0 0 80rpx; text-align: center; }
  .c-path { flex: 0 0 120rpx; text-align: center; }
  .c-offline { flex: 0 0 100rpx; text-align: center; color: #e67e22; }
  .c-offmin { flex: 0 0 150rpx; text-align: center; color: #e74c3c; font-weight: bold; }
  .c-change { flex: 0 0 110rpx; text-align: center; }
  .stat-header .c-mac, .stat-header .c-tei, .stat-header .c-path,
  .stat-header .c-offline, .stat-header .c-offmin, .stat-header .c-change, .stat-header .c-count { color: #555; }
  .stat-header .sort-on { color: #2563EB; }
  .stat-footer { display: flex; align-items: center; margin-top: 12rpx; }
  .stat-search { flex: 1; min-width: 0; height: 58rpx; box-sizing: border-box; background: #f5f7fa; border: 2rpx solid #e2e8f0; border-radius: 10rpx; padding: 0 16rpx; font-size: 24rpx; color: #333; margin-right: 16rpx; }
  .stat-search-ph { color: #b0b8c4; font-size: 22rpx; }
  .card-count { flex-shrink: 0; }
  .stat-footer .mini-btn { margin-left: 16rpx; }
  .stat-row-hit { background: #ffe8a3 !important; box-shadow: inset 8rpx 0 0 #f76707; }
  .stat-row-hit .c-mac { color: #e8590c; font-weight: bold; }
  .stat-row-hit .c-tei, .stat-row-hit .c-path, .stat-row-hit .c-offline,
  .stat-row-hit .c-offmin, .stat-row-hit .c-change, .stat-row-hit .c-count { color: #d9480f; font-weight: bold; }

  /* 配置与控制折叠区 */
  .cfg-toggle { display: flex; align-items: center; justify-content: space-between; border-left: 10rpx solid #2563EB; padding-left: 20rpx; }
  .cfg-title-text { font-size: 36rpx; font-weight: 600; color: #2563EB; }
  .cfg-arrow { font-size: 26rpx; color: #999; }
  .cfg-section { margin-top: 20rpx; padding-top: 16rpx; border-top: 1rpx solid #f0f0f0; }
  .cfg-section-title { display: block; font-size: 28rpx; font-weight: 600; color: #2563EB; margin-bottom: 16rpx; }

  .row-alt { background: #fafbfc; }

  /* 曲线 */
  .curve-wrap { margin-top: 16rpx; }
  .curve-canvas { width: 100%; height: 320rpx; }
  .curve-legend { display: flex; gap: 30rpx; margin-top: 8rpx; }
  .legend-item { font-size: 24rpx; color: #555; display: flex; align-items: center; }
  .legend-dot { display: inline-block; width: 16rpx; height: 16rpx; border-radius: 50%; margin-right: 8rpx; }
  .dot-path { background: #2563EB; }
  .curve-stats { margin-top: 8rpx; }
  .stat-line { display: block; font-size: 24rpx; color: #999; line-height: 1.7; }
  .stat-tip { color: #2563EB; margin-top: 4rpx; }

  /* 单表曲线弹窗（横屏：JS 实测尺寸内联，panel 旋转 90°，顶部避开胶囊） */
  .curve-pop-mask { position: fixed; left: 0; top: 0; right: 0; bottom: 0; background: rgba(15, 23, 42, 0.62); z-index: 900; }
  .curve-rot-wrap { position: absolute; overflow: hidden; border-radius: 16px; background: #fff; box-shadow: 0 12px 40px rgba(0, 0, 0, 0.3); }
  .curve-pop-panel { position: absolute; transform: rotate(90deg); transform-origin: 0 0; display: flex; flex-direction: column; }
  .curve-pop-head { height: 46px; box-sizing: border-box; display: flex; align-items: center; padding: 0 14px; border-bottom: 1px solid #eef1f5; flex-shrink: 0; }
  .curve-pop-title { font-size: 15px; font-weight: 600; color: #2563EB; font-family: monospace; flex-shrink: 0; }
  .cl-legend { flex: 1; display: flex; align-items: center; justify-content: center; }
  .cl-dot { width: 8px; height: 8px; border-radius: 50%; background: #2563EB; margin-right: 6px; flex-shrink: 0; }
  .cl-text { font-size: 13px; color: #475569; }
  .curve-pop-close { font-size: 13px; color: #94a3b8; padding: 6px 0 6px 12px; flex-shrink: 0; }
  .curve-pop-body { padding: 8px 12px 6px; flex-shrink: 0; }
  .curve-pop-canvas { display: block; }
  .curve-pop-foot { padding: 6px 14px 10px; border-top: 1px solid #eef1f5; flex-shrink: 0; }
  .foot-line { display: block; font-size: 13px; color: #475569; line-height: 1.7; }
  .foot-tip { display: block; font-size: 12px; color: #94a3b8; line-height: 1.5; }
  .curve-pop-loading { flex: 1; display: flex; align-items: center; justify-content: center; padding: 20px; text-align: center; font-size: 14px; color: #94a3b8; }

  /* 点选参数弹窗（横屏：同 popRect 内联尺寸，panel 旋转 90°） */
  .detail-mask { position: fixed; left: 0; top: 0; right: 0; bottom: 0; background: rgba(15, 23, 42, 0.62); z-index: 1000; }
  .detail-rot-wrap { position: absolute; overflow: hidden; border-radius: 16px; background: #fff; box-shadow: 0 12px 40px rgba(0, 0, 0, 0.3); }
  .detail-panel { position: absolute; transform: rotate(90deg); transform-origin: 0 0; display: flex; flex-direction: column; }
  .detail-head { height: 44px; box-sizing: border-box; display: flex; align-items: center; justify-content: space-between; padding: 0 14px; border-bottom: 1px solid #eef1f5; flex-shrink: 0; }
  .detail-head-left { display: flex; align-items: center; min-width: 0; }
  .detail-title { font-size: 14px; font-weight: 600; color: #2563EB; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .detail-time { margin-left: 12px; font-size: 12px; font-weight: 600; color: #64748b; white-space: nowrap; flex-shrink: 0; }
  .detail-close { font-size: 13px; color: #94a3b8; padding: 6px 0 6px 12px; flex-shrink: 0; }

  /* 单线拓扑图 */
  .topo-body { flex: 1; display: flex; flex-direction: column; overflow: hidden; padding: 12px 14px 10px; }
  .topo-scroll { flex: 1; width: 100%; min-height: 0; }
  .topo-chain { display: flex; align-items: flex-start; width: 100%; }
  .topo-chain.topo-dense { min-width: 100%; }
  .topo-node { flex: 1; min-width: 0; display: flex; flex-direction: column; align-items: center; }
  .topo-label { height: 20px; line-height: 20px; font-size: 11px; color: #334155; max-width: 100%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; text-align: center; font-family: monospace; }
  .topo-mid { display: flex; align-items: center; width: 100%; }
  .topo-line { flex: 1; height: 2px; background: #2563EB; }
  .topo-line-hide { background: transparent; }
  .topo-circle { width: 40px; height: 40px; line-height: 40px; border-radius: 50%; background: #2563EB; color: #fff; font-size: 12px; font-weight: 600; text-align: center; flex-shrink: 0; }
  .topo-dense .topo-circle { width: 32px; height: 32px; line-height: 32px; font-size: 10px; }
  .topo-cco-box { border-radius: 8px; width: 44px; background: #1e3a8a; }
  .topo-current { border: 3px solid #f59e0b; }
  .topo-rates { margin-top: 4px; display: flex; flex-direction: column; align-items: center; }
  .tr-line { display: block; font-size: 11px; color: #475569; line-height: 1.5; }
  .topo-foot { flex-shrink: 0; margin-top: 8px; padding-top: 8px; border-top: 1px solid #eef1f5; }
  .weak-line { display: block; font-size: 12px; color: #e74c3c; font-weight: 600; }
  .weak-none { color: #94a3b8; font-weight: normal; }

  /* 抓包日志 */
  .btn-clear { background: #fff; color: #64748b; border: 2rpx solid #e2e8f0; box-sizing: border-box; line-height: 76rpx; }
  .packet-list-scroll { height: 600rpx; margin-top: 16rpx; }
  .packet-empty { padding: 60rpx 0; text-align: center; font-size: 26rpx; color: #bdc3c7; }
  .packet-item { padding: 14rpx 12rpx; border-bottom: 1rpx solid #eee; }
  .packet-header { display: flex; align-items: center; gap: 12rpx; margin-bottom: 6rpx; }
  .p-seq { font-size: 22rpx; color: #999; min-width: 50rpx; }
  .p-dir { font-size: 22rpx; font-weight: bold; padding: 2rpx 12rpx; border-radius: 8rpx; }
  .dir-tx { color: #2563EB; background: #eaf1ff; }
  .dir-rx { color: #2ecc71; background: #e8f8f0; }
  .p-fc { font-size: 20rpx; color: #fff; background: #8e44ad; padding: 2rpx 10rpx; border-radius: 6rpx; }
  .p-time { font-size: 20rpx; color: #999; margin-left: auto; }
  .p-hex { display: block; font-size: 20rpx; font-family: monospace; color: #555; word-break: break-all; line-height: 1.6; }
</style>
