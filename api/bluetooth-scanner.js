import { BluetoothManager } from "./bluetooth-manager";

// ★ 修复C: 运行时获取活跃BM实例，不再依赖legacy默认导出
function getActiveBM() {
  return uni.$debugBM || uni.$handheldBM || uni.$antiTheftBM;
}

class BluetoothScanner {
  /**
   * 扫描二维码并连接蓝牙设备
   * @returns {Promise} 连接结果
   */
  static async scanAndConnect() {
    try {
      // 调用uni.scanCode进行二维码扫描
      const scanResult = await new Promise((resolve, reject) => {
        uni.scanCode({
          success: (res) => resolve(res),
          fail: (error) => reject(error)
        });
      });

      // 打印扫描结果到控制台
      console.log('扫描结果:', scanResult);
      
      // 获取扫描结果中的设备名称
      const deviceName = scanResult.result;
      console.log('提取的设备名称:', deviceName);
      



      // 直接调用手动连接方式，使用原始MAC地址
      // 注释掉原来的连接逻辑
      // return await this.connectToDevice(macAddress);

      // 使用手动输入连接方式
      const bm = getActiveBM();
      const result = await this.connectByManualInput(deviceName);
      
      // 连接成功后触发全局事件，通知UI更新
      if (bm) {
        // 设置连接设备信息
        bm.setConnectedDeviceInfo(result.deviceId, '扫码连接设备');
        
        // 触发连接状态变化事件（在设置设备信息之后）
        bm.emit('connectionStateChange', true);
      }
      
      return result;
    } catch (error) {
      throw new Error(`扫码连接失败: ${error.message}`);
    }
  }

  /**
   * 通过设备名称连接蓝牙设备
   * @param {string} deviceName - 设备名称
   * @returns {Promise} 连接结果
   */
  static async connectToDeviceByName(deviceName) {
    const bm = getActiveBM();
    console.log('全局蓝牙管理器实例:', bm);
    
    if (!bm) {
      throw new Error('蓝牙管理器未初始化');
    }
    
    // 使用蓝牙管理器通过设备名称连接设备
    try {
      await bm.connectToDeviceByName(deviceName);
      return {
        success: true,
        deviceName: deviceName,
        message: '连接成功'
      };
    } catch (error) {
      throw new Error(`连接失败: ${error.message || error.errMsg || '未知错误'}`);
    }
  }

  /**
   * 手动输入MAC地址连接设备
   * @param {string} macAddress - MAC地址
   * @returns {Promise} 连接结果
   */
  static async connectByManualInput(deviceName) {
    const bm = getActiveBM();
    console.log('手动输入设备名称连接设备:', deviceName);
    //输出macAddress的格式
    console.log('设备名称格式:', typeof deviceName);
   
    try {
      // 连接设备
      return await bm.connectToDeviceByName(deviceName);
    } catch (error) {
      throw new Error(`手动连接失败: ${error.message}`);
    }
  }
}

export default BluetoothScanner;
