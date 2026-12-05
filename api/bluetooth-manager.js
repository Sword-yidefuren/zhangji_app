

// 抓包日志的文本格式化统一收口到公共模块（本文件只提供蓝牙侧才有的头部/结尾上下文）
import { formatLogEntries } from '@/common/log-export.js';
// 会话记忆：把「上次成功连接的设备」按引擎名落盘，供设备页 onLoad 静默重连
// （见 common/ble-session.js；写在这里而不是面板里，是为了覆盖所有连接入口）
import { rememberLastDevice } from '@/common/ble-session.js';
// 报文自动上报云端：所有蓝牙交互报文批量上传（不依赖页面是否有抓包日志界面）
import { uploadEvent } from '@/common/event-report.js';
// 蓝牙连接自动打卡：连接成功即上报一次位置，弥补忘记手动打卡的空白（30分钟冷却）
import { autoCheckinOnConnect } from '@/common/auto-checkin.js';
// 运行日志：收发帧 / 收帧校验失败 都记一条，供「运行日志」页统一导出（不依赖页面是否开着抓包面板）
import { rtlog } from '@/common/runtime-log.js';

/** 运行日志用：压成长短格式（HEX 去空格 + 截断），避免长帧把日志冲爆 */
function _rtFrame(hex) {
  const s = String(hex || '').replace(/\s/g, '');
  return s.length > 160 ? s.slice(0, 160) + `…(${s.length / 2}B)` : s;
}

class BluetoothManager {
  constructor(name = 'default') {
    this.instanceName = name; // 实例名称，用于双引擎隔离日志
    this.connectedDevice = null; // 当前连接的设备ID
    this.connectedDeviceName = null; // 当前连接的设备名称
    this.isConnected = false; // 连接状态
    this.deviceList = []; // 设备列表
    this.deviceInfoMap = new Map(); // 设备信息映射表，用于存储设备ID和设备名称的对应关系
    this.services = []; // 存储设备的服务列表
    this.characteristics = new Map(); // 存储每个服务的特征值
    this.onDataReceivedCallback = null; // 数据接收回调函数
    this.onConnectionStateChangeCallback = null; // 连接状态变化回调函数
    this.eventListeners = new Map(); // 事件监听器列表，用于支持多页面数据处理
    this.deviceCache = {}; // 设备服务和特征值缓存

    // ===== 网络状态（NTB同步状态）=====
    this.networkStatus = null; // 网络状态：{ connected: boolean, nid: string, macAddress: string }

    // ===== 抓包日志功能 =====
    this.packetLog = []; // 抓包日志数组
    this.packetLogEnabled = true; // 是否启用抓包日志
    this.packetLogMaxSize = 500; // 最大日志条数

    // ===== 报文自动上报云端 =====
    // 所有蓝牙交互报文进入 uploadBuffer，定时批量上传（与页面是否有抓包日志界面无关）
    this.autoUploadEnabled = true;
    this.uploadBuffer = [];        // 待上传报文队列
    this.uploadBufferMax = 500;    // 上传持续失败时的内存保护上限（丢最旧）
    this.autoUploadBatchSize = 200; // 单次上传条数上限（防超云函数 1MB 限制）
    this._autoUploadTimer = null;
    this._autoUploading = false;

    // ===== 接收帧拼接缓冲区 =====
    // BLE单包MTU限制导致长帧被切分包传输，在此缓冲区拼接完整帧后再分发
    this.recvBuffer = new Uint8Array(0); // 原始字节缓冲区
    this.recvBufferTimeout = null; // 超时清理定时器
    this.RECV_BUFFER_TIMEOUT_MS = 30000; // 超时时间（毫秒），超时后强制清空缓冲区（大帧回包需充足的拼合时间）
    this.aaFilterEnabled = true; // AA帧头过滤开关，默认开启；关闭后放行所有帧头用于调试

    // 监听蓝牙连接状态变化
    this.initBLEEventListeners();
    // 初始化特征值变化监听器
    this.initBLECharacteristicListener();
  }

  // 初始化蓝牙事件监听
  initBLEEventListeners() {
    // 监听蓝牙连接状态变化
    uni.onBLEConnectionStateChange((res) => {
      console.log(`[${this.instanceName}] 蓝牙连接状态变化:`, res);
      if (!res.connected) {
        // 连接断开：先把残余报文批量上报（在清空设备信息前取到设备上下文）
        this._flushAutoUpload();
        this.connectedDevice = null;
        this.connectedDeviceName = null;
        this.isConnected = false;
        this.services = [];
        this.characteristics.clear();
        // 清空接收缓冲区
        this.clearRecvBuffer();
      } else {
        // 连接建立
        this.connectedDevice = res.deviceId;
        this.isConnected = true;
      }
      // 运行日志：连接/断开是排查「抄不到表」时最关键的时间锚点
      rtlog('BIZ', `[${this.instanceName}] 蓝牙${this.isConnected ? '已连接 ' + (res.deviceId || '') : '已断开'}`);

      // 如果设置了连接状态变化回调函数，则调用它
      if (this.onConnectionStateChangeCallback) {
        this.onConnectionStateChangeCallback(this.isConnected);
      }

      // 触发连接状态变化事件
      this.emit('connectionStateChange', this.isConnected);
    });
  }

  // 初始化特征值变化监听器
  initBLECharacteristicListener() {
    // 监听特征值变化，获取设备返回的数据
    uni.onBLECharacteristicValueChange((res) => {
      console.log(`[${this.instanceName}] === 蓝牙特征值变化事件 ===`);
      console.log('特征值变化原始数据:', res);
      console.log('设备ID:', res.deviceId);
      console.log('服务ID:', res.serviceId);
      console.log('特征值ID:', res.characteristicId);

      //  帧拼接逻辑：先缓存，拼出完整帧再分发 
      const completeFrames = this.appendToRecvBuffer(res.value);

      if (completeFrames.length === 0) {
        // 分包续传，帧还没拼完，不分发
        console.log('[帧拼接] 数据不足，等待续传...');
        console.log('========================');
        return;
      }

      // 逐帧处理完整的帧
      for (const frame of completeFrames) {
        const receivedData = this.bytesToHexStr(frame);
        console.log('=== 接收到完整帧 ===');
        console.log('完整帧数据:', receivedData);
        console.log('数据接收时间:', new Date().toLocaleString());

        // 记录完整帧到抓包日志（不再是分包的碎片）
        this.addPacketLog('RECV', receivedData, res.deviceId);
        // 运行日志（常开，不受抓包日志开关影响）
        rtlog('BLE', `RX ${_rtFrame(receivedData)}`);

        // 如果设置了回调函数，则调用它
        if (this.onDataReceivedCallback) {
          console.log('调用数据接收回调函数');
          // 回调需要传 ArrayBuffer（兼容现有页面逻辑）
          this.onDataReceivedCallback(receivedData);
        } else {
          console.log('警告: 未设置数据接收回调函数');
        }

        // 触发数据接收事件，将数据分发到所有订阅者（保留兼容旧代码）
        this.emit('dataReceived', {
          deviceId: res.deviceId,
          serviceId: res.serviceId,
          characteristicId: res.characteristicId,
          value: frame.buffer.slice(frame.byteOffset, frame.byteOffset + frame.byteLength),
          data: receivedData
        });

        //  全局广播：无视 BLE 双引擎实例隔离，通知所有页面 
        // 解决 debugBM / handheldBM 双实例下 uni.onBLECharacteristicValueChange
        // 回调被后初始化的实例劫持，导致 A 页面发指令后 B 实例截获回包并丢弃的问题。
        console.log('[底层大喇叭] 广播完整帧:', receivedData);
        uni.$emit('GLOBAL_BLE_DATA_RECEIVED', {
          value: frame.buffer.slice(frame.byteOffset, frame.byteOffset + frame.byteLength),
          hexString: receivedData,
          deviceId: this.connectedDevice
        });
      }

      console.log('========================');
    });
  }

