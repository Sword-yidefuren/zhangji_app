<template>
  <view class="container">
    <!-- 状态栏占位（对齐调试宝原生导航栏高度） -->
    <view class="status-bar" :style="{height: (statusBarHeight + 44) + 'px'}"></view>

    <!-- 顶部导航栏 -->
    <view class="top-bar">
      <view class="back-btn"><nav-back /></view>
      <text class="title">电表搜表</text>
    </view>

    <scroll-view class="main-content" scroll-y="true">
      <view class="page-content">

        <!-- ===== CCO 状态（搜表注册依赖掌机作为 CCO，非 CCO 设备掌机不会响应 0x6D） ===== -->
        <view v-if="ccoStatus !== 'ready'" class="cco-banner" :class="ccoStatus === 'failed' ? 'cco-failed' : 'cco-wait'">
          <text class="cco-banner-text">{{ ccoStatusText || '正在检测 CCO...' }}</text>
        </view>

        <!-- ===== 统计条（始终显示，三个数量由 0x6D 05 上行同步带回） ===== -->
        <view class="stats-bar">
          <view class="stat-item">
            <text class="stat-value">{{ displayBaseline > 0 ? displayBaseline : '--' }}</text>
            <text class="stat-label">原档(台)</text>
          </view>
          <view class="stat-divider"></view>
          <view class="stat-item">
            <text class="stat-value">{{ registeredCount > 0 ? registeredCount : '--' }}</text>
            <text class="stat-label">本次注册(台)</text>
          </view>
          <view class="stat-divider"></view>
          <view class="stat-item">
            <text class="stat-value" :class="{ 'stat-zero': newCount === 0 }">{{ newCount > 0 ? newCount : '--' }}</text>
            <text class="stat-label">新表号(台)</text>
          </view>
        </view>

        <!-- ===== 步骤一：读原档案地址 ===== -->
        <view class="card">
          <view class="card-title">
            <text class="step-badge">1</text>
            <text class="card-title-text">读原档案地址</text>
          </view>
          <button
            class="btn-primary"
            :disabled="step1Busy"
            @click="doReadBaseline"
          >{{ step1Busy ? '读取中...' : '读取原档案' }}</button>
          <view v-if="step1Busy" class="loading-row">
            <view class="loading-spinner"></view>
            <text class="loading-text">正在读取原档案，请稍候…</text>
          </view>
          <text class="status-text muted" v-if="baselineMeters.length > 0">已读出 {{ baselineMeters.length }} 台表号</text>
        </view>

        <!-- ===== 步骤二：启动搜表注册 ===== -->
        <view class="card">
          <view class="card-title">
            <text class="step-badge">2</text>
            <text class="card-title-text">启动搜表注册</text>
          </view>
          <button
            class="btn-primary"
            :disabled="step2Busy || isLocked"
            @click="doStartRegister"
          >{{ step2Busy ? '注册中...' : '启动搜表注册' }}</button>
          <text class="status-text" v-if="regStatus">{{ regStatus }}</text>
          <text class="status-text muted" v-if="step2Busy">已清空档案并启动注册，10 秒后连发两次周期搜表…</text>
        </view>

        <!-- ===== 步骤三：读新表表号 ===== -->
        <view class="card">
          <view class="card-title">
            <text class="step-badge">3</text>
            <text class="card-title-text">读新表表号</text>
            <view class="title-right">
              <text class="total-info" v-if="newMeters.length > 0">共 {{ newMeters.length }} 台</text>
              <button class="btn-export" v-if="newMeters.length > 0" @click="exportExcel">导出Excel</button>
            </view>
          </view>
          <button
            class="btn-primary"
            :disabled="step3Busy || isLocked"
            @click="doQueryNew"
          >{{ step3Busy ? '读取中...' : '读取新表表号' }}</button>

          <!-- 通信中指示（避免界面空白让人误判） -->
          <view v-if="step3Busy" class="loading-row">
            <view class="loading-spinner"></view>
            <text class="loading-text">正在读取新表… {{ newMeters.length > 0 ? '已读 ' + newMeters.length + ' / ' + (newCount || '?') + ' 台' : '等待设备回包…' }}</text>
          </view>
          <text class="status-text muted" v-if="!step3Busy && newCount > 0 && newMeters.length >= newCount">读取完成，共 {{ newMeters.length }} 台新表</text>
          <text class="status-text empty" v-if="!step3Busy && step3Done && newMeters.length === 0">未发现新注册电表（请确认已完成第 2 步）</text>

          <!-- 新表列表 -->
          <view v-if="newMeters.length > 0" class="meter-table">
            <view class="meter-table-header">
              <text class="th th-idx">序号</text>
              <text class="th th-addr">表号</text>
              <text class="th th-proto">协议</text>
            </view>
            <view
              v-for="(m, i) in newMeters"
              :key="m.addr + '-' + i"
              class="meter-table-row"
              :class="{ 'row-alt': i % 2 === 1 }"
            >
              <text class="td td-idx">{{ i + 1 }}</text>
              <text class="td td-addr" selectable="true">{{ m.addr }}</text>
              <text class="td td-proto">{{ m.protoText }}</text>
            </view>
          </view>
        </view>

        <!-- ===== 辅助操作 ===== -->
        <view class="card">
          <view class="card-title">
            <text class="card-title-text">辅助操作</text>
          </view>
          <view class="aux-btns">
            <button class="btn-aux btn-warn" :disabled="isLocked" @click="doInitClear">清空所有档案</button>
            <button class="btn-aux btn-danger" :disabled="isLocked" @click="doTerminateReg">停止自动注册</button>
          </view>
        </view>

        <!-- ===== 抓包日志（复用公共组件） ===== -->
        <packet-log :manager="$bluetoothManager" />
      </view>
    </scroll-view>
  </view>
