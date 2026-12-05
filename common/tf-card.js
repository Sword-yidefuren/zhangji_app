/**
 * TF卡存储配置：协议组帧/解析 + 可复用状态逻辑（公共模块）
 *
 * 供 **掌机参数配置页**(`pages/handheld/param-config.vue`) 与 **监控器页**(`pages/handheld/monitor.vue`) 共用，
 * 避免同一套 TF 卡功能被写两遍（boss 明确要求「不要有多余的重复功能代码」）。
 *
 * ⚠️ 设备边界：**监控器 ≠ 中继器 ≠ 移动集中器**，是三个各自独立的设备/入口，别互相指向。
 *    本模块的消费者就是上面两个页面。（历史上曾被错放进已删除的「中继器页」，别被旧说法带跑。）
 *
 * ── 协议（与 `串口屏通信协议（带载波解析）-20251229-v2.0.md` 199/238-243 行一致）──
 *   0x28 下行 `[00 关 / 01 开]`  → 节点信息 TF 存储开关
 *   0x58 下行 `[00 关 / 01 开]`  → 成功率上报报文 TF 存储开关
 *   0x59 下行 `[00 关 / 01 开]`  → 业务报文 TF 存储开关
 *   三条设置的上行均恒 1 字节：`01` 设置成功 / `FF` 指令格式错误
 *   0x5A 下行 `[00]`（查询所有 TF 卡存储配置）
 *   0x5A 上行恒 1 字节，按位：bit0 节点信息 / bit1 成功率 / bit2 业务报文（bit3~7 保留）
 *   注：0x28/0x58/0x59/0x5A 长度域均为 0x0001。
 *
 * ── 用法 ──
 *   import { tfCardMixin, TF_HANDLED_FUNCS } from '@/common/tf-card.js';
 *   export default { mixins: [authCheck, tfCardMixin], ... }
 *   页面模板直接用 mixin 提供的 tfNodeInfo / tfSuccessRate / tfBusiness / tfQueryTime / tfOpLog 与
 *   sendTfCmd(funcCode, enabled) / queryTfConfig()；
 *   在功能码分发处调 `this.handleTfCardResponse(funcCode, data)`，用返回值判断有没有被消费。
 *
 * ⚠️ 本模块【不做】乐观更新的回滚以外的任何「合理性判断」：设备回什么就展示什么。
 *    `FF` 在文档里的语义是「指令格式错误」，不是「设置失败」；这里只在 opLog 里如实写出来。
 */

// ── 功能码 ──
export const TF_FUNC_NODE_INFO = 0x28;
export const TF_FUNC_SUCCESS_RATE = 0x58;
export const TF_FUNC_BUSINESS = 0x59;
export const TF_FUNC_QUERY = 0x5A;

/** 本模块负责处理的上行功能码 */
export const TF_HANDLED_FUNCS = [TF_FUNC_NODE_INFO, TF_FUNC_SUCCESS_RATE, TF_FUNC_BUSINESS, TF_FUNC_QUERY];

/**
 * 三个开关项的**单一事实来源**：功能码 → 页面字段名 / 显示名 / 0x5A 回包中的 bit。
 * 模板里若要 v-for 渲染，请从 data 里暴露一份（Options API 不把模块作用域暴露给 template）。
 */
export const TF_ITEMS = [
  { func: TF_FUNC_NODE_INFO,    key: 'tfNodeInfo',    label: '节点信息', bit: 0x01, switchText: '节点信息存储 (0x28)', panelLabel: '节点信息' },
  { func: TF_FUNC_SUCCESS_RATE, key: 'tfSuccessRate', label: '成功率',   bit: 0x02, switchText: '成功率存储 (0x58)',   panelLabel: '成功率' },
  { func: TF_FUNC_BUSINESS,     key: 'tfBusiness',    label: '业务报文', bit: 0x04, switchText: '业务报文存储 (0x59)', panelLabel: '业务报文' },
];

/** 按功能码取条目；未知功能码返回 null */
export function getTfItem(funcCode) {
  for (const it of TF_ITEMS) if (it.func === funcCode) return it;
  return null;
}

// ══════════════════════════════════════════════════════════════════
// 组帧（只产出「不含 CS 的整帧」，补 CS 交给各页发送器）
// ══════════════════════════════════════════════════════════════════

/** 设置类下行数据域：1 字节 00 关 / 01 开 */
export function buildTfSetData(enabled) {
  return [enabled ? 0x01 : 0x00];
}

/** 设置类整帧（不含 CS）：`55 00 <func> 00 01 <00|01>` */
export function buildTfSetCmdBytes(funcCode, enabled) {
  return [0x55, 0x00, funcCode, 0x00, 0x01, enabled ? 0x01 : 0x00];
}

/** 查询类整帧（不含 CS）：`55 00 5A 00 01 00` */
export function buildTfQueryCmdBytes() {
  return [0x55, 0x00, TF_FUNC_QUERY, 0x00, 0x01, 0x00];
}

// ══════════════════════════════════════════════════════════════════
// 解析（返回可直接渲染的成品文案）
// ══════════════════════════════════════════════════════════════════

/** 统一的 `YYYY-MM-DD HH:mm:ss`（两个页面共用一份实现） */
export function formatTfTime(date) {
  const d = date || new Date();
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate())
    + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
}

/**
 * 解析 0x28 / 0x58 / 0x59 的设置回执。
 * @returns {{ok:boolean, label:string, errText:string, text:string}}
 */
