import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import XLSX from '../common/xlsx.mini.js';
import { parseNodeFile } from '../common/node-import.js';
import { openDocumentBytes, saveDocument } from '../common/android-documents.js';
import { exportTextToFileSync } from '../common/log-export.js';

const mac = '001581914064';
const text = value => new TextEncoder().encode(value).buffer;
const file = rows => {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), '搜表');
  return XLSX.write(book, { bookType: 'xlsx', type: 'array' });
};
for (const header of ['表号', '电表号', '通信地址']) {
  const bytes = file([['序号', header, '协议类型'], [1, mac, 'DL/T698.45']]);
  assert.deepEqual(parseNodeFile(bytes), { nodes: [{ mac, protocol: 3 }], skipped: 0 });
}
assert.deepEqual(parseNodeFile(text(`\ufeff表号,协议\r\n${mac},02\n${mac},645\nABC,1\n${mac},99`)), { nodes: [{ mac, protocol: 2 }], skipped: 3 });
assert.equal(parseNodeFile(text(mac + '\t01')).nodes[0].protocol, 1);
assert.equal(parseNodeFile(text(mac)).nodes[0].mac, mac);
assert.throws(() => parseNodeFile(text(`${mac},1\n${mac},2`)), /不同规约/);
assert.throws(() => parseNodeFile(file([['名称'], [mac]])), /首行/);

// 模拟 Android 选择器生命周期。桥接与存储提供方仍需真机验收。
let forwarded = 0, shared = 0, modal, closed = 0;
const old = () => forwarded++;
const main = { onActivityResult: old, startActivityForResult(intent, code) { this.code = code; }, startActivity() { shared++; } };
class Intent {
  addCategory() {} setType() {} putExtra() {} addFlags() {}
  static createChooser() { return {}; }
}
const chunks = [];
const output = { write: b => chunks.push(Buffer.from(b)), close: () => closed++, flush() {} };
const resolver = { openOutputStream: () => output };
globalThis.plus = { android: {
  runtimeMainActivity: () => main, importClass: () => Intent, newObject: () => output,
  invoke(obj, method, ...args) {
    if (method === 'getContentResolver') return resolver;
    if (method === 'decode') return Buffer.from(args[0], 'base64');
    return obj[method](...args);
  }
} };
globalThis.uni = { showModal: options => { modal = options; }, arrayBufferToBase64: b => Buffer.from(b).toString('base64') };
const pending = openDocumentBytes();
await assert.rejects(openDocumentBytes(), /上一次/);
main.onActivityResult(999, 0, null);
assert.equal(forwarded, 1);
main.onActivityResult(main.code, 0, null);
assert.equal(await pending, null);
assert.equal(main.onActivityResult, old);
const data = new Uint8Array(100000).map((_, i) => i % 256);
const save = exportTextToFileSync(data.subarray(4), '日志.xlsx');
main.onActivityResult(main.code, -1, { getData: () => 'content://test' });
await save;
assert.deepEqual(Buffer.concat(chunks), Buffer.from(data.subarray(4)));
assert.equal(shared, 0);
modal.success({ confirm: true });
assert.equal(shared, 1);
const txt = saveDocument('中文', '数据.txt', true);
main.onActivityResult(main.code, -1, { getData: () => 'content://test' });
await txt;
assert.equal(chunks.at(-1).toString(), '中文');
assert.equal(closed, 2);
assert.equal(main.onActivityResult, old);
const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const pages = JSON.parse(read('pages.json')).pages;
assert.equal(pages.length, 10);
for (const f of [...pages.map(p => p.path + '.vue'), 'components/packet-log.vue', 'api/bluetooth-manager.js', 'common/log-export.js']) {
  assert.doesNotMatch(read(f), /\bwx\.|uni\.(chooseMessageFile|getFileSystemManager|getMenuButtonBoundingClientRect)|autoCheckinOnConnect|uploadEvent/, f);
}
assert.doesNotMatch(read('manifest.json'), /EXTERNAL_STORAGE/);
console.log('离线入口、Excel/CSV/TXT、选择取消、模拟保存及分享通过');
