/**
 * 数据脱敏工具（上报云端前调用，数据不离开设备即脱敏）
 * 用途：隐藏明文表号/手机号/账号，同时保留分析价值（哈希可聚合去重、尾号可人工辨识）
 */

// 电表号脱敏：只保留后 N 位，前导打码。可读性好，便于后台快速辨识
export function maskMeter(addr, keepTail = 4) {
  const s = String(addr || '');
  if (!s) return '';
  if (s.length <= keepTail) return s;
  return '****' + s.slice(-keepTail);
}

// 电表号哈希：不可逆、同表结果稳定，用于跨表聚合/去重（隐藏明文）
export function hashMeter(addr, salt = '') {
  const str = String(salt) + String(addr || '').toUpperCase();
  let h = 5381;
  for (let i = 0; i < str.length; i++) {
    h = ((h << 5) + h + str.charCodeAt(i)) >>> 0; // djb2
  }
  return 'M' + h.toString(16).padStart(8, '0');
}

// 手机号：138****1234
export function maskPhone(phone) {
  const s = String(phone || '');
  if (s.length !== 11) return s;
  return s.slice(0, 3) + '****' + s.slice(-4);
}

// 账号名：只留首尾
export function maskUsername(name) {
  const s = String(name || '');
  if (s.length <= 2) return s;
  return s.slice(0, 1) + '***' + s.slice(-1);
}
