// Android Storage Access Framework。只使用用户本次选择的 URI，不申请全盘访问。
const MIME = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xls: 'application/vnd.ms-excel', txt: 'text/plain', csv: 'text/csv', json: 'application/json'
};
const MAX_IMPORT = 8 * 1024 * 1024;
let picking = false;

function choose(name, mime) {
  return new Promise((resolve, reject) => {
    if (typeof plus === 'undefined' || !plus.android) return reject(new Error('请在 Android 手机上使用文件功能'));
    if (picking) return reject(new Error('请先完成上一次文件选择'));
    const a = plus.android;
    const main = a.runtimeMainActivity();
    const Intent = a.importClass('android.content.Intent');
    const intent = new Intent(name ? Intent.ACTION_CREATE_DOCUMENT : Intent.ACTION_OPEN_DOCUMENT);
    intent.addCategory(Intent.CATEGORY_OPENABLE);
    intent.setType(mime);
    if (name) intent.putExtra(Intent.EXTRA_TITLE, name);
    const code = name ? 18531 : 18532;
    const previous = main.onActivityResult;
    const restore = () => {
      picking = false;
      main.onActivityResult = previous || null;
    };
    picking = true;
    try {
      main.onActivityResult = (request, result, data) => {
        if (request !== code) {
          if (typeof previous === 'function') previous.call(main, request, result, data);
          return;
        }
        try {
          restore();
          if (result === 0) return resolve(null);
          const uri = result === -1 && data && a.invoke(data, 'getData');
          if (!uri) throw new Error('未获取到文件地址');
          resolve({ a, main, Intent, uri, resolver: a.invoke(main, 'getContentResolver') });
        } catch (e) { reject(e); }
      };
      main.startActivityForResult(intent, code);
    } catch (e) { restore(); reject(new Error('无法启动系统文件选择器')); }
  });
}

// 用 Java 通道传递原始字节，避免 content:// 转路径和逐字节跨桥调用。
export async function openDocumentBytes() {
  const doc = await choose(null, '*/*');
  if (!doc) return null;
  const { a, resolver, uri } = doc;
  const input = a.invoke(resolver, 'openInputStream', uri);
  if (!input) throw new Error('无法读取所选文件');
  try {
    const bytes = a.newObject('java.io.ByteArrayOutputStream');
    const encoder = a.newObject('android.util.Base64OutputStream', bytes, 2);
    const source = a.invoke('java.nio.channels.Channels', 'newChannel', input);
    const sink = a.invoke('java.nio.channels.Channels', 'newChannel', encoder);
    const buffer = a.invoke('java.nio.ByteBuffer', 'allocate', 65536);
    let total = 0;
    try {
      while (true) {
        const n = a.invoke(source, 'read', buffer);
        if (n === -1) break;
        if (!(n > 0)) throw new Error('文件读取中断');
        total += n;
        if (total > MAX_IMPORT) throw new Error('请选择不超过 8 MB 的文件');
        a.invoke(buffer, 'flip');
        if (a.invoke(sink, 'write', buffer) !== n) throw new Error('文件读取不完整');
        a.invoke(buffer, 'clear');
      }
    } finally { a.invoke(sink, 'close'); }
    if (!total) throw new Error('文件为空');
    const result = uni.base64ToArrayBuffer(a.invoke(bytes, 'toString', 'US-ASCII'));
    if (result.byteLength !== total) throw new Error('文件读取不完整');
    return result;
  } finally { a.invoke(input, 'close'); }
}

function share({ a, main, Intent, uri }, mime) {
  const intent = new Intent(Intent.ACTION_SEND);
  intent.setType(mime);
  intent.putExtra(Intent.EXTRA_STREAM, uri);
  intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
  main.startActivity(Intent.createChooser(intent, '分享文件'));
}

export async function saveDocument(data, name, offerShare) {
  const mime = MIME[name.split('.').pop().toLowerCase()] || 'application/octet-stream';
  const doc = await choose(name, mime);
  if (!doc) return;
  const { a, resolver, uri } = doc;
  const output = a.invoke(resolver, 'openOutputStream', uri, 'wt');
  if (!output) throw new Error('无法写入所选位置');
  try {
    if (typeof data === 'string') {
      const writer = a.newObject('java.io.OutputStreamWriter', output, 'UTF-8');
      a.invoke(writer, 'write', data);
      a.invoke(writer, 'flush');
    } else {
      const buffer = ArrayBuffer.isView(data) ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) : data;
      for (let i = 0; i < buffer.byteLength; i += 49152) {
        const chunk = uni.arrayBufferToBase64(buffer.slice(i, i + 49152));
        a.invoke(output, 'write', a.invoke('android.util.Base64', 'decode', chunk, 2));
      }
    }
    a.invoke(output, 'flush');
  } finally { a.invoke(output, 'close'); }
  if (!offerShare) return uni.showToast({ title: '文件已保存', icon: 'success' });
  uni.showModal({ title: '文件已保存', content: name, confirmText: '分享', cancelText: '完成',
    success: ({ confirm }) => {
      if (!confirm) return;
      try { share(doc, mime); } catch (e) { uni.showToast({ title: '请从文件管理器分享已保存的文件', icon: 'none' }); }
    }
  });
}