  /**
   *  公共接收管道：供页面级 onBLECharacteristicValueChange 调用
   * 解决 uni.onBLECharacteristicValueChange 被页面生命周期覆盖后，
   * 蓝牙管理器无法进行帧拼接/收包日志/全局广播的问题。
   * @param {ArrayBuffer} ab - BLE notify 返回的原始 ArrayBuffer
   * @param {string} deviceId - 可选的设备ID（覆盖内部 connectedDevice）
   */
  processReceivedValue(ab, deviceId) {
    const completeFrames = this.appendToRecvBuffer(ab);
    if (completeFrames.length === 0) return;
    for (const frame of completeFrames) {
      const receivedData = this.bytesToHexStr(frame);
      this.addPacketLog('RECV', receivedData, deviceId || this.connectedDevice);
      rtlog('BLE', `RX ${_rtFrame(receivedData)}`);
      if (this.onDataReceivedCallback) {
        this.onDataReceivedCallback(receivedData);
      }
      this.emit('dataReceived', {
        deviceId: deviceId || this.connectedDevice,
        value: frame.buffer.slice(frame.byteOffset, frame.byteOffset + frame.byteLength),
        data: receivedData
      });
      //  已删除 uni.$emit('GLOBAL_BLE_DATA_RECEIVED')
      // 全局广播只在 initBLECharacteristicListener（硬件原生回调）中触发一次
      // 此处若再广播会形成无限循环
    }
  }

  // 设置数据接收回调函数（保持兼容性）
  setOnDataReceivedCallback(callback) {
    this.onDataReceivedCallback = callback;
  }

  // 设置连接状态变化回调函数（保持兼容性）
  setOnConnectionStateChangeCallback(callback) {
    this.onConnectionStateChangeCallback = callback;
  }

  // 事件总线：订阅事件
  on(event, callback) {
    if (!this.eventListeners.has(event)) {
      this.eventListeners.set(event, []);
    }
    this.eventListeners.get(event).push(callback);
  }

  // 事件总线：取消订阅事件
  off(event, callback) {
    if (!this.eventListeners.has(event)) return;

    const callbacks = this.eventListeners.get(event);
    const index = callbacks.indexOf(callback);
    if (index > -1) {
      callbacks.splice(index, 1);
    }
  }

  // 事件总线：触发事件
  emit(event, data) {
    if (!this.eventListeners.has(event)) return;

    const callbacks = this.eventListeners.get(event);
    callbacks.forEach(callback => {
      try {
        callback(data);
      } catch (error) {
        console.error(`事件 ${event} 的回调函数执行出错:`, error);
      }
    });
  }

  // 将ArrayBuffer转换为字符串
  bufferToString(buffer) {
    const bytes = new Uint8Array(buffer);
    const hexString = Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join(' ').toUpperCase();
    return hexString;
  }

  // 连接设备（通过设备ID）
  async connectToDevice(deviceId) {
    return new Promise((resolve, reject) => {
      console.log('开始连接设备:', deviceId);
      
      // 如果当前已连接其他设备，先断开当前连接
      if (this.isConnected && this.connectedDevice && this.connectedDevice !== deviceId) {
        console.log('当前已连接其他设备，先断开当前连接');
        this.disconnectDevice()
          .then(() => {
            console.log('已断开当前设备，开始连接新设备');
            this.createBLEConnection(deviceId, resolve, reject);
          })
          .catch((err) => {
            console.error('断开当前设备失败', err);
            // 即使断开失败，也尝试连接新设备
            this.createBLEConnection(deviceId, resolve, reject);
          });
      } else {
        // 直接连接设备
        this.createBLEConnection(deviceId, resolve, reject);
      }
    });
  }

  // 通过设备名称连接设备
  connectToDeviceByName(deviceName) {
    return new Promise((resolve, reject) => {
      // 在设备信息映射表中查找设备ID
      for (let [deviceId, deviceInfo] of this.deviceInfoMap) {
        if (deviceInfo.name === deviceName) {
          // 找到匹配的设备名称，使用设备ID连接
          console.log(`通过设备名称找到设备ID: ${deviceId}，开始连接`);
          this.connectToDevice(deviceId)
            .then(resolve)
            .catch(reject);
          return;
        }
      }
      
      // 如果在映射表中找不到，则在已连接设备中查找
      if (this.connectedDeviceName === deviceName && this.connectedDevice) {
        console.log(`通过设备名称找到已连接设备ID: ${this.connectedDevice}，开始连接`);
        this.connectToDevice(this.connectedDevice)
          .then(resolve)
          .catch(reject);
        return;
      }
      
      // 未找到匹配的设备
      reject(new Error(`未找到名称为 "${deviceName}" 的设备`));
    });
  }

  // 创建蓝牙连接的实际实现
  createBLEConnection(deviceId, resolve, reject) {
    uni.createBLEConnection({
      deviceId: deviceId,
      success: (res) => {
        console.log('连接成功', res);
        this.connectedDevice = deviceId;
        this.isConnected = true;

        // 协商大 MTU，解决 iOS 20 字节限制导致长指令丢包
        setTimeout(() => {
          uni.setBLEMTU({
            deviceId,
            mtu: 128,
            success: (mtuRes) => console.log('【MTU协商成功】当前通道最大单包:', mtuRes.mtu),
            fail: (err) => console.warn('【MTU协商失败】将使用默认分包:', err)
          });
        }, 500);

        // 调用连接状态变化回调函数
        if (this.onConnectionStateChangeCallback) {
          this.onConnectionStateChangeCallback(this.isConnected);
        }

        // 触发连接状态变化事件
        this.emit('connectionStateChange', this.isConnected);

        // 记下本次连接的设备（供下次进页面静默重连）。
        // 设备名这时可能还没拿到（面板随后会调 setConnectedDeviceInfo 补写一次），
        // 没有名字就存空串，rememberLastDevice 内部会保留旧名字、不会被冲掉。
        const _devInfo = this.deviceInfoMap.get(deviceId);
        rememberLastDevice(
          this.instanceName,
          deviceId,
          (_devInfo && _devInfo.name) || this.connectedDeviceName || ''
        );

        // 连接成功 → 自动打卡一次（fire-and-forget，内部有 30 分钟冷却，
        // 不会因频繁重连刷屏；未登录/冷却期/网络异常均静默跳过）
        autoCheckinOnConnect().catch(() => {});

        // 连接成功后自动获取服务和特征值
        this.getDeviceServicesAndCharacteristics(deviceId)
          .then(() => {
            console.log('获取服务和特征值完成');
            resolve(res);
          })
          .catch((err) => {
            console.error('获取服务和特征值失败', err);
            // 即使获取服务失败，也认为连接成功
            resolve(res);
          });
      },
      fail: (err) => {
        console.error('连接设备失败', err);
        // 连接失败时更新状态
        this.isConnected = false;
        if (this.onConnectionStateChangeCallback) {
          this.onConnectionStateChangeCallback(this.isConnected);
        }
        // 触发连接状态变化事件
        this.emit('connectionStateChange', this.isConnected);
        reject(err);
      }
    });
  }

