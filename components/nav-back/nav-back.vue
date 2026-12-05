<template>
  <view
    class="nav-back"
    hover-class="nav-back-hover"
    :hover-stay-time="80"
    @click="goBack"
  >
    <uni-icons type="left" size="20" color="#ffffff"></uni-icons>
  </view>
</template>

<script>
  // 统一顶栏返回按钮（全项目唯一实现，easycom 自动注册，页面无需 import）
  //
  // ── 为什么要有这个组件 ──
  //   原先各页面的返回键是一个「◀」文本字符：字号小、命中区只有字面那么大，
  //   现场师傅戴手套基本点不中，视觉上也不像按钮。
  //   本组件改成 iOS 风格的圆形半透明按钮：
  //     * 64rpx 圆形 + 白色 22% 半透明底，压在蓝色渐变导航栏上不突兀；
  //     * 箭头用 uni-icons 矢量图标，比字符 ◀ 精致；
  //     * hover 反馈（按下变亮）让「按到了」有确认感；
  //     * 整个圆都是命中区，比字符命中区大 4~6 倍。
  //
  // ── 返回逻辑（内置，页面不用写 goBack） ──
  //   页面栈里有上一页 → navigateBack；
  //   没有上一页（TabBar 页 / 分享直达等场景）→ reLaunch 回设备选择页。
  export default {
    name: 'NavBack',
    methods: {
      goBack() {
        const pages = getCurrentPages();
        if (pages.length > 1) {
          uni.navigateBack({ delta: 1 });
        } else {
          uni.reLaunch({ url: '/pages/hub/hub' });
        }
      }
    }
  };
</script>

<style scoped>
  .nav-back {
    width: 64rpx;
    height: 64rpx;
    border-radius: 50%;
    background: rgba(255, 255, 255, 0.22);
    display: flex;
    align-items: center;
    justify-content: center;
  }
  /* 按下反馈：底色变亮，明确「按到了」 */
  .nav-back-hover {
    background: rgba(255, 255, 255, 0.38);
  }
</style>