export function parseTfSetAck(funcCode, data) {
  const item = getTfItem(funcCode);
  const label = item ? item.label : '未知';
  const val = (data && data.length >= 1) ? data[0] : -1;

  if (val === 0x01) {
    return { ok: true, label: label, errText: '', text: '设置成功：' + label + '存储已更改' };
  }
  // ⚠️ 文档里 FF 的语义是「指令格式错误」，如实写出来，不笼统说成「设置失败」
  const errText = val === 0xFF ? '指令格式错误' : ('未知状态 0x' + (val < 0 ? '??' : val.toString(16).toUpperCase()));
  return { ok: false, label: label, errText: errText, text: '设置失败：' + label + '存储 ' + errText + '，已自动退回' };
}

/**
 * 解析 0x5A 的查询回执（按位）。
 * @returns {{nodeInfo:boolean, successRate:boolean, business:boolean, text:string}}
 */
export function parseTfQuery(data) {
  const val = (data && data.length >= 1) ? data[0] : 0;
  const nodeInfo = (val & 0x01) === 0x01;
  const successRate = (val & 0x02) === 0x02;
  const business = (val & 0x04) === 0x04;
  const s = (b) => (b ? '开启' : '关闭');
  return {
    nodeInfo: nodeInfo,
    successRate: successRate,
    business: business,
    text: '查询成功 (节点:' + s(nodeInfo) + ' | 成功率:' + s(successRate) + ' | 业务:' + s(business) + ')'
  };
}

// ══════════════════════════════════════════════════════════════════
// 可直接混入页面的状态逻辑
// ══════════════════════════════════════════════════════════════════

/**
 * TF卡存储配置 mixin。
 * 提供 data：tfNodeInfo / tfSuccessRate / tfBusiness / tfQueryTime / tfOpLog
 * 提供方法：sendTfCmd(funcCode, enabled) / queryTfConfig() / handleTfCardResponse(funcCode, data) / isTfCardFunc(funcCode)
 */
export const tfCardMixin = {
  data() {
    return {
      tfNodeInfo: false,      // 节点信息 TF 存储（0x28）
      tfSuccessRate: false,   // 成功率上报报文 TF 存储（0x58）
      tfBusiness: false,      // 业务报文 TF 存储（0x59）
      tfQueryTime: '',        // 0x5A 同步时间
      tfOpLog: '',            // 操作反馈文案
      // 乐观更新前的旧值，设置失败时回退用。
      // ⚠️ 故意不带下划线前缀：以 `_` 开头的 data 键在部分运行时不会被代理到实例上
      tfLastConfig: {},
    };
  },

  methods: {
    /** 该功能码是否归本模块处理 */
    isTfCardFunc(funcCode) {
      return TF_HANDLED_FUNCS.indexOf(funcCode) !== -1;
    },

    /**
     * 发送一帧（补 CS）。⚠️ 这是页面级发送器的通用形态，与各页已有的 sendCmd 同构；
     * TF 场景不依赖宿主页面提供发送方法，保证 mixin 自洽。
     */
    _tfSendFrame(cmdBytes) {
      const bm = this.$bluetoothManager;
      if (!bm) return false;
      const st = bm.getConnectionStatus();
      if (!st || !st.isConnected || !st.connectedDevice) {
        uni.showToast({ title: '请先连接设备', icon: 'none' });
        return false;
      }
      const full = cmdBytes.concat([bm.calculateChecksum(cmdBytes)]);
      const hexStr = full.map((b) => b.toString(16).padStart(2, '0')).join(' ').toUpperCase();
      Promise.resolve(bm.sendCommandToDevice(st.connectedDevice, hexStr)).catch((e) => {
        console.error('[TF卡] 发送失败:', e);
        uni.showToast({ title: '发送失败', icon: 'none' });
      });
      return true;
    },

    /** 设置某一项 TF 存储开关（0x28 / 0x58 / 0x59） */
    sendTfCmd(funcCode, enabled) {
      const item = getTfItem(funcCode);
      // 乐观更新：开关先变色，等回执再定（失败会退回旧值）
      if (item) {
        this.tfLastConfig[item.key] = this[item.key];
        this[item.key] = enabled;
      }
      this._tfSendFrame(buildTfSetCmdBytes(funcCode, enabled));
    },

    /** 查询全部 TF 卡存储配置（0x5A） */
    queryTfConfig() {
      this._tfSendFrame(buildTfQueryCmdBytes());
    },

    /**
     * 处理 TF 卡相关上行。返回 true 表示已消费，页面分发处可据此 return。
     */
    handleTfCardResponse(funcCode, data) {
      if (!this.isTfCardFunc(funcCode)) return false;
      if (!data || data.length < 1) return true;

      if (funcCode === TF_FUNC_QUERY) {
        const r = parseTfQuery(data);
        this.tfNodeInfo = r.nodeInfo;
        this.tfSuccessRate = r.successRate;
        this.tfBusiness = r.business;
        this.tfQueryTime = formatTfTime();
        this.tfOpLog = r.text;
        // 查询刷新：卡片内操作反馈行已展示结果，不再弹 toast 遮挡界面
        return true;
      }

      const r = parseTfSetAck(funcCode, data);
      const item = getTfItem(funcCode);
      if (r.ok) {
        this.tfOpLog = r.text;
        // 设置成功：用卡片内「操作反馈」文字行提示，避免大块 toast 挡住开关和周边信息
        return true;
      }
      // 失败：把乐观更新退回旧值
      if (item && this.tfLastConfig[item.key] !== undefined) {
        this[item.key] = this.tfLastConfig[item.key];
      }
      this.tfOpLog = r.text;
      uni.showToast({ title: r.label + '存储设置失败', icon: 'none' });
      return true;
    }
  }
};