  // 获取设备服务和特征值
  getDeviceServicesAndCharacteristics(deviceId) {
    return new Promise((resolve, reject) => {
      uni.getBLEDeviceServices({
        deviceId: deviceId,
        success: (servicesRes) => {
          console.log('获取服务成功', servicesRes);
          this.services = servicesRes.services || [];

          // 获取每个服务的特征值
          const characteristicPromises = this.services.map(service => {
            return this.getCharacteristicsForService(deviceId, service.uuid);
          });

          Promise.all(characteristicPromises)
            .then(() => {
              resolve();
            })
            .catch((err) => {
              console.error('获取特征值时发生错误', err);
              resolve(); // 即使部分特征值获取失败，也继续执行
            });
        },
        fail: (err) => {
          console.error('获取服务失败', err);
          reject(err);
        }
      });
    });
  }

  // 获取指定服务的特征值
  getCharacteristicsForService(deviceId, serviceId) {
    return new Promise((resolve, reject) => {
      uni.getBLEDeviceCharacteristics({
        deviceId: deviceId,
        serviceId: serviceId,
        success: (charRes) => {
          console.log(`获取服务 ${serviceId} 的特征值成功`, charRes);
          this.characteristics.set(serviceId, charRes.characteristics || []);

          // 启用通知（如果有可通知的特征值）
          this.enableNotifications(deviceId, serviceId, charRes.characteristics || []);
          resolve();
        },
        fail: (err) => {
          console.error(`获取服务 ${serviceId} 的特征值失败`, err);
          this.characteristics.set(serviceId, []);
          resolve(); // 即使单个服务的特征值获取失败，也不影响其他服务
        }
      });
    });
  }

  // 启用通知
  enableNotifications(deviceId, serviceId, characteristics) {
    console.log('尝试启用通知，设备ID:', deviceId, '服务ID:', serviceId);
    characteristics.forEach(characteristic => {
      console.log('处理特征值:', characteristic);
      if (characteristic.properties.notify || characteristic.properties.indicate) {
        console.log('启用通知: 服务=' + serviceId + ', 特征值=' + characteristic.uuid);
        uni.notifyBLECharacteristicValueChange({
          deviceId: deviceId,
          serviceId: serviceId,
          characteristicId: characteristic.uuid,
          state: true,
          success: () => {
            console.log(`启用通知成功: 服务=${serviceId}, 特征值=${characteristic.uuid}`);
          },
          fail: (err) => {
            console.error(`启用通知失败: 服务=${serviceId}, 特征值=${characteristic.uuid}`, err);
          }
        });
      }
    });
  }

  // 断开连接
  disconnectDevice() {
    return new Promise((resolve, reject) => {
      if (!this.connectedDevice) {
        resolve();
        return;
      }

      uni.closeBLEConnection({
        deviceId: this.connectedDevice,
        success: (res) => {
          console.log('断开连接成功', res);
        this.connectedDevice = null;
        this.connectedDeviceName = null;
        this.isConnected = false;
        this.services = [];
        this.characteristics.clear();
        
        // 清除设备缓存
        this.clearAllDeviceCache();
        // 清空接收缓冲区
        this.clearRecvBuffer();

        // 调用连接状态变化回调函数
        if (this.onConnectionStateChangeCallback) {
          this.onConnectionStateChangeCallback(this.isConnected);
        }

        // 触发连接状态变化事件
        this.emit('connectionStateChange', this.isConnected);

        resolve(res);
      },
      fail: (err) => {
        console.error('断开连接失败', err);
        // 即使断开失败，我们也重置状态
        this.connectedDevice = null;
        this.connectedDeviceName = null;
        this.isConnected = false;
        this.services = [];
        this.characteristics.clear();
        
        // 清除设备缓存
        this.clearAllDeviceCache();
        // 清空接收缓冲区
        this.clearRecvBuffer();

          // 调用连接状态变化回调函数
          if (this.onConnectionStateChangeCallback) {
            this.onConnectionStateChangeCallback(this.isConnected);
          }

          // 触发连接状态变化事件
          this.emit('connectionStateChange', this.isConnected);

          reject(err);
        }
      });
    });
  }
  
  /**
   * 清除所有设备缓存
   */
  clearAllDeviceCache() {
    this.deviceCache = {};
  }
  
  /**
   * 清除指定设备的缓存
   * @param {string} deviceId - 设备ID
   */
  clearDeviceCache(deviceId) {
    if (this.deviceCache && this.deviceCache[deviceId]) {
      delete this.deviceCache[deviceId];
    }
  }

  // 获取连接状态
  getConnectionStatus() {
    return {
      connectedDevice: this.connectedDevice,
      connectedDeviceName: this.connectedDeviceName,
      isConnected: this.isConnected,
      services: this.services,
      characteristics: this.characteristics
    };
  }

  // ===== 网络状态管理（NTB同步状态）=====

  /**
   * 更新网络状态（NTB同步状态）
   * @param {Object} status - 网络状态对象 { connected: boolean, nid: string, macAddress: string }
   */
  updateNetworkStatus(status) {
    this.networkStatus = status;
    console.log('网络状态已更新:', status);
  }

  /**
   * 获取网络状态
   * @returns {Object|null} 网络状态对象 { connected: boolean, nid: string, macAddress: string }
   */
  getNetworkStatus() {
    return this.networkStatus;
  }

  /**
   * 检查网络是否已同步（NTB同步完成）
   * @returns {boolean}
   */
  isNetworkSynced() {
    return this.networkStatus && this.networkStatus.connected === true;
  }

