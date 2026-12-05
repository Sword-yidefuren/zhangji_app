/**
 * 事件上报工具：操作记录 / 抓包日志等上传到云端，供管理员在「云端数据」页查看下载
 * 复用微信云开发（event_service 云函数 + events 集合），脱敏在本地完成（表号自动转哈希+尾号）
 */
import { hashMeter, maskMeter } from '@/common/desensitize.js';

const FN = 'event_service';

function currentAuth() {
  const user = uni.getStorageSync('userInfo');
  const token = uni.getStorageSync('token');
  return {
    username: (user && user.username) || '',
    token: token || ''
  };
}

/**
 * 上传一条事件
 * @param {string} type      事件类型：'packet_log' 抓包日志 / 'operation' 操作记录 / 自定义
 * @param {string} title     标题（列表里展示）
 * @param {string} content   正文内容（抓包日志=完整文本，操作记录可留空）
 * @param {Object} [meta]    附加信息：{ deviceName, deviceId, logCount, truncated, meterAddr(会自动脱敏) }
 */
export async function uploadEvent(type, title, content, meta) {
  const { username, token } = currentAuth();
  const m = Object.assign({}, meta || {});

  // 脱敏：业务数据若带明文表号，自动转哈希 + 尾号，绝不落明文
  if (m.meterAddr) {
    m.meterAddrHash = hashMeter(m.meterAddr);
    m.meterAddrTail = maskMeter(m.meterAddr);
    delete m.meterAddr;
  }

  const res = await wx.cloud.callFunction({
    name: FN,
    data: {
      action: 'upload',
      username,
      token,
      type,
      title,
      content: content || '',
      deviceName: m.deviceName || '',
      deviceId: m.deviceId || '',
      logCount: m.logCount || 0,
      truncated: !!m.truncated,
      meta: m
    }
  });
  return res.result;
}

/** 管理员：分页列出事件（不含大字段 content） */
export async function listEvents(page = 1, pageSize = 20, type = '') {
  const { username, token } = currentAuth();
  const res = await wx.cloud.callFunction({
    name: FN,
    data: { action: 'list', operator: username, token, page, pageSize, type }
  });
  return res.result;
}

/** 管理员：取单条完整内容（含 content） */
export async function getEvent(id) {
  const { username, token } = currentAuth();
  const res = await wx.cloud.callFunction({
    name: FN,
    data: { action: 'get', operator: username, token, id }
  });
  return res.result;
}

/** 管理员：删除一条事件 */
export async function removeEvent(id) {
  const { username, token } = currentAuth();
  const res = await wx.cloud.callFunction({
    name: FN,
    data: { action: 'remove', operator: username, token, id }
  });
  return res.result;
}
