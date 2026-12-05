/**
 * 0x0F 电池电量读取
 * （anti-theft.vue 参数配置页 / 后续掌机页共用，避免各页各写一份）
 *
 * ── 下行 0x0F 数据域（恒 1 字节，长度域恒 0x0001）──
 *   [配置项] 0x10 = 读取电池电量百分比
 *   → 完整帧: 55 00 0F 00 01 10 8A
 *
 * ── 上行 0x0F 数据域（恒 3 字节，长度域恒 0x0003）──
 *   [电量百分比 1B][电池电压 2B，高字节在前，单位 mV]
 *   电量百分比 0xFF = 异常
 *
 * ⚠️ 本功能【没有独立的状态项字节】，百分比自身兼作状态。
 *    协议除 0xFF 外没有定义任何其它错误码，所以【不要臆造错误码表】——
 *    越界值一律在客户端降级成 '--' 并把原始字节写进日志，不自己发明协议。
 *
 * ⚠️ 电压按【收到的字节原样翻译】，不做「0 视为无效 / 上限合理性」之类的额外判断：
 *    上行为恒 3 字节，电压多少就显示多少，单位统一 mV。
 *
 * ⚠️ 与 led-ctrl.js / net-band-scan.js 约定一致：同时导出「仅数据域」与「不含 CS 的整帧」。
 *    各页面补 CS 的位置不同：
 *      anti-theft.vue   buildFrame(func,data) 自己补 CS → 用 buildBatteryReadData
 *      net-manage.vue   _sendFrame(cmdBytes)  自己补 CS → 用 buildBatteryReadCmdBytes
 *      param-config.vue sendCmd(cmdBytes)     自己补 CS → 用 buildBatteryReadCmdBytes
 *    （三者的 CS 算法完全一致：SUM(帧头..数据末尾) & 0xFF ^ 0xFF）
 */

export const BATTERY_FUNC = 0x0F;
export const BATTERY_ITEM_PERCENT = 0x10;   // 配置项：读取电池电量百分比
export const BATTERY_PCT_INVALID = 0xFF;    // 电量百分比异常标志
export const BATTERY_ACK_TIMEOUT_MS = 3000; // 回执保险丝，各页面共用

/**
 * 0x0F 下行数据域
 * @returns {number[]} [0x10]
 */
export function buildBatteryReadData() {
  return [BATTERY_ITEM_PERCENT];
}

/**
 * 0x0F 帧（不含校验码 CS）。适合已有「自动补 CS 发送器」的页面直接使用。
 * @returns {number[]} 6B，即 [55,00,0F,00,01,10]
 */
export function buildBatteryReadCmdBytes() {
  const data = buildBatteryReadData();
  return [0x55, 0x00, BATTERY_FUNC, (data.length >> 8) & 0xFF, data.length & 0xFF, ...data];
}

const hex2 = (b) => b.toString(16).padStart(2, '0').toUpperCase();

/**
 * 0x0F 上行解析
 * @param {number[]} data 上行数据域
 * @returns {{ok:boolean, percentValid:boolean, percent:number|null, percentText:string,
 *            voltageMv:number|null, voltageText:string, warnText:string, rawHex:string}}
 *   percentText / voltageText 已是可直接渲染的成品文案
 *   warnText 非空表示本次读取有问题，可直接用红字显示
 */
export function parseBatteryInfo(data) {
  // 长度防御：协议保证恒 3 字节，但帧拼接异常时仍要有保护，不能让 undefined<<8 变成伪 0
  if (!data || data.length < 3) {
    return { ok: false, percentValid: false, percent: null, percentText: '',
             voltageMv: null, voltageText: '',
             warnText: '回执长度不足（应为 3 字节）',
             rawHex: data && data.length ? Array.from(data).map(hex2).join(' ') : '' };
  }

  const pct = data[0];
  const mv  = (data[1] << 8) | data[2];

  // ⚠️ 0x00 是合法的真实「0%」，不是异常；只有 0xFF 才是异常
  const percentValid = pct <= 100;

  let warnText = '';
  if (pct === BATTERY_PCT_INVALID) {
    // 百分比异常不影响电压，电压照常按字节翻译显示
    warnText = '电量百分比异常（设备返回 0xFF）';
  } else if (!percentValid) {
    // 不臆造错误码，只把原始字节报出来
    warnText = '电量百分比越界（原始 0x' + hex2(pct) + '）';
  }

  return {
    ok: true,
    percentValid,
    percent: percentValid ? pct : null,
    percentText: percentValid ? pct + '%' : '--',
    // 电压原样翻译，任何值（含 0）都照显，单位 mV
    voltageMv: mv,
    voltageText: mv + ' mV',
    warnText,
    rawHex: [data[0], data[1], data[2]].map(hex2).join(' '),
  };
}