  // 检查连接是否仍然有效
  checkConnection() {
    return new Promise((resolve) => {
      // 检查是否有连接的设备
      if (!this.isConnected || !this.connectedDevice) {
        resolve(false);
        return;
      }

      // 尝试获取设备的服务来验证连接是否仍然有效
      uni.getBLEDeviceServices({
        deviceId: this.connectedDevice,
        success: () => {
          // 能够获取到服务，说明连接仍然有效
          resolve(true);
        },
        fail: () => {
          // 获取服务失败，说明连接可能已断开
          this.isConnected = false;
          this.connectedDevice = null;
          this.connectedDeviceName = null;
          this.services = [];
          this.characteristics.clear();
          
          // 清除设备缓存
          this.clearAllDeviceCache();

          // 调用连接状态变化回调函数
          if (this.onConnectionStateChangeCallback) {
            this.onConnectionStateChangeCallback(this.isConnected);
          }

          // 触发连接状态变化事件
          this.emit('connectionStateChange', this.isConnected);

          resolve(false);
        }
      });
    });
  }

  // 设置连接状态
  setConnectionStatus(deviceId, connected) {
    this.connectedDevice = deviceId;
    this.isConnected = connected;
  }

  // 设置连接的设备信息
  setConnectedDeviceInfo(deviceId, deviceName) {
    this.connectedDevice = deviceId;
    this.connectedDeviceName = deviceName;
    // 同时存储到设备信息映射表中
    this.deviceInfoMap.set(deviceId, {
      deviceId: deviceId,
      name: deviceName
    });
    // 名字到手后补写一次会话记忆（createBLEConnection 成功时可能还拿不到名字）
    rememberLastDevice(this.instanceName, deviceId, deviceName);
  }

  // 获取设备信息
  getDeviceInfo(deviceId) {
    return this.deviceInfoMap.get(deviceId);
  }

  // 获取当前连接的设备
  getConnectedDevice() {
    return this.connectedDevice;
  }

  // 检查设备是否连接（用于页面调用）
  checkDeviceConnection() {
    try {
      // 检查是否有连接的设备
      if (!this.isConnected || !this.connectedDevice) {
        console.log('设备未连接');
        uni.showToast({
          title: '设备未连接',
          icon: 'none'
        });
        return false;
      }

      return true;
    } catch (error) {
      console.error('检查设备连接状态时发生错误:', error);
      uni.showToast({
        title: '检查连接状态出错',
        icon: 'none'
      });
      return false;
    }
  }

  // 主动检查连接状态
  checkConnectionState(deviceId) {
    return new Promise((resolve, reject) => {
      uni.getBLEDeviceCharacteristics({
        deviceId: deviceId,
        serviceId: '', // 需要提供有效的服务ID
        success: (res) => {
          // 如果能获取到特征值，说明连接正常
          this.connectedDevice = deviceId;
          this.isConnected = true;
          resolve(true);
        },
        fail: (err) => {
          // 如果获取失败，说明连接已断开
          this.connectedDevice = null;
          this.connectedDeviceName = null;
          this.isConnected = false;
          resolve(false);
        }
      });
    });
  }