</template>

<script>
  import authCheck from '@/common/app-mixin.js';
  import PacketLog from '@/components/packet-log.vue';
  import XLSX from '@/common/xlsx.mini.js';
  import { exportTextToFileSync } from '@/common/log-export.js';
  import {
    buildReadBaseline,
    buildClearAndRegister,
    buildPeriodicScan,
    buildStop,
    buildQueryNew,
    buildQueryBaseline,
    buildInitClear,
    parse0x6D,
  } from '@/common/meter-search-protocol.js';

  export default {
    components: { PacketLog },
    mixins: [authCheck],
    data() {
      return {
        // 步骤一：原档案
        step1Busy: false,
        readingLocked: false,   // 读档期间锁定其他按钮（读档完成解锁）
        _readTimeout: null,     // 读档兜底超时定时器
        baselineTotal: 0,      // 原档数量（0x6D 08 基线总数）
        baselineMeters: [],

        // 步骤二：搜表注册
        step2Busy: false,
        regStatus: '',
        _regTimer: null,

        // 步骤三：新表（0x6D 05 上行带回三个数量）
        step3Busy: false,
        step3Done: false,      // 是否已完成一次读取（用于空态提示）
        baselineCount: 0,      // 原有档案数（0x6D 05 头部）
        registeredCount: 0,    // 注册进来数（0x6D 05 头部）
        newCount: 0,           // 新增数（0x6D 05 头部）
        newMeters: [],         // 新表列表
        _querySeq: 0,          // 分页拉取游标（已累计条数）
        _step3Timeout: null,   // 读取超时兜底定时器

        // CCO 检测：0x6D 搜表注册依赖掌机为 CCO 角色，非 CCO 设备掌机不响应
        ccoStatus: 'idle',     // idle / detecting / querying / ready / failed
        ccoStatusText: '',
        _ccoPollTimer: null,
        _ccoTimeout: null,

        statusBarHeight: 0,
      };
    },

    _globalBleHandler: null,

    computed: {
      // 原档数量：优先用 0x6D 05 带回的 baselineCount，其次用 0x6D 08 的 baselineTotal
      displayBaseline() {
        return this.baselineCount > 0 ? this.baselineCount : this.baselineTotal;
      },
      // 读档期间锁定其他按钮
      isLocked() {
        return this.readingLocked;
      },
    },

    onLoad() {
      try {
        this.statusBarHeight = uni.getSystemInfoSync().statusBarHeight || 20;
      } catch (e) {
        this.statusBarHeight = 20;
      }
      // 防重复绑定：先卸载再注册
      if (this._globalBleHandler) {
        uni.$off('GLOBAL_BLE_DATA_RECEIVED', this._globalBleHandler);
      }
      this._globalBleHandler = (res) => {
        this._handleBleFrame(res);
        // 喂给 BM 实例，确保抓包日志有 RECV 条目
        const bm = this.$bluetoothManager;
        if (bm && typeof bm.processReceivedValue === 'function') {
          bm.processReceivedValue(res.value, res.deviceId);
        }
      };
      uni.$on('GLOBAL_BLE_DATA_RECEIVED', this._globalBleHandler);
      this.startCcoDetection();
    },

    onUnload() {
      if (this._regTimer) {
        clearTimeout(this._regTimer);
        this._regTimer = null;
      }
      if (this._step3Timeout) {
        clearTimeout(this._step3Timeout);
        this._step3Timeout = null;
      }
      if (this._readTimeout) {
        clearTimeout(this._readTimeout);
        this._readTimeout = null;
      }
      if (this._globalBleHandler) {
        uni.$off('GLOBAL_BLE_DATA_RECEIVED', this._globalBleHandler);
      }
      this.stopCcoDetection();
    },

    methods: {
      goBack() { uni.navigateBack(); },

      checkConnection() {
        const bm = this.$bluetoothManager;
        if (!bm || !bm.getConnectionStatus().isConnected) {
          uni.showToast({ title: '请先连接蓝牙', icon: 'none' });
          return false;
        }
        return true;
      },

      getDeviceId() {
        return this.$bluetoothManager?.getConnectionStatus().connectedDevice;
      },

      // 组帧 → hex 字符串（含 CS）→ 发送
      async sendFrame(frameBytes) {
        const bm = this.$bluetoothManager;
        const did = this.getDeviceId();
        if (this.ccoStatus !== 'ready') {
          uni.showToast({ title: this.ccoStatusText || 'CCO 未就绪，搜表注册不可用', icon: 'none', duration: 2500 });
          return false;
        }
        if (!bm) {
          uni.showToast({ title: '蓝牙引擎未就绪，请退出重进本页', icon: 'none', duration: 2500 });
          return false;
        }
        if (!did) {
          uni.showToast({ title: '未取到掌机地址，请断开重连', icon: 'none', duration: 2500 });
          return false;
        }
        try {
          // buildV2Frame 返回的帧已含 CS，这里不能再追加，否则掌机按错误帧长校验直接丢弃
          const hex = frameBytes.map(b => b.toString(16).padStart(2, '0')).join(' ').toUpperCase();
          await bm.sendCommandToDevice(did, hex);
          return true;
        } catch (e) {
          const msg = (e && (e.errMsg || e.message)) || String(e);
          uni.showToast({ title: '指令发送失败：' + msg, icon: 'none', duration: 3000 });
          return false;
        }
      },

      // ==================== 步骤一：读原档案 ====================
      async doReadBaseline() {
        if (!this.checkConnection()) return;
        if (this.readingLocked) return; // 已在读档中，防重复触发
        this.step1Busy = true;
        this.readingLocked = true;      // 锁定其他按钮
        this.baselineTotal = 0;
        this.baselineMeters = [];
        // 先 0x01 读档存基线
        if (!await this.sendFrame(buildReadBaseline())) { this._unlockRead(); return; }
        // 再 0x08 查基线清单（收到基线回包即视为读档完成）
        if (!await this.sendFrame(buildQueryBaseline())) { this._unlockRead(); return; }
        // 兜底：若下位机不回包，10 秒后强制解锁，避免永久锁死
        if (this._readTimeout) clearTimeout(this._readTimeout);
        this._readTimeout = setTimeout(() => {
          this._unlockRead();
        }, 10000);
      },

      // 解锁读档锁定（读档完成 / 超时统一走这里）
      _unlockRead() {
        this.readingLocked = false;
        this.step1Busy = false;
        if (this._readTimeout) {
          clearTimeout(this._readTimeout);
          this._readTimeout = null;
        }
      },

      // ==================== 步骤二：启动搜表注册 ====================
      async doStartRegister() {
        if (!this.checkConnection()) return;
        this.step2Busy = true;
        this.regStatus = '已下发清空档案 + 启动注册…';
        // 先 0x02 清空 + 主动注册
        if (!await this.sendFrame(buildClearAndRegister())) {
          this.step2Busy = false;
          this.regStatus = '指令发送失败，未改动掌机档案';
          return;
        }
        // 10 秒后连发两次 0x03 启动周期搜表（间隔 2 秒，确保下位机可靠收到）
        this._regTimer = setTimeout(async () => {
          this.regStatus = '已启动周期搜表，等待电表注册…';
          await this.sendFrame(buildPeriodicScan());
          // 2 秒后补发第二次 0x03，发完即停
          this._regTimer = setTimeout(async () => {
            await this.sendFrame(buildPeriodicScan());
            this.step2Busy = false;
            this.regStatus = '搜表已启动，可执行第 3 步读取新表';
          }, 2000);
        }, 10000);
      },

      // ==================== 步骤三：读新表表号 ====================
      async doQueryNew() {
        if (!this.checkConnection()) return;
        this.step3Busy = true;
        this.step3Done = false;
        this.baselineCount = 0;
        this.registeredCount = 0;
        this.newCount = 0;
        this.newMeters = [];
        this._querySeq = 0;
        // 缺省格式从序号 0 开始
        if (!await this.sendFrame(buildQueryNew(null))) {
          this.step3Busy = false;
          this.step3Done = true;
          return;
        }
        // 兜底：若下位机迟迟不回包，8 秒后复位，避免一直转圈
        if (this._step3Timeout) clearTimeout(this._step3Timeout);
        this._step3Timeout = setTimeout(() => {
          if (this.step3Busy) {
            this.step3Busy = false;
            this.step3Done = true;
            if (this.newMeters.length === 0) {
              uni.showToast({ title: '未收到回包，请检查连接', icon: 'none' });
            }
          }
        }, 8000);
      },

      // 继续分页拉取（带起始序号 = 已累计条数）
      async _queryNewPage(startIndex) {
        await this.sendFrame(buildQueryNew(startIndex));
      },

    // ==================== 接收帧解析 ====================
    _handleBleFrame(res) {
      const hexStr = (res.hexString || '').replace(/\s/g, '').toUpperCase();
      if (!hexStr.startsWith('AA')) return;

      const bytes = [];
      for (let i = 0; i < hexStr.length; i += 2) bytes.push(parseInt(hexStr.substr(i, 2), 16));
      if (bytes.length < 6) return;

      const funcCode = bytes[2];
      const dataLen = (bytes[3] << 8) | bytes[4];
      const data = bytes.slice(5, 5 + dataLen);

      if (funcCode === 0x63) { this.handle63Response(data); return; }
      if (funcCode === 0x64) { this.handle64Response(data); return; }
      if (funcCode !== 0x6D) return;
      this._handle0x6D(data);
    },

    // ==================== CCO 检测（与移动集中器页同一套 0x63/0x64） ====================
    startCcoDetection() {
      this.stopCcoDetection();
      const bm = this.$bluetoothManager;
      if (!bm || !bm.getConnectionStatus().isConnected) {
        this.ccoStatus = 'failed';
        this.ccoStatusText = '请先连接掌机';
        return;
      }
      this.ccoStatus = 'detecting';
      this.ccoStatusText = '正在检测 CCO...';
      this._sendRaw([0x55, 0x00, 0x63, 0x00, 0x01, 0x00]);
      // 兜底：掌机不回 0x63/0x64 时 8 秒后给出结论，避免一直卡在检测中
      this._ccoTimeout = setTimeout(() => {
        if (this.ccoStatus === 'detecting' || this.ccoStatus === 'querying') {
          this.stopCcoDetection();
          this.ccoStatus = 'failed';
          this.ccoStatusText = 'CCO 检测无响应，请确认掌机已连接后重进本页';
        }
      }, 8000);
    },

    stopCcoDetection() {
      if (this._ccoPollTimer) { clearInterval(this._ccoPollTimer); this._ccoPollTimer = null; }
      if (this._ccoTimeout) { clearTimeout(this._ccoTimeout); this._ccoTimeout = null; }
    },

    // 发送不含 CS 的帧（CCO 检测帧都是 6 字节，由这里补 CS）
    _sendRaw(bytes) {
      const bm = this.$bluetoothManager;
      const did = this.getDeviceId();
      if (!bm || !did) return;
      try {
        const cs = bm.calculateChecksum(bytes);
        const hex = [...bytes, cs].map(b => b.toString(16).padStart(2, '0')).join(' ').toUpperCase();
        bm.sendCommandToDevice(did, hex);
      } catch (e) {}
    },

    handle63Response(data) {
      if (!data || data.length < 1) return;
      if (data[0] !== 0x00) return;
      this.ccoStatus = 'querying';
      this.ccoStatusText = '正在查询 CCO 结果...';
      if (this._ccoPollTimer) return;
      this._ccoPollTimer = setInterval(() => this._sendRaw([0x55, 0x00, 0x64, 0x00, 0x01, 0x00]), 1000);
    },

    handle64Response(data) {
      if (!data || data.length < 3) return;
      if (data[0] !== 0x01) return;   // 数据无效，继续轮询
      this.stopCcoDetection();
      if (data[1] !== 0x01) {
        this.ccoStatus = 'failed';
        this.ccoStatusText = '非 CCO 设备，搜表注册不可用（抄表、0x22 载波搜表不受影响）';
        return;
      }
      this.ccoStatus = 'ready';
      this.ccoStatusText = 'CCO 已就绪';
    },

      _handle0x6D(data) {
        const r = parse0x6D(data);
        if (!r.ok) return;

        // 基线清单（0x04）→ 步骤一（收到即视为读档完成，解锁）
        if (data[0] === 0x04) {
          this.baselineTotal = r.total;
          if (r.meters && r.meters.length > 0) {
            // 分页累加去重
            const map = new Map(this.baselineMeters.map(m => [m.addr, m]));
            r.meters.forEach(m => { if (!map.has(m.addr)) map.set(m.addr, m); });
            this.baselineMeters = [...map.values()];
          }
          // 读档完成 → 解锁其他按钮
          this._unlockRead();
          if (r.total > 0) uni.showToast({ title: `原档案 ${r.total} 台`, icon: 'none' });
          return;
        }

        // 新表数据批（0x01）→ 步骤三（带回三个数量）
        if (data[0] === 0x01) {
          // 三个数量同步更新（原档总数 / 本次注册数 / 新表数量）
          if (r.baselineCount != null) this.baselineCount = r.baselineCount;
          if (r.registeredCount != null) this.registeredCount = r.registeredCount;
          if (r.newCount != null) this.newCount = r.newCount;
          if (r.meters && r.meters.length > 0) {
            const map = new Map(this.newMeters.map(m => [m.addr, m]));
            r.meters.forEach(m => { if (!map.has(m.addr)) map.set(m.addr, m); });
            this.newMeters = [...map.values()];
          }
          // 尚未读满 → 累加起始序号继续拉（分页，以新增数为总数）
          if (this.newCount > 0 && this.newMeters.length < this.newCount) {
            this._querySeq = this.newMeters.length;
            this._queryNewPage(this._querySeq);
            return;
          }
          // 读满或本就没有新表 → 结束
          this._finishStep3();
          return;
        }

        // 汇总（0x02）→ 完成，刷新总数
        if (data[0] === 0x02) {
          if (r.total != null) this.newCount = r.total;
          this._finishStep3();
          if (r.status === 0x03) uni.showToast({ title: `搜表完成，新增 ${r.total} 台`, icon: 'none' });
          return;
        }

        // 状态（0x03）→ 展示状态文案（带新增数）
        if (data[0] === 0x03) {
          this.regStatus = r.statusText;
          if (r.total != null) this.newCount = r.total;
          if (r.status === 0x03) this.step2Busy = false;
          return;
        }
      },

      // 结束步骤三：复位 busy、标记 done、清空兜底定时器
      _finishStep3() {
        this.step3Busy = false;
        this.step3Done = true;
        if (this._step3Timeout) {
          clearTimeout(this._step3Timeout);
          this._step3Timeout = null;
        }
        if (this.newMeters.length > 0) {
          uni.showToast({ title: `已读 ${this.newMeters.length} 台新表`, icon: 'none' });
        }
      },

      // ==================== 辅助操作 ====================

      // 清空所有档案 0x6D 06（基线 + 新表 + CCO 白名单，含注册进来的数据）
      async doInitClear() {
        if (!this.checkConnection()) return;
        // 二次确认，避免误清
        uni.showModal({
          title: '清空所有档案',
          content: '确定要清空所有档案吗？将清除基线（旧档案）、新表及 CCO 白名单（含已注册进来的数据），且不可恢复。',
          confirmText: '清空',
          confirmColor: '#e74c3c',
          success: async (res) => {
            if (!res.confirm) return;
            await this.sendFrame(buildInitClear());
            // 清空本地所有档案展示
            this.baselineTotal = 0;
            this.baselineMeters = [];
            this.baselineCount = 0;
            this.registeredCount = 0;
            this.newCount = 0;
            this.newMeters = [];
            uni.showToast({ title: '已下发清空所有档案指令', icon: 'none' });
          },
        });
      },

      // 停止自动注册 0x6D 04（停止搜表/注册）
      async doTerminateReg() {
        if (!this.checkConnection()) return;
        await this.sendFrame(buildStop());
        this.step2Busy = false;
        this.regStatus = '已停止自动注册';
        uni.showToast({ title: '已下发停止注册指令', icon: 'none' });
      },

      // ==================== Excel 导出 ====================
      exportExcel() {
        if (this.newMeters.length === 0) {
          uni.showToast({ title: '暂无新表可导出', icon: 'none' });
          return;
        }
        const buf = this._buildXlsx(this.newMeters);
        if (!buf) { uni.showToast({ title: '导出失败', icon: 'none' }); return; }
        exportTextToFileSync(buf, null, {
          baseName: '搜表新表',
          ext: 'xlsx',
          failText: '导出失败',
        });
      },

      _buildXlsx(meters) {
        try {
          const header = ['序号', '表号', '协议类型'];
          const aoa = [header].concat(meters.map((m, i) => [i + 1, String(m.addr || ''), String(m.protoText || '')]));
          const wb = XLSX.utils.book_new();
          const ws = XLSX.utils.aoa_to_sheet(aoa);
          ws['!cols'] = [{ wch: 8 }, { wch: 16 }, { wch: 14 }];
          XLSX.utils.book_append_sheet(wb, ws, '搜表新表');
          const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
          if (out instanceof ArrayBuffer) return out;
          if (out && out.buffer) return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength);
          return new Uint8Array(out).buffer;
        } catch (e) {
          console.error('[搜表] 生成 xlsx 失败', e);
          uni.showToast({ title: '生成失败', icon: 'none' });
          return null;
        }
      },
    },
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
    height: 0;         /* 关键：flex 子项显式高度，让 scroll-view 内容超长时可滚动 */
    overflow: hidden;
  }
  .page-content {
    padding: 20rpx;
    padding-bottom: 40rpx;
  }

  .card {
    background: #fff;
    border-radius: 16rpx;
    padding: 20rpx;
    margin-bottom: 20rpx;
    box-shadow: 0 2rpx 8rpx rgba(0, 0, 0, 0.04);
  }

  /* ===== 三合一统计条 ===== */
  .cco-banner {
    padding: 18rpx 20rpx;
    border-radius: 12rpx;
    margin-bottom: 20rpx;
  }
  .cco-banner-text {
    font-size: 24rpx;
    line-height: 1.5;
  }
  .cco-banner.cco-wait {
    background: #FEF3C7;
    color: #92400E;
  }
  .cco-banner.cco-failed {
    background: #FEE2E2;
    color: #991B1B;
  }
  .stats-bar {
    display: flex;
    align-items: center;
    background: linear-gradient(135deg, #2563EB 0%, #1D4ED8 100%);
    border-radius: 16rpx;
    padding: 24rpx 16rpx;
    margin-bottom: 20rpx;
    box-shadow: 0 4rpx 12rpx rgba(37, 99, 235, 0.25);
  }
  .stat-item {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
  }
  .stat-value {
    font-size: 44rpx;
    font-weight: bold;
    color: #ffffff;
    line-height: 1.1;
    font-variant-numeric: tabular-nums;
  }
  .stat-value.stat-zero {
    color: rgba(255, 255, 255, 0.6);
  }
  .stat-label {
    font-size: 20rpx;
    color: rgba(255, 255, 255, 0.85);
    margin-top: 6rpx;
  }
  .stat-divider {
    width: 1rpx;
    height: 56rpx;
    background: rgba(255, 255, 255, 0.3);
    flex-shrink: 0;
  }

  /* ===== 通信中加载指示 ===== */
  .loading-row {
    display: flex;
    align-items: center;
    justify-content: center;
    margin-top: 16rpx;
    gap: 12rpx;
  }
  .loading-spinner {
    width: 28rpx;
    height: 28rpx;
    border: 4rpx solid rgba(37, 99, 235, 0.2);
    border-top-color: #2563EB;
    border-radius: 50%;
    animation: spin 0.8s linear infinite;
  }
  @keyframes spin {
    to { transform: rotate(360deg); }
  }
  .loading-text {
    font-size: 24rpx;
    color: #2563EB;
  }

  .status-text.empty {
    color: #e67e22;
    font-size: 24rpx;
  }
  .card-title {
    display: flex;
    align-items: center;
    margin-bottom: 20rpx;
  }
  .step-badge {
    width: 40rpx;
    height: 40rpx;
    line-height: 40rpx;
    text-align: center;
    border-radius: 50%;
    background: #2563EB;
    color: #fff;
    font-size: 24rpx;
    font-weight: bold;
    margin-right: 14rpx;
    flex-shrink: 0;
  }
  .card-title-text {
    font-size: 30rpx;
    font-weight: 600;
    color: #2c3e50;
  }
  .title-right {
    margin-left: auto;
    display: flex;
    align-items: center;
    gap: 12rpx;
  }
  .total-info {
    font-size: 22rpx;
    color: #888;
  }
  .btn-export {
    height: 44rpx;
    line-height: 44rpx;
    padding: 0 16rpx;
    font-size: 20rpx;
    border-radius: 8rpx;
    border: 1rpx solid #2563EB;
    color: #2563EB;
    background: #fff;
  }

  .btn-primary {
    width: 100%;
    height: 88rpx;
    line-height: 88rpx;
    font-size: 32rpx;
    font-weight: 600;
    background: linear-gradient(135deg, #2563EB, #1D4ED8);
    color: #fff;
    border: none;
    border-radius: 12rpx;
  }
  .btn-primary[disabled] {
    background: linear-gradient(135deg, #95a5a6, #7f8c8d);
    color: #fff;
  }

  /* ===== 辅助操作按钮 ===== */
  .aux-btns {
    display: flex;
    gap: 20rpx;
  }
  .btn-aux {
    flex: 1;
    height: 80rpx;
    line-height: 80rpx;
    font-size: 28rpx;
    font-weight: 500;
    border-radius: 12rpx;
    border: none;
  }
  .btn-warn {
    background: #fff;
    color: #e67e22;
    border: 2rpx solid #e67e22;
  }
  .btn-danger {
    background: #fff;
    color: #e74c3c;
    border: 2rpx solid #e74c3c;
  }
  .btn-aux[disabled] {
    opacity: 0.4;
    color: #bbb;
    border-color: #ddd;
  }

  .status-text {
    display: block;
    text-align: center;
    margin-top: 16rpx;
    font-size: 26rpx;
    color: #2ecc71;
  }
  .status-text.muted {
    color: #999;
    font-size: 22rpx;
  }

  /* 新表列表 */
  .meter-table {
    margin-top: 20rpx;
    overflow: hidden;
    border-radius: 8rpx;
  }
  .meter-table-header {
    display: flex;
    padding: 12rpx 8rpx;
    background: #f0f2f5;
    font-size: 22rpx;
    font-weight: bold;
    color: #555;
  }
  .meter-table-row {
    display: flex;
    padding: 12rpx 8rpx;
    border-bottom: 1rpx solid #f0f0f0;
    font-size: 22rpx;
    align-items: center;
  }
  .meter-table-row:last-child { border-bottom: none; }
  .row-alt { background: #fafbfc; }
  .th-idx, .td-idx { flex: 0 0 80rpx; text-align: center; }
  .th-addr, .td-addr { flex: 1; text-align: left; font-family: monospace; }
  .th-proto, .td-proto { flex: 0 0 180rpx; text-align: center; }
  .td-addr { color: #2563EB; }
  .td-proto { color: #555; }
</style>
