<template>
  <view class="container">
    <!-- 状态栏占位（对齐调试宝原生导航栏高度，避免页头顶到状态栏） -->
    <view class="status-bar" :style="{height: (statusBarHeight + 44) + 'px'}"></view>

    <!-- 顶部导航栏：左返回 / 中标题 / 右连接状态胶囊
         连接状态胶囊点开 = 底部连接抽屉（原来的「蓝牙连接」整屏 Tab 已取消） -->
    <view class="top-bar">
      <!-- 首页是入口页，没有上一级可返回，故不放返回箭头；保留左侧占位保持标题居中、胶囊靠右 -->
      <view class="back-btn"></view>
      <text class="title">{{ pageTitle }}</text>
      <!-- 胶囊外面套一层 view：小程序里自定义组件的宿主元素默认不是块级，
           直接在 flex 行里放组件容易量不到尺寸，套个 view 最稳 -->
      <view class="top-bar-chip">
        <ble-status-chip @chip-tap="openBleDrawer" />
      </view>
    </view>

    <!-- 首屏直接就是功能宫格（不再有「蓝牙连接 / 功能操作」双层 Tab） -->
    <scroll-view class="main-content" scroll-y="true">
      <view class="grid-section">
        <view
          v-for="item in menuItems"
          :key="item.id"
          class="grid-item"
          @click="handleMenuTap(item)"
        >
          <view class="item-icon-wrap">
            <uni-icons :type="item.icon" size="34" color="#2563EB"></uni-icons>
          </view>
          <text class="item-name">{{ item.name }}</text>
          <text v-if="item.hint" class="item-hint">{{ item.hint }}</text>
        </view>
      </view>
    </scroll-view>

    <!-- 蓝牙连接抽屉：顶栏胶囊、以及「未连接就点功能」的拦截，都落到这里
         掌机连接后会补发 0x20 关闭 APS 业务帧上报，故开启 disable-aps-on-connect -->
    <ble-drawer
      ref="bleDrawer"
      title="连接掌机"
      disable-aps-on-connect
      @connect="onDrawerConnected"
      @disconnect="onDrawerDisconnected"
    />
  </view>
</template>

<script>
  import authCheck from '@/common/app-mixin.js';
  // 「未连接拦截 + 连上自动继续」混入
  import ensureConnectedMixin from '@/common/ensure-connected.js';
  // ⚠️ 连接交互两件套必须在这里静态 import + 注册（写进混入的 components 不会被编译器登记）
  import BleDrawer from '@/components/ble-drawer.vue';
  import BleStatusChip from '@/components/ble-status-chip.vue';

  export default {
    mixins: [authCheck, ensureConnectedMixin],
    components: { BleDrawer, BleStatusChip },
    data() {
      return {
        menuItems: [
          { id: 1, name: '数据抄读', icon: 'scan' },
          { id: 2, name: '载波监控', icon: 'bars' },
          { id: 10, name: '路由分析', icon: 'map' },
          { id: 11, name: '电表搜表', icon: 'search', hint: '需 CCO' },
          { id: 9, name: '噪声评估', icon: 'sound' },
          { id: 7, name: '业务帧监控', icon: 'chatboxes' },
          { id: 4, name: '终端管理', icon: 'gear', hint: '需从节点模块' },
          { id: 6, name: '移动集中器', icon: 'location', hint: '需 CCO' },
          { id: 8, name: '参数配置', icon: 'settings' }
        ],
        statusBarHeight: 0,
        // 场景标识：guowang(国网) / nanwang(南网)，由入口卡片 URL 参数 scene 传入
        scene: 'guowang',
      };
    },

    onLoad(options) {
      this.scene = (options && options.scene === 'nanwang') ? 'nanwang' : 'guowang';
      try {
        this.statusBarHeight = uni.getSystemInfoSync().statusBarHeight || 20;
      } catch (e) {
        this.statusBarHeight = 20;
      }
      // 静默重连上次用过的掌机（12 小时内的记录），连上则顶栏胶囊直接变绿
      this.autoReconnect();
    },

    computed: {
      // 顶部标题：按 scene 显示国网/南网
      pageTitle() {
        return this.scene === 'nanwang' ? '掌机-南网' : '掌机-国网';
      }
    },

    methods: {
      goToHub() {
        uni.navigateBack();
      },

      /** 顶栏胶囊 → 打开连接抽屉 */
      openBleDrawer() {
        const d = this.$refs.bleDrawer;
        if (d) d.open();
      },

      // ==================== 功能操作逻辑 ====================

      // 子页面统一透传 scene（国网/南网），URL 参数由各子页面 onLoad 读取
      // ⚠️ 所有入口统一走 ensureConnected()：未连接 → 弹抽屉 + 提示，连上后自动继续跳转
      goToMeterReading() {
        uni.navigateTo({ url: `/pages/handheld/meter-reading?scene=${this.scene}` });
      },

      goToParamConfig() {
        uni.navigateTo({ url: `/pages/handheld/param-config?scene=${this.scene}` });
      },

      goToCarrierDetect() {
        uni.navigateTo({ url: `/pages/handheld/carrier-detect?scene=${this.scene}` });
      },

      goToRouteFreeze() {
        uni.navigateTo({ url: `/pages/handheld/route-freeze?scene=${this.scene}` });
      },

      goToNoiseEvaluate() {
        uni.navigateTo({ url: `/pages/handheld/noise-evaluate?scene=${this.scene}` });
      },

      goToMeterSearch() {
        uni.navigateTo({ url: `/pages/handheld/meter-search?scene=${this.scene}` });
      },

      goToTerminalManage() {
        uni.navigateTo({ url: `/pages/handheld/terminal-manage?scene=${this.scene}` });
      },

      // 网络管理已合并进参数配置页（2026-09-29），九宫格不再单列入口

      goToBusinessFrame() {
        uni.navigateTo({ url: `/pages/handheld/business-frame?scene=${this.scene}` });
      },

      goToMobileConcentrator() {
        uni.navigateTo({ url: `/pages/handheld/mobile-concentrator?scene=${this.scene}` });
      },

      showDevelopmentToast(item) {
        uni.showToast({
          title: `${item.name} 功能开发中`,
          icon: 'none',
          duration: 2000
        });
      },

      handleMenuTap(item) {
        if (item.id === 1) { this.ensureConnected(() => this.goToMeterReading()); return; }
        if (item.id === 2) { this.ensureConnected(() => this.goToCarrierDetect()); return; }
        if (item.id === 10) { this.ensureConnected(() => this.goToRouteFreeze()); return; }
        if (item.id === 9) { this.ensureConnected(() => this.goToNoiseEvaluate()); return; }
        if (item.id === 11) { this.ensureConnected(() => this.goToMeterSearch()); return; }
        if (item.id === 7) { this.ensureConnected(() => this.goToBusinessFrame()); return; }
        if (item.id === 4) { this.ensureConnected(() => this.goToTerminalManage()); return; }
        if (item.id === 6) { this.ensureConnected(() => this.goToMobileConcentrator()); return; }
        if (item.id === 8) { this.ensureConnected(() => this.goToParamConfig()); return; }
        this.showDevelopmentToast(item);
      }
    }
  };