  /**
   * 向指定设备发送命令
   * @param {string} deviceId - 设备ID
   * @param {string} command - 要发送的命令（十六进制字符串格式）
   * @param {Object} options - 可选参数
   * @returns {Promise}
   */
  sendCommandToDevice(deviceId, command, options = {}) {
    return new Promise((resolve, reject) => {
      // loading 提示默认关闭：写入特征值几乎瞬时完成，showLoading 随即 hideLoading，
      // 只会让界面"闪一下"；定时/轮询发送更会连续闪屏。
      // 需要提示的调用方显式传 options.loading = true（原来传 { silent: true } 也已不再需要）。
      const silent = options.loading !== true;
      // forceSplit：强制按 20B 分包写入（跳过 ≤125B 单包捷径）。
      // 用途：iOS 上 MTU 固定 20B，单包超 20B 会写失败；中继器 0x11(STA) 长帧约 114B 会命中
      // ≤125B 的单包捷径导致 iOS 失败，故中继器命令帧一律传 forceSplit=true。
      const forceSplit = options.forceSplit === true;
      console.log('发送指令到设备:', deviceId, '指令:', command);

      // 记录发送的命令到抓包日志
      this.addPacketLog('SEND', command, deviceId);
      // 运行日志（常开）：发送失败/未连接也留痕，便于对照回包缺失的时间点
      rtlog('BLE', `TX ${_rtFrame(command)}`);
      
      // 检查设备是否为当前连接的设备
      if (this.connectedDevice !== deviceId) {
        const error = '设备未连接或不是当前连接的设备';
        console.error(error);
        uni.showToast({
          title: error,
          icon: 'none'
        });
        reject(new Error(error));
        return;
      }

      // 显示发送中提示（silent 模式下不显示）
      if (!silent) {
        uni.showLoading({
          title: '发送指令中...'
        });
      }
      // 检查是否有缓存的服务和特征值信息
      // 如果缓存可用，则直接复用 service/characteristic 并写入，不再重复查询服务。
      if (this.deviceCache && this.deviceCache[deviceId]) {
        const cachedInfo = this.deviceCache[deviceId];
        if (cachedInfo.targetServiceId && cachedInfo.targetCharacteristicId) {
          console.log('[使用缓存] 服务和特征值信息：', cachedInfo);

          //  先定义执行函数，再调用
          const proceedWithCachedSend = () => {
            const buffer = this.hexStringToArrayBuffer(command);
            console.log('[执行写入（缓存）] 向写特征发送数据...');
            this.writeBLECharacteristicValueWithSplit(deviceId, cachedInfo.targetServiceId, cachedInfo.targetCharacteristicId, buffer, () => {
              if (!silent) uni.hideLoading();
              console.log(' 指令发送成功（从缓存），等待设备回包...');
              resolve();
            }, (err) => {
              if (!silent) uni.hideLoading();
              console.error(' 写入特征值失败（从缓存）:', err);
              reject(err);
            }, forceSplit);
          };

          //  【关键修复】通知特征与写特征不同时，必须先启用通知再发送
          if (cachedInfo.notifyServiceId && cachedInfo.notifyCharacteristicId && 
              cachedInfo.notifyCharacteristicId !== cachedInfo.targetCharacteristicId) {
            console.log('[启用通知] 从缓存启用通知特征...');
            uni.notifyBLECharacteristicValueChange({
              deviceId: deviceId,
              serviceId: cachedInfo.notifyServiceId,
              characteristicId: cachedInfo.notifyCharacteristicId,
              state: true,
              success: () => {
                console.log(' 通知特征启用成功（从缓存）');
                proceedWithCachedSend();
              },
              fail: (err) => {
                if (!silent) uni.hideLoading();
                console.error(' 通知特征启用失败（从缓存）:', err);
                reject(new Error(`通知启用失败: ${err.errMsg || err.message}`));
              }
            });
            return;
          } else {
            // 双向特征或未配置通知特征，直接发送
            proceedWithCachedSend();
            return;
          }
        }
      }

      // 获取蓝牙设备的服务
      uni.getBLEDeviceServices({
        deviceId: deviceId,
        success: (servicesRes) => {
          console.log('获取服务成功，共', servicesRes.services.length, '个服务');

          //  异步并发查询所有服务的特征值，收集完后再决策
          let completedCount = 0;
          let targetServiceId = '';
          let targetCharacteristicId = '';
          let notifyServiceId = '';
          let notifyCharacteristicId = '';

          if (servicesRes.services.length === 0) {
            if (!silent) uni.hideLoading();
            reject(new Error('设备无可用服务'));
            return;
          }

          // 查询每个服务的特征值
          for (let service of servicesRes.services) {
            uni.getBLEDeviceCharacteristics({
              deviceId: deviceId,
              serviceId: service.uuid,
              success: (charRes) => {
                console.log(`[特征查询] 服务 ${service.uuid} 有 ${charRes.characteristics.length} 个特征值`);

                // 查找可写入和可通知的特征值
                for (let characteristic of charRes.characteristics) {
                  const props = characteristic.properties;
                  // ★ 可写判定：微信标准字段是 writeNoResponse（无回复写）/ writeDefault（有回复写），
                  //   旧版基础库只有 write。中继器 MX-01P 的 RX 通道是「仅 write-no-response」，
                  //   若只查 write 会漏判（微信对 write-no-response 特征 write 可能为 false）。
                  //   这里三种字段都兼容；writeWithoutResponse 是历史错误字段名，一并兜底。
                  const canWrite = !!(props.write || props.writeNoResponse || props.writeDefault || props.writeWithoutResponse);
                  console.log(`  特征值 ${characteristic.uuid}:`, {
                    write: props.write,
                    writeNoResponse: props.writeNoResponse,
                    writeDefault: props.writeDefault,
                    notify: props.notify,
                    indicate: props.indicate
                  });

                  //  优先找【同一条线】既可写又可通知的特征（最佳情况）
                  if (canWrite && (props.notify || props.indicate)) {
                    console.log(` 找到【双向特征】: 服务=${service.uuid}, 特征=${characteristic.uuid}`);
                    targetServiceId = service.uuid;
                    targetCharacteristicId = characteristic.uuid;
                    notifyServiceId = service.uuid;
                    notifyCharacteristicId = characteristic.uuid;
                  }
                  // 如果还没找到写特征，记录可写的
                  else if (canWrite && !targetCharacteristicId) {
                    console.log(` 找到【写特征】: 服务=${service.uuid}, 特征=${characteristic.uuid}`);
                    targetServiceId = service.uuid;
                    targetCharacteristicId = characteristic.uuid;
                  }
                  // 如果还没找到通知特征，记录可通知的
                  else if ((props.notify || props.indicate) && !notifyCharacteristicId) {
                    console.log(` 找到【通知特征】: 服务=${service.uuid}, 特征=${characteristic.uuid}`);
                    notifyServiceId = service.uuid;
                    notifyCharacteristicId = characteristic.uuid;
                  }
                }

                completedCount++;
                // 当所有服务特征查询完成时，启动发送流程
                if (completedCount === servicesRes.services.length) {
                  proceedWithSend();
                }
              },
              fail: (err) => {
                console.error(` 获取服务 ${service.uuid} 的特征值失败`, err);
                completedCount++;
                if (completedCount === servicesRes.services.length) {
                  proceedWithSend();
                }
              }
            });
          }

          //  特征查询完成后的发送流程
          const proceedWithSend = () => {
            console.log('[特征发现完成]', {
              targetServiceId,
              targetCharacteristicId,
              notifyServiceId,
              notifyCharacteristicId,
              是否为双向特征: targetCharacteristicId === notifyCharacteristicId
            });

            // 校验必须有写特征
            if (!targetServiceId || !targetCharacteristicId) {
              if (!silent) uni.hideLoading();
              console.error(' 未找到可写入的特征值');
              reject(new Error('未找到可写入特征值'));
              return;
            }

            //  【关键修复】如果没找到独立的通知特征，且写特征不支持通知，则拒绝发送
            if (!notifyServiceId || !notifyCharacteristicId) {
              // 如果写特征和通知特征是同一条线（双向），则通知特征已经找到
              if (targetCharacteristicId === notifyCharacteristicId) {
                console.log(' 使用【双向特征】进行收发');
              } else {
                console.warn('⚠️ 警告：未找到独立的通知特征，可能收不到设备回包！');
                // 仍然尝试继续，但标记为"单向发送"
              }
            }

            //  先定义执行函数，再调用
            const performWrite = () => {
              const buffer = this.hexStringToArrayBuffer(command);
              console.log('[执行写入] 向写特征发送数据...');
              this.writeBLECharacteristicValueWithSplit(deviceId, targetServiceId, targetCharacteristicId, buffer, () => {
                if (!silent) uni.hideLoading();
                console.log(' 指令发送成功，等待设备回包...');
                resolve();
              }, (err) => {
                if (!silent) uni.hideLoading();
                console.error(' 写入特征值失败:', err);
                reject(err);
              }, forceSplit);
            };

            // 缓存发现的特征
            this.deviceCache[deviceId] = {
              targetServiceId,
              targetCharacteristicId,
              notifyServiceId: notifyServiceId || targetServiceId,
              notifyCharacteristicId: notifyCharacteristicId || targetCharacteristicId
            };
            console.log('[特征已缓存]');

            //  【关键修复】启用通知并严格检查成功/失败
            if (notifyServiceId && notifyCharacteristicId && notifyCharacteristicId !== targetCharacteristicId) {
              // 只有当通知特征与写特征不同时，才需要单独启用通知
              console.log('[启用通知] 尝试在通知特征上启用通知...');
              uni.notifyBLECharacteristicValueChange({
                deviceId: deviceId,
                serviceId: notifyServiceId,
                characteristicId: notifyCharacteristicId,
                state: true,
                success: () => {
                  console.log(' 通知特征启用成功');
                  performWrite();
                },
                fail: (err) => {
                  if (!silent) uni.hideLoading();
                  console.error(' 通知特征启用失败:', err);
                  reject(new Error(`通知启用失败: ${err.errMsg || err.message}`));
                }
              });
            } else if (targetCharacteristicId === notifyCharacteristicId) {
              // 双向特征，无需单独启用通知（write 特征通常已支持自动回包）
              console.log('[通知特征] 与写特征相同，无需单独启用');
              performWrite();
            } else {
              performWrite();
            }
          };
        },
        fail: (err) => {
          if (!silent) uni.hideLoading();
          console.error(' 获取服务失败', err);
          reject(err);
        }
      });
    });
  }

