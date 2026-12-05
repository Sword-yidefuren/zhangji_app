/**
 * 0x33 频段搜索：国网/南网频段档位与数据域组帧
 * （anti-theft.vue 参数配置页 / net-manage.vue 掌机网络管理页 共用，避免逻辑重复）
 *
 * ── 下行 0x33 数据域 ──
 *   全频段      : [00]        → 长度域 0x0001 → 完整帧 55 00 33 00 01 00 76
 *   单频段 N    : [01, N]     → 长度域 0x0002 → 完整帧 55 00 33 00 02 01 0N xx
 *
 * ── 上行 0x33 ──
 *   数据域恒为 [00] = 正在搜索，与所选模式无关。
 *   页面侧不需要为它做分支，搜索结果一律靠 0x31 轮询获取。
 *
 * ── 频段档位（由 scene 决定）──
 *   国网 guowang : 频段0 频段1 频段2 频段3 全频段   （5 项，下标 0..3 即频段号）
 *   南网 nanwang : 频段0 频段1 频段2 全频段         （4 项，下标 0..2 即频段号）
 *
 *   ★ 不变式：「全频段」永远放在最后一项。因此「下标 < 单频段数」就等于「当前是单频段，
 *     且频段号恰好等于下标」，不需要额外维护一张 下标→频段号 的映射表，
 *     以后国网/南网增删频段只改 BANDS_BY_SCENE 一处即可。
 *
 * ⚠️ 单频段搜索结束后由设备自行恢复原频段，客户端不需要任何收尾动作。
 *    不要误用 0x34（手动切换频段，是持久性切频，语义不同）。
 *
 * ── 搜索超时保护 ──
 * 搜索期间每 SCAN_POLL_INTERVAL_MS(3s) 发一次 0x31 取结果，最长 SCAN_TIMEOUT_MS(180s)。
 * 三个页面都必须同时用「轮次上限 SCAN_TIMEOUT_ROUNDS」和「保险丝 SCAN_TIMEOUT_MS」两条保护，
 * 且两者的时间必须相等 —— 只要有一条更短，它就会静默生效、把另一条架空。
 */

export const BAND_SCAN_FUNC = 0x33;   // 启动频段搜索
export const NET_QUERY_FUNC = 0x31;   // 网络状态查询 / 搜索期间轮询

// ── 搜索超时保护（三个页面共用同一份数值，改这里一处即可全局生效）──
// 每 3s 发一次 0x31 轮询；搜索期间「本轮次上限」与「保险丝」两条保护都走这组常量，
// 两者必须一致，否则先到期的那个会静默生效（历史上 net-manage 就因此被 60s 保险丝截断过）。
export const SCAN_POLL_INTERVAL_MS = 3000;                                   // 0x31 轮询间隔
export const SCAN_TIMEOUT_ROUNDS = 60;                                       // 最大轮询轮次
export const SCAN_TIMEOUT_MS = SCAN_TIMEOUT_ROUNDS * SCAN_POLL_INTERVAL_MS;   // = 180000 (180s)
export const SCAN_TIMEOUT_LABEL = (SCAN_TIMEOUT_MS / 1000) + 's';             // 提示文案用 '180s'

// ── 0x33 上行状态码（下行 0x33 的回执，数据域 1 字节）──
// ★ 只有 0x00 是「设备已受理」，其余全为失败。
//   页面收到失败必须【立刻停止 0x31 轮询】，否则设备已明确拒绝本次搜索，
//   客户端还要空转满 SCAN_TIMEOUT_MS(180s)，用户只能干等。
export const SCAN_ACK_CODES = {
  0x00: '正在搜索',
  0xFF: '参数错误',
  0xFE: '载波正在初始化',
  0xFD: '扫描繁忙',
  0xFC: '频段切换繁忙',
  0xFB: '频段非法',
};

// 失败码语义分类（决定提示文案与是否值得重试）
const RETRYABLE_CODES = [0xFE, 0xFD, 0xFC];   // 载波未就绪 / 忙：稍后重试有意义
const CHANGE_BAND_CODES = [0xFF, 0xFB];       // 参数错误 / 频段非法：只有换档位才有意义

