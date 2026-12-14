import XLSX from './xlsx.mini.js';

const protocols = new Map([
  ['1', 1], ['01', 1], ['DL/T645-1997', 1], ['2', 2], ['02', 2], ['645', 2],
  ['DL/T645-2007', 2], ['3', 3], ['03', 3], ['698', 3], ['DL/T698.45', 3]
]);
const clean = v => String(v ?? '').replace(/\s/g, '').toUpperCase();

export function parseNodeFile(buffer) {
  const bytes = new Uint8Array(buffer);
  const binary = (bytes[0] === 0x50 && bytes[1] === 0x4b) || (bytes[0] === 0xd0 && bytes[1] === 0xcf);
  let rows;
  try {
    // 文本按原字符串读取，避免 CSV 中带前导零的表号被推断为数字。
    const book = XLSX.read(bytes, { type: 'array', raw: true, codepage: 65001 });
    const sheet = book.Sheets[book.SheetNames[0]];
    if (!sheet) throw new Error();
    rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, blankrows: false, defval: '' });
  } catch (e) { throw new Error('文件解析失败，请使用 Excel、UTF-8 CSV 或 TXT'); }
  const header = (rows[0] || []).map(clean);
  let addr = header.findIndex(v => ['表号', '电表号', '通信地址', '地址', 'MAC'].includes(v));
  let proto = header.findIndex(v => ['协议', '协议类型', '规约', '规约类型'].includes(v));
  if (addr >= 0) rows.shift();
  else {
    if (binary) throw new Error('请在首行注明表号或 MAC 列');
    addr = 0;
    proto = 1;
  }
  const unique = new Map();
  for (const row of rows) {
    const mac = clean(row[addr]);
    const protocol = protocols.get(clean(row[proto]) || '2');
    if (!/^[0-9A-F]{12}$/.test(mac) || !protocol) continue;
    if (unique.has(mac) && unique.get(mac) !== protocol) throw new Error('同一表号存在不同规约，请核对文件');
    unique.set(mac, protocol);
  }
  const nodes = Array.from(unique, ([mac, protocol]) => ({ mac, protocol }));
  return { nodes, skipped: rows.length - nodes.length };
}