  /**
   * 分包写入特征值（处理超过MTU大小的数据）
   * @param {string} deviceId - 设备ID
   * @param {string} serviceId - 服务ID
   * @param {string} characteristicId - 特征值ID
   * @param {ArrayBuffer} buffer - 要写入的数据
   * @param {Function} successCallback - 成功回调
   * @param {Function} errorCallback - 失败回调
   */
  writeBLECharacteristicValueWithSplit(deviceId, serviceId, characteristicId, buffer, successCallback, errorCallback, forceSplit = false) {
    const CHUNK_SIZE = 20; // BLE 单帧安全写入上限
    const dataView = new Uint8Array(buffer);
    const totalLength = dataView.length;

    // 短帧直接发送（≤125B，MTU-3上限内）；forceSplit=true 时跳过此捷径，
    // 强制按 20B 分包（iOS 上 MTU 固定 20B，单包超 20B 会写失败）。
    if (totalLength <= 125 && !forceSplit) {
      uni.writeBLECharacteristicValue({
        deviceId, serviceId, characteristicId,
        value: buffer,
        success: successCallback,
        fail: errorCallback
      });
      return;
    }

    // 长帧分包连续发送（Android + iOS 统一路径，间隔 0ms）
    console.log(`【分包发送】总长度 ${totalLength} 字节，按 ${CHUNK_SIZE}B 分包...`);
    let offset = 0;
    const sendNextPacket = () => {
      if (offset >= totalLength) {
        console.log("【分包发送】全部发送完毕");
        successCallback();
        return;
      }
      const packetLength = Math.min(CHUNK_SIZE, totalLength - offset);
      const packet = dataView.slice(offset, offset + packetLength);
      const packetBuffer = packet.buffer.slice(packet.byteOffset, packet.byteOffset + packet.byteLength);
      console.log(`【分包】发送 ${offset}-${offset + packetLength - 1}/${totalLength}`);
      uni.writeBLECharacteristicValue({
        deviceId, serviceId, characteristicId,
        value: packetBuffer,
        success: () => {
          offset += packetLength;
          sendNextPacket(); // 间隔 0ms，连续发送
        },
        fail: (err) => {
          console.error(`【分包发送失败】偏移 ${offset}:`, err);
          errorCallback(err);
        }
      });
    };
    sendNextPacket();
  }

  //处理设备数据，包括启用通知和发送指令
  handleDeviceData(deviceId, command, targetServiceId, targetCharacteristicId, notifyServiceId, notifyCharacteristicId) {
    // 如果存在可通知的特征值，启用通知
    if (notifyServiceId && notifyCharacteristicId) {
      uni.notifyBLECharacteristicValueChange({
        deviceId: deviceId,
        serviceId: notifyServiceId,
        characteristicId: notifyCharacteristicId,
        state: true,
        success: () => {
          console.log('启用通知成功');
        },
        fail: (err) => {
          console.error('启用通知失败', err);
          // 即使启用通知失败，也不影响指令发送
        }
      });
    }

    // 将十六进制字符串指令转换为ArrayBuffer
    const buffer = this.hexStringToArrayBuffer(command);
    console.log('转换后的ArrayBuffer:', buffer);

    // 写入特征值（使用分包发送）
    this.writeBLECharacteristicValueWithSplit(deviceId, targetServiceId, targetCharacteristicId, buffer, () => {
      uni.hideLoading();
      console.log('指令发送成功');
    }, (err) => {
      uni.hideLoading();
      console.error('写入特征值失败', err);
      console.log('指令发送失败');
    });
  }

  /**
   * 将十六进制字符串转换为ArrayBuffer
   * @param {string} hexString - 十六进制字符串
   * @returns {ArrayBuffer}
   */
  hexStringToArrayBuffer(hexString) {
    // 移除空格
    hexString = hexString.replace(/\s/g, '');
    if (hexString.length % 2 !== 0) return new ArrayBuffer(0);

    const length = hexString.length / 2;
    const buffer = new ArrayBuffer(length);
    const view = new Uint8Array(buffer);

    for (let i = 0; i < length; i++) {
      const byte = parseInt(hexString.substr(i * 2, 2), 16);
      if (isNaN(byte)) {
        console.error('无效的十六进制字符');
        return new ArrayBuffer(0);
      }
      view[i] = byte;
    }

    return buffer;
  }

  // ===== 接收帧拼接方法 =====

  /**
   * 尝试从缓冲区中提取一个完整的协议帧
   * 协议帧结构: [帧头 55/AA] [扩展通道 CH] [功能码 FC] [数据长度 LenH] [数据长度 LenL] [数据...] [校验和 CS]
   * @returns {Uint8Array|null} 完整帧的字节数组，null 表示数据不足
   */
  tryExtractCompleteFrame() {
    if (this.recvBuffer.length < 5) return null; // 至少需要 帧头+通道+功能码+长度2 = 5字节

    const firstByte = this.recvBuffer[0];

    //  第1层清洗：AA帧头过滤
    // aaFilterEnabled=true（默认）：只接受AA，清理非AA前缀
    // aaFilterEnabled=false（调试）：放行所有帧头，不做清洗
    if (firstByte !== 0xAA) {
      if (this.aaFilterEnabled) {
        // 过滤开启 → 清洗非AA数据
        const idx = this.recvBuffer.findIndex((b, i) => i > 0 && b === 0xAA);
        if (idx !== -1) {
          console.warn('[帧拼接] 清洗无效数据:', this.bytesToHexStr(this.recvBuffer.slice(0, idx)));
          this.recvBuffer = this.recvBuffer.slice(idx);
          return this.tryExtractCompleteFrame();
        } else {
          console.warn('[帧拼接] 无 AA 帧头，清空缓冲区');
          this.recvBuffer = new Uint8Array(0);
          return null;
        }
      }
      // 过滤关闭 → 放行，记录警告后继续解析
      console.warn(`[AA过滤关闭] 放行非AA帧头 0x${firstByte.toString(16).toUpperCase()}，前20B: ${this.bytesToHexStr(this.recvBuffer.slice(0, 20))}`);
    }

    // 重新检查长度
    if (this.recvBuffer.length < 5) return null;

    // 解析数据长度字段（大端序：LenH 在前，LenL 在后）
    const dataLength = (this.recvBuffer[3] << 8) | this.recvBuffer[4];
    // 完整帧长度 = 帧头1 + 通道1 + 功能码1 + 长度2 + 数据dataLength + 校验和1
    const totalFrameLength = 1 + 1 + 1 + 2 + dataLength + 1;

    console.log(`[帧拼接] 帧头=0x${firstByte.toString(16).toUpperCase()}, 数据长度=${dataLength}, 完整帧长=${totalFrameLength}, 缓冲区已有=${this.recvBuffer.length}`);

    // 数据长度合理性检查（0x22 回包可达 ~800 字节，上限放宽至 2048）
    if (dataLength > 2048) {
      console.error('[帧拼接] 数据长度异常(', dataLength, ')，清空缓冲区');
      this.recvBuffer = new Uint8Array(0);
      return null;
    }

    if (this.recvBuffer.length < totalFrameLength) {
      // 数据不足，等待更多数据
      console.log(`[帧拼接] 数据不足，需${totalFrameLength}字节，已有${this.recvBuffer.length}字节，等待续传`);
      return null;
    }

    // 提取完整帧
    const completeFrame = this.recvBuffer.slice(0, totalFrameLength);

    //  CS 校验：CS = SUM(帧头..数据末尾)&0xFF ^ 0xFF（与发送端组帧同一算法）。
    // 原来提帧只查帧头和长度上限、不验 CS —— BLE 缓冲区一旦错位，其他功能码的
    // 数据帧可能被切成「功能码恰好命中」的垃圾帧并直接分发给页面解析（现场已复现：
    // 同步抄读的数据帧被当成 0x22 响应，解析出 030424100000 / 000000000000 假电表）。
    const csExpect = this.calculateChecksum(Array.from(completeFrame.slice(0, completeFrame.length - 1)));
    if (csExpect !== completeFrame[completeFrame.length - 1]) {
      const badHex = this.bytesToHexStr(completeFrame.slice(0, Math.min(completeFrame.length, 40)));
      console.warn(`[帧拼接] CS校验失败(期望0x${csExpect.toString(16).toUpperCase()} 实际0x${completeFrame[completeFrame.length - 1].toString(16).toUpperCase()})，丢1字节重新对齐:`, badHex);
      rtlog('ERR', `收帧CS校验失败，已丢弃并重对齐: ${badHex}`);
      // 不清空整个缓冲区（后面可能还有合法帧），只丢首字节让 AA 扫描重新对齐
      this.recvBuffer = this.recvBuffer.slice(1);
      return this.tryExtractCompleteFrame();
    }

    // 从缓冲区移除已提取的帧
    this.recvBuffer = this.recvBuffer.slice(totalFrameLength);

    console.log('[帧拼接] 完整帧提取成功:', this.bytesToHexStr(completeFrame));
    return completeFrame;
  }

