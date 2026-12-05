/**
 * 现场作业打卡工具：打卡上报 + 管理员查询
 * 复用微信云开发（work_service 云函数 + work_logs 集合）
 */
const FN = 'work_service';

function auth() {
  const user = uni.getStorageSync('userInfo');
  const token = uni.getStorageSync('token');
  return { username: (user && user.username) || '', token: token || '' };
}

/** 作业打卡：传入作业类型 + 经纬度 + 备注，云端逆地理后落库 */
export async function checkin(work_type, latitude, longitude, remark) {
  const { username, token } = auth();
  const res = await wx.cloud.callFunction({
    name: FN,
    data: { action: 'checkin', username, token, work_type, latitude, longitude, remark: remark || '' }
  });
  return res.result;
}

/** 管理员：查询全部打卡记录（含经纬度/地址，供地图总览） */
export async function listWorkLogs() {
  const { username, token } = auth();
  const res = await wx.cloud.callFunction({
    name: FN,
    data: { action: 'list', operator: username, token }
  });
  return res.result;
}
