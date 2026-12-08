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

	// 独立 App 只操作掌机。一个管理器对应一个底层 BLE 通知监听器；
	// 旧的四管理器写法在 App 端可能导致 BLE 事件监听互相覆盖或重复处理。
	const handheldBM = new BluetoothManager('handheld')
	uni.$handheldBM = handheldBM
	// 兼容仍按 debug 查找管理器的共享组件；指向同一实例，不再注册额外监听器。
	uni.$debugBM = handheldBM
	app.config.globalProperties.$bluetoothManager = handheldBM
	app.config.globalProperties.$dataProcessor = dataProcessor
	console.log('[掌机引擎] 已就绪')

	app.mixin({
		mounted() {
			const bm = this.$bluetoothManager
			console.log('[挂载] 引擎 =', bm && bm.instanceName)
		}
	})

	return { app }
}