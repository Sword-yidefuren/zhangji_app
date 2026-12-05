/**
 * 日志 / 文本「复制 + 文件转发」公共模块
 * （packet-log 组件 / network.vue / param-config.vue / 各页导出按钮共用，避免各写一份）
 *
 * ── 本模块解决的三件事 ──
 *   1. formatLogEntries()   按「整条」边界组装日志文本，支持字符上限截断
 *   2. copyEntriesSmart()   把日志复制到剪贴板：超长自动整条截断 + 复制失败自动腰斩重试
 *      copyTextSmart()      复制任意单串文本（如 JSON），失败时可按调用方意愿降级到文件
 *   3. exportTextToFile()   写文件 + 转发/预览/仅保存，任一环节失败回落剪贴板
 *
 * ── 为什么要「失败后重试」而不是硬编码一个长度阈值 ──
 *   微信官方文档对 wx.setClipboardData 的 data **没有规定任何长度上限**（只有「必填、String」）。
 *   实测上限取决于「小程序 → 微信客户端 → 系统剪贴板」三层，随平台/系统/微信版本变化，
 *   网上流传的 1024 字节 / 10KB / 10MB 三种说法都【不是官方值】。
 *   所以这里【不判断「能不能复制」】，而是先按软阈值整条截断试一次，
 *   失败(fail)拿不到内容就按比例腰斩再试（最多 MAX_CLIPBOARD_RETRY 次），**跨机型自适配**。
 *
 * ── ⚠️ 截断必须落在「整条」边界上 ──
 *   绝对不要写 text.slice(0, N)。日志的「一条」通常是一整帧 HEX，
 *   从中间切断会让用户拿到半截报文，比「复制失败」更容易误导排查方向。
 *   本模块的截断一律以「条目」为单位，并在文本头部写明「共 X 条，本份仅含前 Y 条」。
 *
 * ── ⚠️ 文件名必须带时间戳 ──
 *   历史实现用过 '终端节点列表_YYYYMMDD.txt' 这种「只到天」的名字：同一天点两次会**覆盖**
 *   上一份，而上一份可能已经转发出去，用户回头找不到。统一走 buildTimestampedFileName()。
 *
 * ── ⚠️ uni.openDocument 的 fileType 取舍 ──
 *   官方文档列的 fileType 只有 doc/docx/xls/xlsx/ppt/pptx/pdf，并没有 txt/csv；
 *   但工程内既有的 txt 导出一直这么传且可用，故这里**沿用既有取值不变**（不改行为）。
 *   真正需要「转发给好友」时，优先走 wx.shareFileMessage（原生转发面板，不需要 fileType）。
 *
 * ── 与项目其它模块的约定一致 ──
 *   ESM 具名导出 + `@/common/log-export.js` 绝对路径；页面不得再自写复制/导出实现。
 *   本模块【不依赖 bluetooth-manager】，是纯工具函数，任何页面/组件都能直接用。
 */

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

function safeGetFileSystemManager() {
  try {
    if (typeof uni !== 'undefined' && typeof uni.getFileSystemManager === 'function') {
      return uni.getFileSystemManager();
    }
  } catch (e) { /* 忽略 */ }
  return null;
}

function safeDataPath() {
  try {
    if (typeof uni !== 'undefined' && uni.env && uni.env.USER_DATA_PATH) return uni.env.USER_DATA_PATH;
  } catch (e) { /* 忽略 */ }
  try {
    if (typeof wx !== 'undefined' && wx.env && wx.env.USER_DATA_PATH) return wx.env.USER_DATA_PATH;
  } catch (e) { /* 忽略 */ }
  return '';
}

function canShareFile() {
  return typeof wx !== 'undefined' && typeof wx.shareFileMessage === 'function';
}

