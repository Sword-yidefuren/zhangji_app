import { saveDocument } from './android-documents.js';

/** 剪贴板软阈值（字符）。只用来决定「要不要先整条截断」，不作为「能否复制」的判据。 */
export const CLIPBOARD_SOFT_LIMIT_CHARS = 20000;

/** 复制失败后最多再腰斩重试几次 */
export const MAX_CLIPBOARD_RETRY = 3;

/** 腰斩重试时的下限：再小就没意义了，直接放弃并引导用户用「转发文件」 */
const MIN_CLIPBOARD_BUDGET = 1500;

/** 截断提示行预留的字符数（避免提示行把正文挤出去） */
const TRUNC_NOTE_RESERVE = 64;

// ══════════════════════════════════════════════════════════════════
// 内部小工具
// ══════════════════════════════════════════════════════════════════

function toast(title, icon) {
  try {
    uni.showToast({ title: String(title), icon: icon || 'none' });
  } catch (e) { /* 非页面上下文，忽略 */ }
}

function formatLogDate(date) {
  const d = date || new Date();
  const p = (n) => String(n).padStart(2, '0');
  return '' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate());
}

/** 默认的「一条日志」格式化（与 packet-log 面板显示格式保持一致） */
export function defaultEntryFormatter(entry, index) {
  const e = entry || {};
  const arrow = e.direction === 'SEND' ? '→ 发送' : '← 接收';
  let s = '[' + (index + 1) + '] ' + (e.time || '') + ' ' + arrow;
  if (e.funcDesc) s += ' 【' + e.funcDesc + '】';
  s += '\n    数据: ' + (e.data == null ? '' : e.data);
  return s;
}

// ══════════════════════════════════════════════════════════════════
// 文件名
// ══════════════════════════════════════════════════════════════════

/**
 * 生成带「年月日_时分秒」时间戳的文件名，避免同一天多次导出互相覆盖。
 * @param {string} base 文件名主干，如 '抓包日志' / '载波节点'
 * @param {string} ext  扩展名，如 'txt' / 'csv'（可带前导点）
 * @returns {string} 如 '抓包日志_20260918_173805.txt'
 */
export function buildTimestampedFileName(base, ext) {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  const stamp = formatLogDate(d) + '_' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
  const suffix = ext ? '.' + String(ext).replace(/^\./, '') : '';
  return (base || 'export') + '_' + stamp + suffix;
}

// ══════════════════════════════════════════════════════════════════
// 文本组装（按整条边界截断）
// ══════════════════════════════════════════════════════════════════

/**
 * 把日志条目数组组装成可复制/可写文件的文本。
 *
 * @param {Array} entries 日志条目数组
 * @param {Object} [options]
 * @param {string[]} [options.headerLines] 头部信息行（设备名/导出时间/条数等），与正文之间空一行
 * @param {string[]} [options.footerLines] 结尾行（如分隔线 + 「--- 日志结束 ---」）
 * @param {Function} [options.formatter]   单条格式化函数 (entry, index) => string，默认 defaultEntryFormatter
 * @param {number}   [options.maxChars]    字符上限；超出则按「整条」边界截断。不传 = 不截断
 * @param {string}   [options.emptyText]   无数据时的占位文案
 * @returns {{text: string, included: number, total: number, truncated: boolean}}
 */
export function formatLogEntries(entries, options) {
  const opts = options || {};
  const list = Array.isArray(entries) ? entries : [];
  const total = list.length;
  const headerLines = Array.isArray(opts.headerLines) ? opts.headerLines.filter(Boolean) : [];
  const footerLines = Array.isArray(opts.footerLines) ? opts.footerLines.filter(Boolean) : [];
  const formatter = typeof opts.formatter === 'function' ? opts.formatter : defaultEntryFormatter;
  const emptyText = opts.emptyText || '暂无数据';
  const rawMax = opts.maxChars;
  const maxChars = (typeof rawMax === 'number' && isFinite(rawMax) && rawMax > 0) ? rawMax : Infinity;

  const headerText = headerLines.length ? headerLines.join('\n') + '\n\n' : '';
  // 结尾行前补一个空行，与「每条日志之间空一行」的排版保持一致
  const footerText = footerLines.length ? '\n' + footerLines.join('\n') + '\n' : '';

  if (total === 0) {
    return { text: headerText + emptyText + '\n' + footerText, included: 0, total: 0, truncated: false };
  }

  // 预留截断提示行的位置
  let used = headerText.length + (maxChars === Infinity ? 0 : TRUNC_NOTE_RESERVE);
  const blocks = [];

  for (let i = 0; i < total; i++) {
    const block = formatter(list[i], i);
    const cost = block.length + (i === 0 ? 0 : 2); // 条目之间 '\n\n'
    if (maxChars !== Infinity && used + cost > maxChars) break;
    blocks.push(block);
    used += cost;
  }

  // 连一条都放不下时，至少保留第一条 —— 宁可略微超限，也不要出现「已复制前 0 条」
  if (blocks.length === 0) blocks.push(formatter(list[0], 0));

  const included = blocks.length;
  const truncated = included < total;

  let text = headerText;
  if (truncated) {
    text += '【已截断】共 ' + total + ' 条，本份仅含前 ' + included + ' 条\n\n';
  }
  text += blocks.join('\n\n') + '\n' + footerText;

  return { text: text, included: included, total: total, truncated: truncated };
}

