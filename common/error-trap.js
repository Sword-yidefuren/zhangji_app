/**
 * 运行时错误黑匣子（error-trap）
 *
 * 背景：反窃电页的「删除失效」「抄读无反应」两个问题反复排查了多轮，最终原因是
 * Vue3 里调用不存在的 this.$delete 抛出 TypeError —— 而小程序端**没有全局错误捕获**，
 * 异常只打在调试器 console 里，页面上看不出任何迹象，连 toast 都照常弹。
 * 一个看不见的异常，代价是 6 轮错误方向的排查。
 *
 * 本模块做三件事：
 *   1. 捕获 Vue 渲染/方法异常（app.config.errorHandler）；
 *   2. 捕获 App 级 JS 异常与未处理的 Promise 拒绝（App.onError / onUnhandledRejection）；
 *   3. 存最近 40 条到本地缓存 + 弹一次 toast（限流），供现场截图/导出。
 *
 * 用法：
 *   main.js   → initErrorTrap(app)
 *   App.vue   → onError / onUnhandledRejection 里调 trapError
 *   任意页面  → import { getTrappedErrors } 取错误列表
 */

import { rtError } from '@/common/runtime-log.js';

const STORAGE_KEY = 'app-error-trap-v1';
const MAX_KEEP = 40;
const TOAST_THROTTLE_MS = 3000;

/**
 * 已知无害的噪声，不当作异常记录（否则一条 toast 时序问题就把「异常数」顶上去，
 * 真正的问题反而被淹没）。现场实测：13:41 两条 hideLoading:fail 来自 uni 框架
 * 在无 loading 时调 hideLoading，与业务无关。
 */
const IGNORE_PATTERNS = [
  /hideLoading:fail/i,
  /showLoading:fail/i,
  /toast can't be found/i,
  /fail cancel/i,          // 用户主动取消（授权/支付/选图等）
];

function _isIgnorable(msg) {
  const s = String(msg || '');
  return IGNORE_PATTERNS.some(re => re.test(s));
}

let _errors = [];
let _loaded = false;
let _lastToastAt = 0;
let _trapping = false;   // 防递归：上报流程自身出错时不再上报

function _now() {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function _currentRoute() {
  try {
    const pages = getCurrentPages();
    if (pages && pages.length) return pages[pages.length - 1].route || '';
  } catch (e) {}
  return '';
}

function _ensureLoaded() {
  if (_loaded) return;
  _loaded = true;
  try {
    const saved = uni.getStorageSync(STORAGE_KEY);
    if (Array.isArray(saved)) _errors = saved;
  } catch (e) {}
}

function _persist() {
  try {
    uni.setStorageSync(STORAGE_KEY, _errors);
  } catch (e) {}
}

function _describe(err) {
  if (!err) return 'unknown';
  if (typeof err === 'string') return err;
  const msg = err.message || err.errMsg || String(err);
  // 取栈首行（通常就含 "xxx is not a function" 这种关键信息）
  const stack = err.stack && String(err.stack).split('\n')[1];
  return stack ? `${msg} @ ${String(stack).trim().slice(0, 120)}` : msg;
}

/**
 * 上报一条异常：落缓存 + console + （限流）toast
 * @param {Error|string} err
 * @param {string} info 上下文标记，如 'render' / 'method' / 'App.onError'
 */
export function trapError(err, info = '') {
  if (_trapping) return;
  _trapping = true;
  try {
    _ensureLoaded();
    const item = {
      time: _now(),
      route: _currentRoute(),
      info: String(info || ''),
      msg: _describe(err).slice(0, 300),
    };
    // 噪声直接吞掉（只留一行 console，不入库、不弹 toast、不计异常数）
    if (_isIgnorable(item.msg)) {
      console.warn('[异常捕获-忽略]', item.msg);
      return;
    }
    _errors.unshift(item);
    if (_errors.length > MAX_KEEP) _errors.length = MAX_KEEP;
    _persist();

    console.error(`[异常捕获] ${item.time} ${item.route} ${item.info} → ${item.msg}`);

    // 同步进「运行日志」：异常时刻的上下文（页面/前后蓝牙帧）能一起被导出
    try { rtError(err, item.info); } catch (e) {}

    // 限流 toast：连续异常不至于刷屏，但第一次一定让人看见
    const now = Date.now();
    if (now - _lastToastAt > TOAST_THROTTLE_MS) {
      _lastToastAt = now;
      try {
        uni.showToast({
          title: '程序异常: ' + item.msg.slice(0, 40),
          icon: 'none',
          duration: 3000,
        });
      } catch (e) {}
    }
  } catch (e) {
    // 上报自身出错就算了，绝不能影响业务
  } finally {
    _trapping = false;
  }
}

/** 取全部已捕获异常（新的在前） */
export function getTrappedErrors() {
  _ensureLoaded();
  return _errors.slice();
}

/** 清空 */
export function clearTrappedErrors() {
  _errors = [];
  _persist();
}

/** 导出为纯文本，便于贴给开发/存档 */
export function exportTrappedErrors() {
  const list = getTrappedErrors();
  if (!list.length) return '（无异常记录）';
  return list
    .map(e => `[${e.time}] ${e.route} ${e.info}\n  ${e.msg}`)
    .join('\n');
}

/**
 * 挂载到 Vue 应用：捕获组件渲染/事件处理里未 catch 的异常
 * @param {import('vue').App} app createSSRApp 返回的 app 实例
 */
export function initErrorTrap(app) {
  if (!app || !app.config) return;
  const prev = app.config.errorHandler;
  app.config.errorHandler = (err, vm, info) => {
    trapError(err, info || 'vue');
    if (typeof prev === 'function') {
      try { prev(err, vm, info); } catch (e) {}
    }
  };
  // Promise 未捕获拒绝：小程序端没有 window.onunhandledrejection，只能靠 App 侧汇总，
  // 这里补一层兜底（部分基础库支持 uni.onUnhandledRejection）
  try {
    if (typeof uni.onUnhandledRejection === 'function') {
      uni.onUnhandledRejection(res => trapError(res && res.reason ? res.reason : res, 'unhandledRejection'));
    }
  } catch (e) {}
  console.log('[error-trap] 全局异常捕获已启用');
}
