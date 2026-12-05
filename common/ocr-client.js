// ============================================================
// 铭牌照片文字识别（OCR）客户端 —— 百度云「通用文字识别（标准版）」
//
// 为什么是百度云：微信小程序本身没有免费的拍照文字识别能力
// （微信官方 OCR 插件要在「微信服务市场」付费购买）。百度云
// 通用文字识别标准版有每月免费额度，注册后建一个应用即可拿到
// 两个 key，适合本项目这种内部工具的调用量。
//
// ── 启用步骤（一次性）──
//   1. 注册百度智能云 → 控制台「文字识别」→ 创建应用，
//      拿到 API Key 和 Secret Key，填到下面两个常量；
//   2. 小程序后台（mp.weixin.qq.com）→ 开发管理 → 开发设置 →
//      服务器域名 → request 合法域名加入 https://aip.baidubce.com
//      （开发阶段也可以在开发者工具里勾选「不校验合法域名」）；
//   3. 完成。未填 key 时，「拍铭牌照片识别」会弹配置指引，
//      「扫条码识别」不受影响（不依赖本文件）。
// ============================================================

const BAIDU_API_KEY = '';       // ← 填百度智能云 API Key
const BAIDU_SECRET_KEY = '';    // ← 填百度智能云 Secret Key

const TOKEN_URL = 'https://aip.baidubce.com/oauth/2.0/token';
const OCR_URL = 'https://aip.baidubce.com/rest/2.0/ocr/v1/accurate_basic';

// access_token 内存缓存（官方有效期 30 天，提前 1 小时刷新）
let _token = { value: '', expireAt: 0 };

/** 是否已完成配置（key 已填） */
export function isOcrConfigured() {
  return !!(BAIDU_API_KEY && BAIDU_SECRET_KEY);
}

/** 读本地图片为 base64（微信小程序） */
function readBase64(filePath) {
  return new Promise((resolve, reject) => {
    // #ifdef MP-WEIXIN
    try {
      const fsm = uni.getFileSystemManager();
      fsm.readFile({
        filePath,
        encoding: 'base64',
        success: r => resolve(r.data),
        fail: e => reject(new Error('读取照片失败: ' + (e.errMsg || '')))
      });
    } catch (e) {
      reject(new Error('读取照片失败: ' + e.message));
    }
    // #endif
    // #ifndef MP-WEIXIN
    reject(new Error('当前平台不支持本地文件读取，请在微信小程序端使用'));
    // #endif
  });
}

/** 获取（带缓存的）access_token */
function getAccessToken() {
  return new Promise((resolve, reject) => {
    if (_token.value && Date.now() < _token.expireAt) return resolve(_token.value);
    uni.request({
      url: TOKEN_URL,
      method: 'POST',
      header: { 'Content-Type': 'application/x-www-form-urlencoded' },
      data: 'grant_type=client_credentials'
        + '&client_id=' + encodeURIComponent(BAIDU_API_KEY)
        + '&client_secret=' + encodeURIComponent(BAIDU_SECRET_KEY),
      success: r => {
        const d = r.data || {};
        if (d.access_token) {
          _token = { value: d.access_token, expireAt: Date.now() + (((d.expires_in || 2592000) - 3600) * 1000) };
          resolve(d.access_token);
        } else {
          reject(new Error('获取access_token失败: ' + (d.error_description || d.error || '未知错误')));
        }
      },
      fail: e => reject(new Error('网络请求失败: ' + (e.errMsg || '')))
    });
  });
}

/**
 * 识别图片中的文字（通用印刷体·标准版，带位置不需要用基础版即可）。
 * @param {string} filePath uni.chooseImage 返回的本地路径
 * @returns {Promise<string>} 各行文本用 \n 拼接
 */
export function ocrImageText(filePath) {
  if (!isOcrConfigured()) {
    const err = new Error('尚未配置百度云 OCR 的 API Key');
    err.code = 'NO_CONFIG';
    return Promise.reject(err);
  }

  // 先压缩一次（铭牌照片原片动辄几 MB，压缩后识别更快也省流量；
  // 压缩失败不影响流程，退回用原图）
  const doCompress = () => new Promise(resolve => {
    uni.compressImage({
      src: filePath,
      quality: 60,
      success: r => resolve(r.tempFilePath || filePath),
      fail: () => resolve(filePath)
    });
  });

  return doCompress()
    .then(readBase64)
    .then(b64 => getAccessToken().then(token => ({ b64, token })))
    .then(({ b64, token }) => new Promise((resolve, reject) => {
      uni.request({
        url: OCR_URL + '?access_token=' + encodeURIComponent(token),
        method: 'POST',
        header: { 'Content-Type': 'application/x-www-form-urlencoded' },
        data: 'image=' + encodeURIComponent(b64),
        success: r => {
          const d = r.data || {};
          if (d.words_result && d.words_result.length) {
            resolve(d.words_result.map(w => w.words).join('\n'));
          } else if (d.error_code) {
            reject(new Error('OCR错误 ' + d.error_code + ': ' + (d.error_msg || '')));
          } else {
            reject(new Error('未识别到文字'));
          }
        },
        fail: e => reject(new Error('网络请求失败: ' + (e.errMsg || '')))
      });
    }));
}

export default { ocrImageText, isOcrConfigured };
