import { createSSRApp } from 'vue'
import App from './App.vue'
import { BluetoothManager } from './api/bluetooth-manager.js'
import dataProcessor from './api/data-processor.js'
import { initErrorTrap } from './common/error-trap.js'
import { initRuntimeLog } from './common/runtime-log.js'

export function createApp() {
	const app = createSSRApp(App)

	initErrorTrap(app)
	initRuntimeLog()

	// 四引擎与小程序端保持一致（App 端全部创建；掌机页只用 handheldBM）
	// ⚠️ 这段在小程序仓库里是 #ifdef MP-WEIXIN 包着的，App 端必须无条件执行，
	//    否则 $bluetoothManager 恒为 null，九个功能全部停在「请先连接设备」。
	const debugBM = new BluetoothManager('debug')
	const handheldBM = new BluetoothManager('handheld')
	const antiTheftBM = new BluetoothManager('antiTheft')
	const relayBM = new BluetoothManager('relay')
	uni.$debugBM = debugBM
	uni.$handheldBM = handheldBM
	uni.$antiTheftBM = antiTheftBM
	uni.$relayBM = relayBM
	app.config.globalProperties.$bluetoothManager = debugBM
	app.config.globalProperties.$dataProcessor = dataProcessor
	console.log('[四引擎] 已就绪')

	app.mixin({
		mounted() {
			const bm = this.$bluetoothManager
			console.log('[挂载] 引擎 =', bm && bm.instanceName)
		}
	})

	return { app }
}