function guessFileType(name) {
  const m = /\.([A-Za-z0-9]+)\s*$/.exec(String(name || ''));
  return m ? m[1].toLowerCase() : 'txt';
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

// ══════════════════════════════════════════════════════════════════
// 写文件 + 转发 / 预览 / 仅保存
// ══════════════════════════════════════════════════════════════════

/**
 * 把文本写成文件并交给用户处理。三种模式：
 *   'preview'（默认）写完用 uni.openDocument({showMenu:true}) 打开，右上角菜单可转发/保存
 *   'share'          写完优先 wx.shareFileMessage 直接弹微信转发面板；
 *                    shareFileMessage 不可用（如开发者工具）时自动退回 'preview'
 *   'save'           只写文件并提示，不做任何跳转
 * 写文件失败 / 打开失败 → 自动回落剪贴板。
 *
 * @param {string} text 文件内容
 * @param {string} [fileName] 完整文件名；不传则由 options.baseName + options.ext 生成带时间戳的名字
 * @param {Object} [options]
 * @param {'preview'|'share'|'save'} [options.mode='preview']
 * @param {string} [options.baseName='export'] 自动生成文件名时的主干
 * @param {string} [options.ext='txt']
 * @param {string} [options.fileType] 覆盖 uni.openDocument 的 fileType（默认按扩展名推断）
 * @param {string} [options.shareSuccessText='已转发']
 * @param {string} [options.shareFailText='文件已生成，可手动发送']
 * @param {string} [options.previewSuccessText='文件已生成']
 * @param {string} [options.saveText='已保存到本地']
 * @param {string} [options.clipboardSuccessText='已复制到剪贴板']
 * @param {string} [options.failText='导出失败']
 * @param {string} [options.emptyText='无数据可导出']
 */
export function exportTextToFile(text, fileName, options) {
  const opts = options || {};
  const mode = (opts.mode === 'share' || opts.mode === 'save') ? opts.mode : 'preview';

  if (!text) { toast(opts.emptyText || '无数据可导出'); return; }

  const name = fileName || buildTimestampedFileName(opts.baseName || 'export', opts.ext || 'txt');
  const fileType = opts.fileType || guessFileType(name);

  const fs = safeGetFileSystemManager();
  const dir = safeDataPath();
  if (!fs || !dir) { fallbackToClipboard(text, opts); return; }

  const filePath = dir + '/' + name;

  const openPreview = () => {
    try {
      uni.openDocument({
        filePath: filePath,
        fileType: fileType,
        showMenu: true,
        success: () => toast(opts.previewSuccessText || '文件已生成', 'success'),
        fail: (err) => {
          console.warn('[log-export] openDocument 失败', err);
          fallbackToClipboard(text, opts);
        }
      });
    } catch (e) {
      console.warn('[log-export] openDocument 异常', e);
      fallbackToClipboard(text, opts);
    }
  };

  fs.writeFile({
    filePath: filePath,
    data: text,
    encoding: 'utf-8',
    success: () => {
      if (mode === 'save') { toast(opts.saveText || '已保存到本地', 'success'); return; }

      if (mode === 'share') {
        if (!canShareFile()) { openPreview(); return; }
        wx.shareFileMessage({
          filePath: filePath,
          fileName: name,
          success: () => toast(opts.shareSuccessText || '已转发', 'success'),
          fail: (err) => {
            console.warn('[log-export] shareFileMessage 失败', err);
            toast(opts.shareFailText || '文件已生成，可手动发送');
          }
        });
        return;
      }

      openPreview();
    },
    fail: (err) => {
      console.warn('[log-export] writeFile 失败', err);
      fallbackToClipboard(text, opts);
    }
  });
}

function fallbackToClipboard(text, opts) {
  copyTextSmart(text, {
    successText: opts.clipboardSuccessText || '已复制到剪贴板',
    failText: opts.failText || '导出失败'
  });
}

/**
 * 同步版「写文件 + 直接弹微信转发面板」。
 *
 * ⚠️ 为什么需要同步版：wx.shareFileMessage 要求紧随用户 tap 手势调用。
 *   异步版 exportTextToFile 走 fs.writeFile 异步 success 回调后再调 shareFileMessage，
 *   在部分机型/微信版本上手势链已断，报
 *   「shareFileMessage:fail can only be invoked by user TAP gesture」——
 *   表现就是只弹「文件已生成」却不出现转发面板。
 *   本函数用 fs.writeFileSync 在手势链内同步写完、同步发起转发，绕开该限制。
 *
 * @param {string} text 文件内容
 * @param {string} [fileName] 完整文件名；不传则由 baseName/ext 生成带时间戳的名字
 * @param {Object} [options]
 * @param {string} [options.baseName='export'] 自动生成文件名时的主干
 * @param {string} [options.ext='txt']
 * @param {string} [options.shareSuccessText='已转发']
 * @param {string} [options.shareFailText='文件已生成，可手动发送']
 * @param {Function} [options.onShareFail] (err, filePath, name) => void；给了就接管失败处理（不再弹默认提示）
 */
export function exportTextToFileSync(text, fileName, options) {
  const opts = options || {};
  if (!text) { toast(opts.emptyText || '无数据可导出'); return; }

  const name = fileName || buildTimestampedFileName(opts.baseName || 'export', opts.ext || 'txt');
  const fs = safeGetFileSystemManager();
  const dir = safeDataPath();
  if (!fs || !dir) { fallbackToClipboard(text, opts); return; }
  const filePath = dir + '/' + name;

  // 二进制数据（如 xlsx 的 ArrayBuffer）只能写文件，写失败不能回落剪贴板
  const isBin = typeof ArrayBuffer !== 'undefined' && (text instanceof ArrayBuffer);
  try {
    if (isBin) fs.writeFileSync(filePath, text);
    else fs.writeFileSync(filePath, text, 'utf-8');
  } catch (e) {
    console.warn('[log-export] writeFileSync 失败', e);
    if (isBin) toast(opts.failText || '导出失败');
    else fallbackToClipboard(text, opts);
    return;
  }

  if (!canShareFile()) {
    // 无 shareFileMessage（开发者工具等）→ 打开预览，右上角菜单仍可转发/保存
    try {
      uni.openDocument({
        filePath: filePath,
        fileType: guessFileType(name),
        showMenu: true,
        success: () => toast(opts.previewSuccessText || '文件已生成', 'success'),
        fail: (e2) => { console.warn('[log-export] openDocument 失败', e2); fallbackToClipboard(text, opts); }
      });
    } catch (e) { fallbackToClipboard(text, opts); }
    return;
  }

  wx.shareFileMessage({
    filePath: filePath,
    fileName: name,
    success: () => toast(opts.shareSuccessText || '已转发', 'success'),
    fail: (err) => {
      console.warn('[log-export] shareFileMessage 失败', err && err.errMsg);
      if (typeof opts.onShareFail === 'function') { opts.onShareFail(err, filePath, name); return; }
      toast(opts.shareFailText || '文件已生成，可手动发送');
    }
  });
}
