<template>
  <view class="card">
    <view class="card-title" style="margin-bottom: 0">
      <text class="card-title-text">{{ title }}</text>
      <view class="log-header-right">
        <view class="filter-toggle" v-if="showFilter" @click="toggleAAFilter">
          <view class="filter-checkbox" :class="{ 'filter-checked': filterAAEnabled }">
            <text v-if="filterAAEnabled" class="filter-checkmark">✓</text>
          </view>
          <text class="filter-label">数据过滤</text>
        </view>
        <text class="log-count">{{ packetLogCount }}条</text>
        <text v-if="collapsible" class="log-toggle-btn" @click="toggleCollapsed">
          {{ collapsed ? '展开' : '收起' }}
        </text>
      </view>
    </view>

    <!-- 可折叠模式下收起时不渲染正文（同时也就不做数组克隆，见 syncPacketLog） -->
    <view v-if="!collapsible || !collapsed">
      <view class="log-toolbar">
        <text class="toolbar-btn" @click="copyPacketLog">复制文本</text>
        <text class="toolbar-btn" @click="exportPacketLogJSON">导出JSON</text>
        <text class="toolbar-btn" @click="exportPacketLogFile">转发文件</text>
        <text class="toolbar-btn" @click="uploadToCloud">上传云端</text>
        <text class="toolbar-btn" @click="clearPacketLog">清空</text>
      </view>

      <scroll-view class="log-scroll" scroll-y="true" :scroll-top="logScrollTop" :style="{ height: height }">
        <view v-if="packetLogList.length === 0" class="log-empty">
          <text class="log-empty-text">暂无抓包数据，操作后自动记录</text>
        </view>
        <view
          v-for="(entry, index) in packetLogList"
          :key="entry.id"
          class="log-entry"
          :class="entry.direction === 'SEND' ? 'log-send' : 'log-recv'"
        >
          <view class="log-entry-header">
            <text class="log-direction">{{ entry.direction === 'SEND' ? '→ 发送' : '← 接收' }}</text>
            <text class="log-func" v-if="entry.funcDesc">{{ entry.funcDesc }}</text>
            <text class="log-time">{{ entry.time }}</text>
          </view>
          <text class="log-data" selectable="true">{{ entry.data }}</text>
        </view>
      </scroll-view>
    </view>
  </view>
</template>

