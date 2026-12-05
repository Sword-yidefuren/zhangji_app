// ============================================================
// 电表地址（表号）提取工具
//
// 业务规则（2026-09 与现场确认）：
//   国网电表铭牌条码区的号码形如「NO.00002021277535」，
//   电表地址 = 该号码的低 12 位数字：
//     * 超过 12 位 → 取最右边 12 位；
//     * 不足 12 位 → 高位补 0 到 12 位；
//     * 恰好 12 位 → 原样。
//
// 输入来源有两种，最终都汇到 extractMeterAddress()：
//   1) 扫条码（uni.scanCode）——得到条码内容字符串（通常是那行
//      长数字，如 2210101000020212775353）；
//   2) 拍铭牌照片 OCR——得到整块铭牌的识别文本（含 NO.xxx 行）。
// 两种来源共用同一套规则，保证结果一致。
// ============================================================

/**
 * 从识别文本中提取 NO. 后面的号码（电表出厂编号）。
 * 兼容 OCR 常见输出：「NO.123」「No.123」「NO. 123」「NO：123」，
 * 以及号码内被空格拆开的情况（OCR 常见）。
 * @param {string} text
 * @returns {string|null} 纯数字串；未找到返回 null
 */
function extractNoNumber(text) {
  if (!text) return null;
  const s = String(text);
  // 定位「NO.」后紧跟的第一段数字
  const head = s.match(/N\s*[oO０]\s*[.。:：]?\s*(\d+)/i);
  if (!head) return null;

  // 从首段数字起，按非数字分隔符分段收集。
  // 收集规则（应对 OCR 把号码拆成空格组的情况，如「1581 9089 64」）：
  //   * 累计已 ≥10 位 → 停止（号码收集够了，后面是别的字段）；
  //   * 下一组长度 > 4 → 停止（那是条码整串之类的长号码，不是同一号的续段）。
  const tail = s.slice(head.index + head[0].length);
  const groups = tail.split(/[^0-9]+/).filter(g => /^\d+$/.test(g));
  let num = head[1];
  for (let i = 0; i < groups.length; i++) {
    if (num.length >= 10) break;
    if (groups[i].length > 4) break;
    num += groups[i];
  }
  return num || null;
}

/**
 * 收集文本中所有 ≥6 位的数字串（候选号码）。
 * 排除过短的（电压 220、年份 2014、频率 50 等）。
 * @param {string} text
 * @returns {string[]}
 */
function collectDigitRuns(text) {
  return (String(text || '').match(/\d{6,}/g) || []);
}

/**
 * 按规则把号码规整为 12 位电表地址。
 * @param {string} number 纯数字串
 * @returns {string} 12 位数字
 */
function toAddress12(number) {
  const digits = String(number).replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length >= 12) {
    return digits.slice(-12);            // 超过 12 位 → 取最右边 12 位
  }
  return digits.padStart(12, '0');       // 不足 12 位 → 高位补零
}

/**
 * 从任意来源文本（条码内容 / OCR 铭牌全文）提取 12 位电表地址。
 *
 * 优先级：
 *   ① 文本中带「NO.xxx」→ 用该号码（铭牌上的正式出厂编号，最可靠）；
 *   ② 退而求其次：取文本中最长的 ≥6 位数字串（条码内容就是一长串数字时走这条）。
 *
 * @param {string} rawText 条码扫描结果或 OCR 全文
 * @returns {{address: string, number: string, source: 'no'|'longest'}|null}
 *          address 为规整后的 12 位地址；识别不出返回 null
 */
export function extractMeterAddress(rawText) {
  if (rawText === null || rawText === undefined) return null;

  // ① 优先 NO.xxx
  const noNum = extractNoNumber(rawText);
  if (noNum) {
    return { address: toAddress12(noNum), number: noNum, source: 'no' };
  }

  // ② 最长数字串兜底（多个并列最长时取第一个出现且信息量最完整的）
  const runs = collectDigitRuns(rawText);
  if (!runs.length) return null;
  let best = runs[0];
  for (const r of runs) {
    if (r.length > best.length) best = r;
  }
  return { address: toAddress12(best), number: best, source: 'longest' };
}

/**
 * 从「扫条码」得到的条码内容提取 12 位电表地址。
 *
 * 规则（2026-09 与现场确认，与 OCR 拍照通道不同）：
 *   条码扫出的数字串，**去掉最低位（末位校验位）**，
 *   再从剩余数字**往高位取 12 位**（即取最右边 12 位）。
 *
 * 例：条码 2210101000020212775353
 *     → 去末位 221010100002021277535
 *     → 取右 12 位 002021277535
 *
 * @param {string} barcode uni.scanCode 返回的条码内容
 * @returns {{address: string, number: string, source: 'barcode'}|null}
 */
export function extractAddressFromBarcode(barcode) {
  if (barcode === null || barcode === undefined) return null;
  const digits = String(barcode).replace(/\D/g, '');
  if (!digits) return null;
  const body = digits.slice(0, -1);   // 去掉最低位（末位校验位）
  if (!body) return null;
  return { address: toAddress12(body), number: digits, source: 'barcode' };
}

export default { extractMeterAddress, extractAddressFromBarcode, toAddress12, extractNoNumber };