  /**
   * 将新收到的 BLE 数据追加到缓冲区，并尝试提取完整帧
   * 可能一次提取出多帧（粘包），也可能一帧都提不出来（分包）
   * @param {ArrayBuffer} newValue - BLE notify 返回的 ArrayBuffer
   * @returns {Uint8Array[]} 提取到的完整帧数组
   */
  appendToRecvBuffer(newValue) {
    const newBytes = new Uint8Array(newValue);

    // 拼接到缓冲区末尾
    const merged = new Uint8Array(this.recvBuffer.length + newBytes.length);
    merged.set(this.recvBuffer, 0);
    merged.set(newBytes, this.recvBuffer.length);
    this.recvBuffer = merged;

    // 重置超时定时器
    this.resetRecvBufferTimeout();

    // 循环提取完整帧
    const completeFrames = [];
    let frame;
    while ((frame = this.tryExtractCompleteFrame()) !== null) {
      completeFrames.push(frame);
    }

    return completeFrames;
  }

  /**
   * 重置接收缓冲区超时定时器
   * 如果长时间没有新数据到达且缓冲区不完整，强制清空
   */
  resetRecvBufferTimeout() {
    if (this.recvBufferTimeout) {
      clearTimeout(this.recvBufferTimeout);
    }
    this.recvBufferTimeout = setTimeout(() => {
      if (this.recvBuffer.length > 0) {
        console.warn('[帧拼接] 超时清理缓冲区，丢弃不完整数据:', this.bytesToHexStr(this.recvBuffer));
        this.recvBuffer = new Uint8Array(0);
      }
      this.recvBufferTimeout = null;
    }, this.RECV_BUFFER_TIMEOUT_MS);
  }

  /**
   * 清空接收缓冲区
   */
  clearRecvBuffer() {
    this.recvBuffer = new Uint8Array(0);
    if (this.recvBufferTimeout) {
      clearTimeout(this.recvBufferTimeout);
      this.recvBufferTimeout = null;
    }
  }

  /**
   * 设置 AA 帧头过滤开关
   * @param {boolean} enabled - true=只接受AA帧头, false=放行所有帧头（调试用）
   */
  setAAFilterEnabled(enabled) {
    this.aaFilterEnabled = enabled;
    console.log(`[AA过滤] ${enabled ? '已开启' : '已关闭'}，${enabled ? '只接受AA帧头' : '放行所有帧头（调试模式）'}`);
  }

  /**
   * Uint8Array 转十六进制字符串（大写，空格分隔）
   * @param {Uint8Array} bytes
   * @returns {string}
   */
  bytesToHexStr(bytes) {
    return Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join(' ').toUpperCase();
  }

  /**
   * 计算校验和的方法
   * @param {Array} bytes - 字节数组
   * @returns {number} 校验和
   */
  calculateChecksum(bytes) {
    // 计算校验和（从帧头到数据内容的所有字节累加，取低8位，再与0xFF异或）
    let checksum = 0;
    for (let i = 0; i < bytes.length; i++) {
      checksum += bytes[i];
    }
    // 取低8位再与0xFF异或
    checksum = (checksum & 0xFF) ^ 0xFF;
    return checksum;
  }

  /**
   * 用于测试的校验和计算方法，可以直接输入数字字符串计算
   * @param {string} hexString - 十六进制字符串，例如 "55 00 34 00 01 00"
   * @returns {string} 包含校验和的完整十六进制字符串
   */
  calculateChecksumForTest(hexString) {
    // 移除所有空格
    const cleanHexString = hexString.replace(/\s/g, '');

    // 将十六进制字符串转换为字节数组
    const bytes = [];
    for (let i = 0; i < cleanHexString.length; i += 2) {
      bytes.push(parseInt(cleanHexString.substr(i, 2), 16));
    }

    // 计算校验和
    const checksum = this.calculateChecksum(bytes);

    // 返回包含校验和的完整字符串
    return `${hexString} ${(checksum & 0xFF).toString(16).padStart(2, '0').toUpperCase()}`;
  }

  // ===== 抓包日志功能方法 =====

  /**
   * 添加一条抓包日志
   * @param {string} direction - 方向: 'SEND' 发送 / 'RECV' 接收
   * @param {string} data - 十六进制数据字符串
   * @param {string} deviceId - 设备ID
   */
  addPacketLog(direction, data, deviceId) {
    if (!this.packetLogEnabled) return;

    // 解析功能码描述
    let funcDesc = '';
    let funcCodeStr = '';
    const cleanData = data.replace(/\s/g, '');

    // 检查是否为有效帧头（55=下行, AA=上行）
    const frameHead = cleanData.length >= 2 ? cleanData.substr(0, 2).toUpperCase() : '';
    const isValidFrame = (frameHead === '55' || frameHead === 'AA');

    if (isValidFrame && cleanData.length >= 6) {
      // 有效帧，解析功能码
      const funcCode = parseInt(cleanData.substr(4, 2), 16);
      funcDesc = this.getFuncCodeDescription(funcCode, direction);
      funcCodeStr = '0x' + cleanData.substr(4, 2).toUpperCase();
    } else if (!isValidFrame && cleanData.length > 0) {
      // 非帧头开头的数据 → 蓝牙分包的后续包
      funcDesc = '分包续传';
      funcCodeStr = '';
    }

    const logEntry = {
      id: Date.now() + '_' + Math.random().toString(36).substr(2, 6),
      time: new Date().toLocaleString('zh-CN', { hour12: false }),
      timestamp: Date.now(),
      direction: direction, // SEND / RECV
      data: data,
      deviceId: deviceId || '',
      funcCode: funcCodeStr,
      funcDesc: funcDesc,
    };

    //  防重复：最后一帧内容和方向完全相同时跳过（多页面 processReceivedValue 重复调用导致）
    const lastEntry = this.packetLog[this.packetLog.length - 1];
    if (lastEntry && lastEntry.data === data && lastEntry.direction === direction) {
      return;
    }

    this.packetLog.push(logEntry);

    // 超过最大条数时删除最早的
    if (this.packetLog.length > this.packetLogMaxSize) {
      this.packetLog.shift();
    }

    // 触发日志更新事件，供 UI 监听
    this.emit('packetLogUpdate', logEntry);

    // 自动上报：所有报文进入待上传队列（与页面是否有抓包日志界面无关）
    if (this.autoUploadEnabled) {
      this.uploadBuffer.push(logEntry);
      if (this.uploadBuffer.length > this.uploadBufferMax) {
        this.uploadBuffer.shift();
      }
      this._scheduleAutoUpload();
    }
  }

