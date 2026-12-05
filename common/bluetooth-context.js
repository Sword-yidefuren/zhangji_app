// ============================================================
// 蓝牙引擎上下文工具（纯函数，无 UI 依赖）
// 页面与组件复用：引擎路由分流 + 帧构建/解析 + 字节工具
// ============================================================

// 按当前页面路由返回对应蓝牙引擎单例（与 common/auth-check.js 的 beforeCreate 分流规则一致）
export function resolveBluetoothManager() {
  try {
    const pages = getCurrentPages();
    const currentPage = pages[pages.length - 1];
    const route = currentPage ? currentPage.route : '';
    if (route && route.indexOf('pages/anti-theft/') !== -1) return uni.$antiTheftBM;
    if (route && route.indexOf('pages/relay/') !== -1) return uni.$relayBM;
    if (route && route.indexOf('pages/handheld/') !== -1) return uni.$handheldBM;
    return uni.$debugBM;
  } catch (e) {
    return uni.$debugBM;
  }
}

// 组帧：[0x55][extChannel][funcCode][len高][len低][data...][cs]
// cs = (SUM(帧头..数据末尾)) ^ 0xFF
export function buildFrame(funcCode, dataBytes, extChannel) {
  const ch = extChannel || 0;
  const len = dataBytes.length;
  const frame = [0x55, ch, funcCode, (len >> 8) & 0xFF, len & 0xFF, ...dataBytes];
  const cs = (frame.reduce((a, b) => (a + b) & 0xFF, 0)) ^ 0xFF;
  frame.push(cs);
  return new Uint8Array(frame);
}

// Uint8Array → 空格分隔大写 HEX 字符串（供 sendCommandToDevice 使用）
export function bytesToHexStr(bytes) {
  return Array.from(bytes).map(b => b.toString(16).padStart(2, '0').toUpperCase()).join(' ');
}

// 字符串 → ASCII 字节（0xFB 蓝牙重命名要求 ASCII，最长15字符；含非 ASCII 返回 null）
export function asciiToBytes(str) {
  const bytes = [];
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    if (c > 0x7F) return null;
    bytes.push(c);
  }
  return bytes;
}

// 解析自定义帧：返回 { funcCode, data } 或 null（不完整/非法帧）
// hexStr 支持带空格或紧凑格式，兼容上行 AA 帧
export function parseFrame(hexStr) {
  if (!hexStr) return null;
  const hs = String(hexStr).replace(/\s/g, '').toUpperCase();
  if (!hs || hs.length % 2 !== 0) return null;
  const bytes = [];
  for (let i = 0; i < hs.length; i += 2) {
    const b = parseInt(hs.substr(i, 2), 16);
    if (isNaN(b)) return null;
    bytes.push(b);
  }
  if (bytes.length < 6) return null;
  const funcCode = bytes[2];
  const dataLen = (bytes[3] << 8) | bytes[4];
  const data = bytes.slice(5, 5 + dataLen);
  return { funcCode, data };
}