<script>
  // 抓包日志公共组件（从 carrier-detect.vue 提取，供多个页面复用）
  // 通过 manager prop 传入蓝牙引擎实例（页面自身 $bluetoothManager），
  // 组件只订阅 packetLogUpdate 事件并渲染，日志采集逻辑在 bluetooth-manager.js 内。
  //
  // ⚠️ 复制 / 导出 / 转发一律走 common/log-export.js，本组件【不要】自己实现这几段逻辑：
  //    - 复制文本：超长按「整条」边界截断 → 提示「已复制前 N 条」；复制失败自动腰斩重试
  //    - 导出JSON：JSON 截断会变成非法结构，所以复制失败时直接改走「生成文件」
  //    - 转发文件：写 txt + wx.shareFileMessage 原生转发面板，失败回落剪贴板
  //    文本格式统一由 bm.buildPacketLogExport() 提供（其内部也收口到 formatLogEntries）。
  import {
    copyEntriesSmart,
    copyTextSmart,
    exportTextToFile
  } from '@/common/log-export.js';
  import { uploadEvent } from '@/common/event-report.js';

  export default {
    name: 'PacketLog',
    props: {
      manager: { type: Object, default: null },
      height: { type: String, default: '500rpx' },
      // 卡片标题（network.vue / param-config.vue 等处沿用各自的叫法）
      title: { type: String, default: '抓包日志' },
      // 是否自带「展开/收起」：true 时默认按 defaultCollapsed 决定初始状态
      collapsible: { type: Boolean, default: false },
      // 可折叠模式下的初始状态（true=初始收起）。param-config.vue 原来是默认展开的，传 false 保持原样
      defaultCollapsed: { type: Boolean, default: true },
      // 是否显示「数据过滤」勾选框。⚠️ 页面若没有自己的 AA 过滤逻辑，
      // 且解析不依赖引擎的 aaFilterEnabled，就别让它显示（避免误关过滤影响拼帧）
      showFilter: { type: Boolean, default: true }
    },
    data() {
      return {
        packetLogList: [],
        packetLogCount: 0,
        logScrollTop: 0,
        filterAAEnabled: true,
        collapsed: this.defaultCollapsed,
        _packetLogUpdateHandler: null
      };
    },
    mounted() {
      const bm = this.manager;
      if (bm) {
        this._packetLogUpdateHandler = () => { this.syncPacketLog(); };
        bm.on('packetLogUpdate', this._packetLogUpdateHandler);
        this.syncPacketLog();
      }
    },
    beforeUnmount() {
      const bm = this.manager;
      if (bm && this._packetLogUpdateHandler) {
        bm.off('packetLogUpdate', this._packetLogUpdateHandler);
      }
    },
    methods: {
      syncPacketLog() {
        const bm = this.manager;
        if (!bm) return;
        const list = (typeof bm.getPacketLog === 'function' && bm.getPacketLog()) || [];
        this.packetLogCount = list.length;
        // 收起状态下只需要条数：不做整份数组克隆，避免每个蓝牙包都白拷一次大数组
        if (this.collapsible && this.collapsed) return;
        this.packetLogList = [...list];
        this.$nextTick(() => { this.logScrollTop = 99999; });
      },

      toggleCollapsed() {
        this.collapsed = !this.collapsed;
        if (this.collapsed) return;
        // 先归零再置底：:scroll-top 绑定值不变时不会重新生效
        this.logScrollTop = 0;
        this.syncPacketLog();
      },

      // 统一的「拿到导出文本」入口：优先用引擎整理的格式，避免格式写两遍
      _buildExport(maxChars) {
        const bm = this.manager;
        if (!bm) return null;
        if (typeof bm.buildPacketLogExport === 'function') {
          return bm.buildPacketLogExport(maxChars ? { maxChars: maxChars } : undefined);
        }
        const text = bm.exportPacketLog();
        const total = this.packetLogCount;
        return { text: text, included: total, total: total, truncated: false };
      },

      copyPacketLog() {
        const bm = this.manager;
        if (!bm) return;
        const entries = (typeof bm.getPacketLog === 'function' && bm.getPacketLog()) || [];
        if (entries.length === 0) {
          uni.showToast({ title: '暂无抓包数据', icon: 'none' });
          return;
        }
        // 超长 → 整条截断；复制失败 → 自动腰斩重试；仍失败 → 引导用「转发文件」
        copyEntriesSmart(entries, {
          build: (budget) => this._buildExport(budget),
          successText: '已复制',
          failText: '内容过长无法复制，请点「转发文件」'
        });
      },

      exportPacketLogJSON() {
        const bm = this.manager;
        if (!bm) return;
        if (this.packetLogCount === 0) {
          uni.showToast({ title: '暂无抓包数据', icon: 'none' });
          return;
        }
        const jsonText = bm.exportPacketLogJSON();
        copyTextSmart(jsonText, {
          successText: 'JSON已复制',
          // JSON 不能按条截断（会变成非法结构）→ 复制失败就直接改成生成文件
          onFail: () => {
            exportTextToFile(jsonText, null, {
              mode: 'share',
              baseName: '抓包日志JSON',
              ext: 'txt',
              shareSuccessText: 'JSON 过长，已生成文件并转发',
              previewSuccessText: 'JSON 过长，已生成文件',
              shareFailText: 'JSON 过长，文件已生成，可手动发送',
              clipboardSuccessText: 'JSON 过长，已改为复制文本'
            });
          }
        });
      },

      exportPacketLogFile() {
        const bm = this.manager;
        if (!bm) return;
        if (this.packetLogCount === 0) {
          uni.showToast({ title: '暂无抓包数据', icon: 'none' });
          return;
        }
        const built = this._buildExport(); // 文件路径不截断
        if (!built || !built.text) return;
        exportTextToFile(built.text, null, {
          mode: 'share',
          baseName: '抓包日志',
          ext: 'txt',
          shareSuccessText: '已转发',
          previewSuccessText: '文件已生成',
          shareFailText: '文件已生成，可手动发送',
          clipboardSuccessText: '已复制到剪贴板',
          failText: '导出失败',
          emptyText: '暂无抓包数据'
        });
      },

      // 上传抓包日志到云端（event_service 云函数），供管理员在「云端数据」页查看下载
      uploadToCloud() {
        const bm = this.manager;
        if (!bm) return;
        if (this.packetLogCount === 0) {
          uni.showToast({ title: '暂无抓包数据', icon: 'none' });
          return;
        }
        let built = (typeof bm.buildPacketLogExport === 'function')
          ? bm.buildPacketLogExport()
          : { text: (typeof bm.exportPacketLog === 'function' ? bm.exportPacketLog() : ''), truncated: false };
        let text = (built && built.text) || '';
        let truncated = !!(built && built.truncated);
        // 体积保护：单次云函数调用上限约 1MB，超长按「整条」边界截断
        if (text.length > 300000 && typeof bm.buildPacketLogExport === 'function') {
          const capped = bm.buildPacketLogExport({ maxChars: 300000 });
          text = capped.text;
          truncated = true;
        }

        uni.showLoading({ title: '上传中...', mask: true });
        uploadEvent('packet_log', '抓包日志', text, {
          deviceName: bm.connectedDeviceName || '',
          deviceId: bm.connectedDevice || '',
          logCount: this.packetLogCount,
          truncated
        }).then((res) => {
          uni.hideLoading();
          if (res && res.code === 0) {
            uni.showToast({ title: '已上传云端', icon: 'success' });
          } else {
            uni.showToast({ title: (res && res.message) || '上传失败', icon: 'none' });
          }
        }).catch((e) => {
          uni.hideLoading();
          console.error('[packet-log] 上传云端失败:', e);
          uni.showToast({ title: '上传失败，请检查网络', icon: 'none' });
        });
      },

      clearPacketLog() {
        const bm = this.manager;
        if (!bm) return;
        uni.showModal({
          title: '确认清空',
          content: '确定要清空所有抓包日志吗？',
          success: (res) => {
            if (res.confirm) {
              bm.clearPacketLog();
              this.packetLogList = [];
              this.packetLogCount = 0;
              uni.showToast({ title: '已清空', icon: 'success' });
            }
          }
        });
      },

      toggleAAFilter() {
        this.filterAAEnabled = !this.filterAAEnabled;
        const bm = this.manager;
        if (bm && typeof bm.setAAFilterEnabled === 'function') {
          bm.setAAFilterEnabled(this.filterAAEnabled);
        }
        // 通知父页面同步过滤状态（部分页面用 filterAAEnabled 做页面级 AA 过滤）
        this.$emit('filter-change', this.filterAAEnabled);
        uni.showToast({
          title: this.filterAAEnabled ? 'AA过滤已开启' : 'AA过滤已关闭（显示所有数据）',
          icon: 'none',
          duration: 1500
        });
      }
    }
  };
