/**
 * 0xF6 灯光控制：掌机全局 LED 指示灯配置
 * （anti-theft.vue 参数配置页 / 掌机 param-config.vue / net-manage.vue 共用，避免各页各写一份）
 *
 * ── 下行 0xF6 数据域（恒 2 字节，长度域恒 0x0002）──
 *   [功能项, 配置项]
 *   功能项: 0x00 = 配置全局灯光（当前唯一功能项）
 *   配置项: 0x00 = 关闭所有灯光 / 0x01 = 开启所有灯光
 *   → 完整帧: 关 55 00 F6 00 02 00 00 B2 / 开 55 00 F6 00 02 00 01 B1
 *
 * ── 上行 0xF6 数据域（恒 1 字节，长度域恒 0x0001）──
 *   [状态项] 0x01 = 配置成功 / 0xFF = 参数错误
 *
 * ⚠️ 协议【没有读状态功能项】，设备当前灯光是开是关无法查询。
 *    因此本模块不提供任何 getLedState，页面也【不要】用本地变量记住 on/off
 *    去高亮按钮 —— 没有查询能力，那种「当前状态」一进页面就必然是错的。
 *
 * ⚠️ 与 scene 无关：灯光是掌机自身硬件，不含频段语义。
 *    国网区 / 南网区共用同一份帧，故本模块【不接收 scene 参数】，
 *    免得调用方以为需要分支。
 *
 * ⚠️ 与 net-band-scan.js 的约定一致：同时导出「仅数据域」与「不含 CS 的整帧」两个组帧函数。
 *    这不是冗余 —— 各页面的发送器补 CS 的位置不同：
 *      anti-theft.vue  buildFrame(func,data) 自己补 CS  → 用 buildLedCtrlData
 *      net-manage.vue  _sendFrame(cmdBytes)  自己补 CS  → 用 buildLedCtrlCmdBytes
 *      param-config.vue sendCmd(cmdBytes)    自己补 CS  → 用 buildLedCtrlCmdBytes
 *    （三者的 CS 算法完全一致：SUM(帧头..数据末尾) & 0xFF ^ 0xFF）
 */

export const LED_CTRL_FUNC = 0xF6;

// ── 功能项（下行 data[0]）──
export const LED_ITEM_GLOBAL = 0x00;   // 配置全局灯光（唯一功能项）

// ── 配置项（下行 data[1]）──
export const LED_CFG_OFF = 0x00;       // 关闭所有灯光
export const LED_CFG_ON  = 0x01;       // 开启所有灯光

// ── 上行状态项码表（data[0]）──
export const LED_ACK_CODES = {
  0x01: '配置成功',
  0xFF: '参数错误',
};

// 回执保险丝：各页面共用同一份数值，改这里一处即可全局生效
export const LED_ACK_TIMEOUT_MS = 3000;

/**
 * 0xF6 回执解析
 * @param {number} code data[0]
 * @returns {{code:number, ok:boolean, known:boolean, text:string}}
 *   ok  true 表示配置成功；false 一律视为失败，应提示 text 并解锁按钮
 */
export function getLedAckInfo(code) {
  // ⚠️ 不能写成 `code & 0xFF`：非法输入 -1 会被截成 0xFF，正好等于「参数错误」，
  //    把「值缺失」误报成「参数错误」。必须先做范围校验。
  const valid = Number.isInteger(code) && code >= 0 && code <= 0xFF;
  const c = valid ? code : -1;
  const text = LED_ACK_CODES[c];
  return {
    code: c,
    ok: c === 0x01,
    known: text !== undefined,
    text: text || ('未知状态 0x' + (valid ? c.toString(16).padStart(2, '0').toUpperCase() : '??')),
  };
}

/**
 * 0xF6 下行数据域
 * @param {number} cfg LED_CFG_OFF / LED_CFG_ON（其它任何值一律按关闭处理，避免下发未定义字节）
 * @returns {number[]} [0x00, 0x00] / [0x00, 0x01]
 */
export function buildLedCtrlData(cfg) {
  return [LED_ITEM_GLOBAL, cfg === LED_CFG_ON ? LED_CFG_ON : LED_CFG_OFF];
}

/**
 * 0xF6 帧（不含校验码 CS）。适合已有「自动补 CS 发送器」的页面直接使用。
 * @returns {number[]} 8B，如 [55,00,F6,00,02,00,00]
 */
export function buildLedCtrlCmdBytes(cfg) {
  const data = buildLedCtrlData(cfg);
  return [0x55, 0x00, LED_CTRL_FUNC, (data.length >> 8) & 0xFF, data.length & 0xFF, ...data];
}
