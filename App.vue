<script>
import { trapError } from '@/common/error-trap.js'
import { rtlog } from '@/common/runtime-log.js'

export default {
  onLaunch() {
    console.log('App Launch')
    rtlog('APP', '启动')
    // 启动即初始化蓝牙适配器（真正开始扫描由掌机页的连接抽屉触发）
    uni.openBluetoothAdapter({
      success: () => { console.log('蓝牙适配器初始化成功') },
      fail: (err) => { console.error('蓝牙适配器初始化失败', err); rtlog('ERR', '蓝牙适配器初始化失败') }
    })
  },
  onShow() { rtlog('APP', '进入前台') },
  onHide() { rtlog('APP', '进入后台') },
  onError(err) { trapError(err, 'App.onError') },
  onUnhandledRejection(res) { trapError(res && res.reason ? res.reason : res, 'unhandledRejection') }
}
</script>

<style>
/* 全局样式（各页面自己 scoped） */
</style>