</script>

<style scoped>
  .card { background: #fff; border-radius: 16rpx; padding: 20rpx; margin-bottom: 20rpx; }
  .card-title { font-size: 32rpx; font-weight: 600; margin-bottom: 20rpx; border-left: 10rpx solid #007aff; padding-left: 20rpx; display: flex; align-items: center; justify-content: space-between; }
  .card-title-text { color: #007aff; }

  .log-header-right { display: flex; align-items: center; }
  .filter-toggle { display: flex; align-items: center; margin-right: 16rpx; }
  .filter-checkbox { width: 32rpx; height: 32rpx; border: 2rpx solid #999; border-radius: 4rpx; display: flex; align-items: center; justify-content: center; margin-right: 6rpx; flex-shrink: 0; }
  .filter-checked { background: #007AFF; border-color: #007AFF; }
  .filter-checkmark { color: #fff; font-size: 20rpx; font-weight: bold; line-height: 1; }
  .filter-label { font-size: 22rpx; color: #666; }
  .log-count { font-size: 24rpx; color: #999; }
  .log-toggle-btn { font-size: 24rpx; color: #007aff; margin-left: 16rpx; padding: 4rpx 8rpx; }

  .log-toolbar { display: flex; justify-content: space-around; padding: 16rpx; background-color: #f0f2f5; border-radius: 12rpx; margin-bottom: 16rpx; }
  .toolbar-btn { font-size: 24rpx; color: #3498db; padding: 8rpx 16rpx; }

  .log-scroll { background-color: #1a1a2e; border-radius: 12rpx; overflow: hidden; }
  .log-empty { display: flex; justify-content: center; align-items: center; height: 200rpx; }
  .log-empty-text { font-size: 24rpx; color: #666; }

  .log-entry { padding: 12rpx 20rpx; border-bottom: 1rpx solid #2a2a3e; }
  .log-send { background-color: #1a2a1e; }
  .log-recv { background-color: #1a1a2e; }
  .log-entry-header { display: flex; align-items: center; gap: 12rpx; margin-bottom: 6rpx; }
  .log-direction { font-size: 22rpx; font-weight: bold; min-width: 100rpx; }
  .log-send .log-direction { color: #2ecc71; }
  .log-recv .log-direction { color: #e74c3c; }
  .log-func { font-size: 20rpx; color: #f39c12; background-color: rgba(243, 156, 18, 0.15); padding: 2rpx 12rpx; border-radius: 8rpx; }
  .log-time { font-size: 20rpx; color: #666; margin-left: auto; }
  .log-data { font-size: 22rpx; font-family: monospace; color: #50b0ff; word-break: break-all; }
</style>
