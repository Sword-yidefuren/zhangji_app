/**
 * 用户鉴权服务
 * 基于微信云开发实现账号密码登录验证
 * 重构版本：使用 login_auth 云函数，支持付费状态检查
 */

class UserService {

  /**
   * 检查是否已登录
   * @returns {boolean}
   */
  static isLoggedIn() {
    const userInfo = uni.getStorageSync('userInfo')
    return !!userInfo
  }

  /**
   * 获取当前登录用户信息
   * @returns {Object|null}
   */
  static getCurrentUser() {
    const user = uni.getStorageSync('userInfo')
    return user || null
  }

  /**
   * 退出登录，清除本地登录态
   */
  static logout() {
    uni.removeStorageSync('userInfo')
    uni.removeStorageSync('auth_token')
    uni.reLaunch({
      url: '/pages/login/login'
    })
  }

  /**
   * 调用云函数验证登录（使用新的 login_auth 云函数）
   * @param {string} username - 账号
   * @param {string} password - 密码
   * @returns {Promise<Object>} 登录结果
   */
  static async login(username, password) {
    try {
      const res = await wx.cloud.callFunction({
        name: 'login_auth',
        data: { username, password }
      })
      return res.result
    } catch (error) {
      console.error('云函数调用失败:', error)
      throw error
    }
  }

  /**
   * 注册申请：提交账号名/手机号/密码/姓名/单位，等待管理员审批
   * @param {string} username 账号名（登录用，任意）
   * @param {string} phone 手机号
   * @param {string} password 密码
   * @param {string} realName 姓名
   * @param {string} company 单位信息
   * @returns {Promise<Object>}
   */
  static async register(username, phone, password, realName, company) {
    try {
      const res = await wx.cloud.callFunction({
        name: 'register',
        data: { username, phone, password, real_name: realName, company }
      })
      return res.result
    } catch (error) {
      console.error('注册云函数调用失败:', error)
      throw error
    }
  }

  /**
   * 管理员：列出待审批用户
   * @returns {Promise<Object>} { code, data: [{username, phone, real_name, company, create_time}] }
   */
  static async adminList() {
    return this._adminAction('list')
  }

  /**
   * 管理员：通过审批（默认同时开通服务 is_paid=true）
   * @param {string} username 目标账号
   */
  static async adminApprove(username) {
    return this._adminAction('approve', username)
  }

  /**
   * 管理员：拒绝审批
   * @param {string} username 目标账号
   */
  static async adminReject(username) {
    return this._adminAction('reject', username)
  }

  /** 管理员审批统一入口：带上当前登录账号 + token 供云函数鉴权 */
  static async _adminAction(action, username) {
    const user = this.getCurrentUser()
    const token = uni.getStorageSync('token')
    try {
      const res = await wx.cloud.callFunction({
        name: 'admin_approve',
        data: { operator: (user && user.username) || '', token: token || '', action, username: username || '' }
      })
      return res.result
    } catch (error) {
      console.error('admin_approve 调用失败:', error)
      throw error
    }
  }

  /**
   * 管理员：查询登录明细（逐条分页）
   * @param {number} page 页码（从1开始）
   * @param {number} pageSize 每页条数
   * @param {string} keyword 按用户名过滤（可选）
   * @returns {Promise<Object>} { code, data: { list, total, page, pageSize } }
   */
  static async queryLoginLogs(page = 1, pageSize = 20, keyword = '') {
    const user = this.getCurrentUser()
    const token = uni.getStorageSync('token')
    try {
      const res = await wx.cloud.callFunction({
        name: 'query_login_logs',
        data: {
          operator: (user && user.username) || '',
          token: token || '',
          page,
          pageSize,
          keyword: keyword || ''
        }
      })
      return res.result
    } catch (error) {
      console.error('query_login_logs 调用失败:', error)
      throw error
    }
  }
}

export default UserService