// ══════════════════════════════════════════════════════════════════
// 复制到剪贴板
// ══════════════════════════════════════════════════════════════════

/**
 * 复制任意单串文本（例如 JSON）。不做截断 —— 截断 JSON 会变成非法结构。
 * 复制失败时若调用方给了 onFail，就交给调用方决定降级方式（一般是转去写文件）。
 *
 * @param {string} text
 * @param {Object} [options]
 * @param {string}   [options.successText='已复制']
 * @param {string}   [options.failText='复制失败，请改用「转发文件」']
 * @param {Function} [options.onSuccess]
 * @param {Function} [options.onFail] (res, text) => void；给了就不再弹默认失败提示
 */
export function copyTextSmart(text, options) {
  const opts = options || {};
  if (!text) { toast('无数据可复制'); return; }

  uni.setClipboardData({
    data: text,
    success: () => {
      toast(opts.successText || '已复制', 'success');
      if (typeof opts.onSuccess === 'function') opts.onSuccess(text);
    },
    fail: (res) => {
      console.warn('[log-export] 复制失败 长度=', text.length, 'errMsg=', res && res.errMsg);
      if (typeof opts.onFail === 'function') { opts.onFail(res, text); return; }
      toast(opts.failText || '复制失败，请改用「转发文件」');
    }
  });
}

/**
 * 复制「日志条目」到剪贴板：按整条边界截断，失败自动腰斩重试。
 *
 * @param {Array} entries
 * @param {Object} [options]
 * @param {Function} [options.build]     自定义组装器 (maxChars) => {text, included, total, truncated}；
 *                                       不传则用 formatLogEntries + headerLines/formatter。
 *                                       传了它就能复用页面/引擎已有的文本格式（如 bm.buildPacketLogExport），
 *                                       避免同一份格式被写两遍。
 * @param {string[]} [options.headerLines]
 * @param {Function} [options.formatter]
 * @param {number}   [options.maxChars]  首次尝试的字符预算，默认 CLIPBOARD_SOFT_LIMIT_CHARS
 * @param {string}   [options.successText='已复制']
 * @param {string}   [options.failText]  彻底失败时的文案
 * @param {Function} [options.onSuccess] (built) => void
 * @param {Function} [options.onFail]    (res, built) => void
 */
export function copyEntriesSmart(entries, options) {
  const opts = options || {};
  const list = Array.isArray(entries) ? entries : [];
  if (list.length === 0) { toast(opts.emptyText || '暂无可复制的数据'); return; }

  const buildFn = typeof opts.build === 'function'
    ? opts.build
    : (budget) => formatLogEntries(list, {
        headerLines: opts.headerLines,
        formatter: opts.formatter,
        emptyText: opts.emptyText,
        maxChars: budget
      });

  let budget = (typeof opts.maxChars === 'number' && opts.maxChars > 0)
    ? opts.maxChars
    : CLIPBOARD_SOFT_LIMIT_CHARS;
  let attempt = 0;

  const attemptCopy = () => {
    let built;
    try {
      built = buildFn(budget);
    } catch (e) {
      console.error('[log-export] 组装日志文本失败', e);
      toast(opts.failText || '复制失败');
      return;
    }
    if (!built || !built.text) { toast(opts.failText || '复制失败'); return; }

    uni.setClipboardData({
      data: built.text,
      success: () => {
        if (built.truncated) {
          // 关键 UX：明确告诉用户「不是全量」，别让他以为复制到的是完整日志
          toast('内容过长，已复制前 ' + built.included + ' 条（共 ' + built.total + ' 条）');
        } else {
          toast(opts.successText || '已复制', 'success');
        }
        if (typeof opts.onSuccess === 'function') opts.onSuccess(built);
      },
      fail: (res) => {
        attempt++;
        console.warn('[log-export] 复制失败 第' + attempt + '次 长度=', built.text.length,
          'errMsg=', res && res.errMsg);
        if (attempt < MAX_CLIPBOARD_RETRY && built.included > 1) {
          budget = Math.max(MIN_CLIPBOARD_BUDGET, Math.floor(budget / 2));
          attemptCopy();
          return;
        }
        if (typeof opts.onFail === 'function') { opts.onFail(res, built); return; }
        toast(opts.failText || '内容过长无法复制，请点「转发文件」');
      }
    });
  };

  attemptCopy();
}

// 旧页面沿用两个入口，系统选择保存位置和分享均为异步操作。
export async function exportTextToFile(data, fileName, options = {}) {
  if (!data) { toast(options.emptyText || '无数据可导出'); return; }
  const name = fileName || buildTimestampedFileName(options.baseName || 'export', options.ext || 'txt');
  try {
    await saveDocument(data, name, options.mode !== 'save');
  } catch (e) {
    console.warn('[文件导出]', e);
    toast(e.message || '文件保存失败');
  }
}

export const exportTextToFileSync = exportTextToFile;