</script>

<style scoped>
  .container {
    display: flex;
    flex-direction: column;
    height: 100vh;
    background: #f5f7fa;
    overflow: hidden;
  }

  /* 状态栏占位（对齐调试宝原生导航栏的白色空隙） */
  .status-bar {
    width: 100%;
    background: #ffffff;
    flex-shrink: 0;
  }

  /* ==================== 顶部导航栏 ==================== */
  .top-bar {
    position: relative;
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 20rpx;
    background: linear-gradient(135deg, #2563EB 0%, #1D4ED8 100%);
    color: white;
    flex-shrink: 0;
  }

  .back-btn {
    display: flex;
    align-items: center;
    min-width: 60rpx;
  }

  .back-arrow {
    font-size: 28rpx;
    color: rgba(255,255,255,0.85);
  }

  /* 标题绝对居中：左右两侧宽度不相等（返回箭头 vs 连接胶囊），用 flex 居中会偏 */
  .title {
    position: absolute;
    left: 50%;
    transform: translateX(-50%);
    font-size: 36rpx;
    font-weight: bold;
    color: #ffffff;
  }

  /* 顶栏右侧连接状态胶囊（宿主包装层，保证在 flex 行里被正确量尺） */
  .top-bar-chip {
    display: flex;
    align-items: center;
    flex-shrink: 0;
  }

  /* ==================== 内容区 ==================== */
  .main-content {
    width: 100%;
    box-sizing: border-box;
    padding: 20rpx;
    flex: 1;
    overflow-y: auto;
  }

  /* ==================== 九宫格 ==================== */
  .grid-section {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 20rpx;
  }

  .grid-item {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 44rpx 0;
    background: #ffffff;
    border-radius: 16rpx;
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.08);
  }
  .grid-item:active {
    opacity: 0.7;
  }

  .item-icon-wrap {
    width: 80rpx;
    height: 80rpx;
    border-radius: 14rpx;
    background: rgba(52, 152, 219, 0.1);
    display: flex;
    justify-content: center;
    align-items: center;
    margin-bottom: 16rpx;
  }

  .item-name {
    font-size: 26rpx;
    color: #2c3e50;
    text-align: center;
    font-weight: 500;
  }

  /* 硬件前置条件（需 CCO / 需从节点模块）小字标注 */
  .item-hint {
    margin-top: 6rpx;
    font-size: 20rpx;
    color: #94a3b8;
    text-align: center;
  }
</style>