/**
 * 0x33 回执解析
 * @param {number} code data[0]
 * @returns {{code:number, ok:boolean, known:boolean, text:string,
 *            retryable:boolean, needChangeBand:boolean, hint:string}}
 *   ok              true 表示设备已受理，应继续 0x31 轮询；false 必须停轮询
 *   hint            直接可拼进提示语的补充说明（'，可稍后重试' / '，请更换频段档位' / ''）
 */
export function getScanAckInfo(code) {
  // ⚠️ 不能写成 `code & 0xFF`：非法输入 -1 会被截成 0xFF，正好等于「参数错误」，
  //    把「值缺失」误报成「参数错误」。必须先做范围校验。
  const valid = Number.isInteger(code) && code >= 0 && code <= 0xFF;
  const c = valid ? code : -1;
  const text = SCAN_ACK_CODES[c];
  const retryable = RETRYABLE_CODES.indexOf(c) >= 0;
  const needChangeBand = CHANGE_BAND_CODES.indexOf(c) >= 0;
  return {
    code: c,
    ok: c === 0x00,
    known: text !== undefined,
    text: text || ('未知状态 0x' + (valid ? c.toString(16).padStart(2, '0').toUpperCase() : '??')),
    retryable,
    needChangeBand,
    hint: retryable ? '，可稍后重试' : (needChangeBand ? '，请更换频段档位' : ''),
  };
}

const ALL_BAND_LABEL = '全频段';

// 各场景支持的频段号；顺序即下拉顺序，组帧时「下标 == 频段号」
const BANDS_BY_SCENE = {
  guowang: [0, 1, 2, 3],
  nanwang: [0, 1, 2],
};

// 缺省 / 未知 scene 一律按国网处理（与 parse-node-info.js 的约定保持一致）
function bandsOf(scene) {
  return BANDS_BY_SCENE[scene] || BANDS_BY_SCENE.guowang;
}

/**
 * 下拉选项文案数组，末项恒为「全频段」
 * @returns {string[]} 国网 5 项 / 南网 4 项
 */
export function getBandOptionLabels(scene) {
  return [...bandsOf(scene).map(b => '频段 ' + b), ALL_BAND_LABEL];
}

/**
 * 默认档位下标 = 全频段（末项），使首次进入页面的行为与改造前的「一键全频段搜索」一致
 */
export function getDefaultBandOptionIdx(scene) {
  return bandsOf(scene).length;
}

/**
 * 档位下标 → 显示文案；越界回退「全频段」
 */
export function getBandOptionLabel(scene, optionIdx) {
  const list = getBandOptionLabels(scene);
  const idx = Number(optionIdx);
  return (idx >= 0 && idx < list.length) ? list[idx] : ALL_BAND_LABEL;
}

/**
 * 档位下标是否为「单频段」
 * @returns {number} 单频段时返回频段号 0..3；全频段 / 越界 / 非法值返回 -1
 */
export function getSingleBandNo(scene, optionIdx) {
  const idx = Number(optionIdx);
  if (!Number.isInteger(idx) || idx < 0 || idx >= bandsOf(scene).length) return -1;
  return idx;
}

/**
 * 0x33 下行数据域
 * @returns {number[]} 全频段 [0x00] / 单频段 [0x01, band]
 */
export function buildBandScanData(scene, optionIdx) {
  const band = getSingleBandNo(scene, optionIdx);
  return band < 0 ? [0x00] : [0x01, band];
}

/**
 * 0x33 帧（不含校验码 CS）。适合已有「自动补 CS」发送器的页面直接使用。
 * @returns {number[]} 全频段 6B / 单频段 7B
 */
export function buildBandScanCmdBytes(scene, optionIdx) {
  const data = buildBandScanData(scene, optionIdx);
  return [0x55, 0x00, BAND_SCAN_FUNC, (data.length >> 8) & 0xFF, data.length & 0xFF, ...data];
}

/**
 * 0x31 网络状态查询帧（不含 CS）。搜索期间每 3s 轮询一次，替换各页写死的
 * [0x55,0x00,0x31,0x00,0x01,0x00]
 */
export function buildNetQueryCmdBytes() {
  return [0x55, 0x00, NET_QUERY_FUNC, 0x00, 0x01, 0x00];
}