  /**
   * 根据功能码和方向获取描述
   * @param {number} funcCode - 功能码
   * @param {string} direction - SEND/RECV
   * @returns {string} 描述文本
   */
  getFuncCodeDescription(funcCode, direction) {
    const funcMap = {
      0x31: direction === 'SEND' ? '查询网络信息' : '查询网络信息响应',
      0x32: direction === 'SEND' ? '配置入网' : '配置入网响应',
      0x33: direction === 'SEND' ? '启动频段搜索(全频段/单频段)' : '搜索状态响应',
      0x34: direction === 'SEND' ? '手动切换频段' : '切换频段响应',
      0x42: direction === 'SEND' ? '抄电流' : '抄电流响应',
      0x44: direction === 'SEND' ? '线路电流查询' : '线路电流查询响应',
      0x52: direction === 'SEND' ? '抄表数据透传(645/698)' : '抄表数据透传响应(645/698)',
      0x55: direction === 'SEND' ? '查询NTB同步状态' : 'NTB同步状态响应',
      0x96: direction === 'SEND' ? '主控版本查询' : '主控版本查询响应',
      0x0A: direction === 'SEND' ? '时钟读取' : '时钟读取响应',
      0x0B: direction === 'SEND' ? '时钟设置' : '时钟设置响应',
      0x2A: direction === 'SEND' ? '未知功能码0x2A' : '节点搜索响应(0x22/0x2A)',
      0xA1: direction === 'SEND' ? '红外数据转发' : '红外数据上传',
    };
    return funcMap[funcCode] || `未知功能码(0x${funcCode.toString(16).toUpperCase()})`;
  }

  /**
   * 获取所有抓包日志
   * @returns {Array} 日志数组
   */
  getPacketLog() {
    return this.packetLog;
  }

  /**
   * 清空抓包日志
   */
  clearPacketLog() {
    this.packetLog = [];
    this.emit('packetLogUpdate', null);
  }

  // ===== 报文自动上报云端 =====

  /** 启动定时批量上报（单例定时器，首次有报文时启动） */
  _scheduleAutoUpload() {
    if (this._autoUploadTimer) return;
    this._autoUploadTimer = setInterval(() => {
      this._flushAutoUpload();
    }, 30000);
  }

  /**
   * 批量上传待上报报文（JSON 结构化，含方向/功能码/原始数据）
   * 失败回灌队首下次重试；按 200 条/次分片，防超云函数 1MB 限制
   */
  async _flushAutoUpload() {
    if (this._autoUploading || this.uploadBuffer.length === 0) return;
    if (!this.autoUploadEnabled) return;
    const user = uni.getStorageSync('userInfo');
    const token = uni.getStorageSync('token');
    if (!user || !token) return; // 未登录不上报

    // 断连时设备信息会被清空，先取快照
    const deviceName = this.connectedDeviceName || '';
    const deviceId = this.connectedDevice || '';

    this._autoUploading = true;
    try {
      while (this.uploadBuffer.length > 0) {
        const batch = this.uploadBuffer.splice(0, this.autoUploadBatchSize);
        try {
          await uploadEvent('packet_log', '抓包日志·自动上报', JSON.stringify(batch), {
            deviceName,
            deviceId,
            logCount: batch.length,
            auto: true
          });
        } catch (e) {
          // 上传失败：批次回灌队首下次重试，超上限丢最旧
          this.uploadBuffer = batch.concat(this.uploadBuffer);
          while (this.uploadBuffer.length > this.uploadBufferMax) this.uploadBuffer.shift();
          console.warn(`[${this.instanceName}] 报文自动上报失败，稍后重试:`, e && e.errMsg);
          break;
        }
      }
    } finally {
      this._autoUploading = false;
    }
  }

  /**
   * 组装抓包日志导出文本（带元信息，供调用方判断是否被截断）
   *
   * ⚠️ 文本拼接统一由 common/log-export.js 的 formatLogEntries 实现（按「整条」边界截断），
   *    本方法只负责提供蓝牙侧才有的头部/结尾上下文，**不要在这里再自己拼字符串**。
   *    exportPacketLog() 是它的薄封装（只取 text），保持既有调用方兼容。
   *
   * @param {Object} [options]
   * @param {number} [options.maxChars] 字符上限；超出则按「整条」边界截断，不传则全量
   * @returns {{text: string, included: number, total: number, truncated: boolean}}
   */
  buildPacketLogExport(options) {
    const opts = options || {};
    if (this.packetLog.length === 0) {
      return { text: '暂无抓包日志数据', included: 0, total: 0, truncated: false };
    }

    const deviceName = this.connectedDeviceName || '未知设备';
    return formatLogEntries(this.packetLog, {
      headerLines: [
        '=== 蓝牙抓包日志 ===',
        `设备: ${deviceName} (${this.connectedDevice || '未连接'})`,
        `导出时间: ${new Date().toLocaleString('zh-CN', { hour12: false })}`,
        `日志条数: ${this.packetLog.length}`,
        '='.repeat(60)
      ],
      footerLines: ['='.repeat(60), '--- 日志结束 ---'],
      maxChars: opts.maxChars
    });
  }

  /**
   * 导出抓包日志为文本格式
   * @param {Object} [options]
   * @param {number} [options.maxChars] 字符上限；超出则按「整条」边界截断
   * @returns {string} 格式化的日志文本
   */
  exportPacketLog(options) {
    return this.buildPacketLogExport(options).text;
  }

  /**
   * 导出抓包日志为 JSON 格式
   * @returns {string} JSON 字符串
   */
  exportPacketLogJSON() {
    return JSON.stringify({
      device: {
        name: this.connectedDeviceName,
        id: this.connectedDevice,
      },
      exportTime: new Date().toLocaleString('zh-CN', { hour12: false }),
      logCount: this.packetLog.length,
      logs: this.packetLog,
    }, null, 2);
  }
}

// 只导出类，不再创建legacy单例（三引擎架构由main.js统一初始化）
export { BluetoothManager };