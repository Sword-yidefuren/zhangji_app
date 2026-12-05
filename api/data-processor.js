// =========================================================
// CRC16/X25 查找表（多项式 0x1021，初始值 0xFFFF，最终异或 0xFFFF）
// =========================================================
const CRC16_X25_TABLE = [
  0x0000, 0x1189, 0x2312, 0x329b, 0x4624, 0x57ad, 0x6536, 0x74bf, 0x8c48, 0x9dc1, 0xaf5a, 0xbed3, 0xca6c, 0xdbe5, 0xe97e, 0xf8f7,
  0x1081, 0x0108, 0x3393, 0x221a, 0x56a5, 0x472c, 0x75b7, 0x643e, 0x9cc9, 0x8d40, 0xbfdb, 0xae52, 0xdaed, 0xcb64, 0xf9ff, 0xe876,
  0x2102, 0x308b, 0x0210, 0x1399, 0x6726, 0x76af, 0x4434, 0x55bd, 0xad4a, 0xbcc3, 0x8e58, 0x9fd1, 0xeb6e, 0xfae7, 0xc87c, 0xd9f5,
  0x3183, 0x200a, 0x1291, 0x0318, 0x77a7, 0x662e, 0x54b5, 0x453c, 0xbdcb, 0xac42, 0x9ed9, 0x8f50, 0xfbef, 0xea66, 0xd8fd, 0xc974,
  0x4204, 0x538d, 0x6116, 0x709f, 0x0420, 0x15a9, 0x2732, 0x36bb, 0xce4c, 0xdfc5, 0xed5e, 0xfcd7, 0x8868, 0x99e1, 0xab7a, 0xbaf3,
  0x5285, 0x430c, 0x7197, 0x601e, 0x14a1, 0x0528, 0x37b3, 0x263a, 0xdecd, 0xcf44, 0xfddf, 0xec56, 0x98e9, 0x8960, 0xbbfb, 0xaa72,
  0x6306, 0x728f, 0x4014, 0x519d, 0x2522, 0x34ab, 0x0630, 0x17b9, 0xef4e, 0xfec7, 0xcc5c, 0xddd5, 0xa96a, 0xb8e3, 0x8a78, 0x9bf1,
  0x7387, 0x620e, 0x5095, 0x411c, 0x35a3, 0x242a, 0x16b1, 0x0738, 0xffcf, 0xee46, 0xdcdd, 0xcd54, 0xb9eb, 0xa862, 0x9af9, 0x8b70,
  0x8408, 0x9581, 0xa71a, 0xb693, 0xc22c, 0xd3a5, 0xe13e, 0xf0b7, 0x0840, 0x19c9, 0x2b52, 0x3adb, 0x4e64, 0x5fed, 0x6d76, 0x7cff,
  0x9489, 0x8500, 0xb79b, 0xa612, 0xd2ad, 0xc324, 0xf1bf, 0xe036, 0x18c1, 0x0948, 0x3bd3, 0x2a5a, 0x5ee5, 0x4f6c, 0x7df7, 0x6c7e,
  0xa50a, 0xb483, 0x8618, 0x9791, 0xe32e, 0xf2a7, 0xc03c, 0xd1b5, 0x2942, 0x38cb, 0x0a50, 0x1bd9, 0x6f66, 0x7eef, 0x4c74, 0x5dfd,
  0xb58b, 0xa402, 0x9699, 0x8710, 0xf3af, 0xe226, 0xd0bd, 0xc134, 0x39c3, 0x284a, 0x1ad1, 0x0b58, 0x7fe7, 0x6e6e, 0x5cf5, 0x4d7c,
  0xc60c, 0xd785, 0xe51e, 0xf497, 0x8028, 0x91a1, 0xa33a, 0xb2b3, 0x4a44, 0x5bcd, 0x6956, 0x78df, 0x0c60, 0x1de9, 0x2f72, 0x3efb,
  0xd68d, 0xc704, 0xf59f, 0xe416, 0x90a9, 0x8120, 0xb3bb, 0xa232, 0x5ac5, 0x4b4c, 0x79d7, 0x685e, 0x1ce1, 0x0d68, 0x3ff3, 0x2e7a,
  0xe70e, 0xf687, 0xc41c, 0xd595, 0xa12a, 0xb0a3, 0x8238, 0x93b1, 0x6b46, 0x7acf, 0x4854, 0x59dd, 0x2d62, 0x3ceb, 0x0e70, 0x1ff9,
  0xf78f, 0xe606, 0xd49d, 0xc514, 0xb1ab, 0xa022, 0x92b9, 0x8330, 0x7bc7, 0x6a4e, 0x58d5, 0x495c, 0x3de3, 0x2c6a, 0x1ef1, 0x0f78
];

class DataProcessor {
  constructor() {
    // 数据缓冲区，用于处理分包数据
    this.dataBuffer = '';
    // 数据处理回调函数
    this.onDataProcessedCallback = null;
  }

  /**
   * 设置数据处理回调函数
   * @param {Function} callback - 回调函数
   */
  setOnDataProcessedCallback(callback) {
    this.onDataProcessedCallback = callback;
  }

  // 将十六进制字符串转换为字节数组
  hexStringToBytes(hexStr) {
    const bytes = [];
    for (let i = 0; i < hexStr.length; i += 2) {
      bytes.push(parseInt(hexStr.substr(i, 2), 16));
    }
    return bytes;
  }

  /**
   * 处理接收到的蓝牙数据
   * @param {ArrayBuffer} data - 接收到的原始数据
   */
  processBluetoothData(data) {
    const hexData = this.arrayBufferToHexString(data);

    // 将新接收到的数据添加到缓冲区
    // 确保在数据之间添加空格，防止数据连接在一起
    if (this.dataBuffer.length > 0 && hexData.length > 0) {
      this.dataBuffer += ' ' + hexData;
    } else {
      this.dataBuffer += hexData;
    }
    console.log('当前数据缓冲区:', this.dataBuffer);

    // 处理缓冲区中的完整数据包
    this.processDataBuffer();
  }

  /**
   * 处理数据缓冲区中的完整数据包
   */
  processDataBuffer() {
    // 持续处理直到缓冲区中没有完整数据包
    while (this.dataBuffer.length > 0) {
      // 查找帧头 'AA'
      const frameHeadIndex = this.dataBuffer.indexOf('AA');
      if (frameHeadIndex === -1) {
        // 没有找到帧头，清空缓冲区
        console.log('未找到帧头，清空缓冲区');
        this.dataBuffer = '';
        return;
      }

      if (this.dataBuffer.length < 15) {
        console.log('数据不足，等待更多数据');
        return;
      }

      const dataLengthStr = this.dataBuffer.substring(9, 14).replace(/\s/g, '');
      const dataLength = parseInt(dataLengthStr, 16);
      console.log('数据长度:', dataLength);

      const fullPacketLength = (1 + 1 + 1 + 2 + dataLength + 1) * 3 - 1;

      console.log('完整数据包长度:', fullPacketLength);
      console.log('当前数据缓冲区长度:', this.dataBuffer.length);

      if (this.dataBuffer.length < fullPacketLength) {
        console.log('数据包不完整，等待更多数据');
        return;
      }

      const fullPacket = this.dataBuffer.substring(0, fullPacketLength);
      console.log('完整数据包:', fullPacket);

      const processedData = this.parseFullPacket(fullPacket);

      if (this.onDataProcessedCallback) {
        this.onDataProcessedCallback(processedData);
      }

      // 从缓冲区中移除已处理的数据包
      this.dataBuffer = this.dataBuffer.substring(fullPacketLength).trim();
      console.log('处理后缓冲区:', this.dataBuffer);
    }
  }

  /**
   * 解析完整数据包
   * @param {string} hexData - 十六进制数据字符串
   * @returns {Object} 解析后的数据对象
   */
  parseFullPacket(hexData) {
    // 移除空格并转换为字节数组
    const cleanHexData = hexData.replace(/\s/g, '');
    const bytes = [];
    for (let i = 0; i < cleanHexData.length; i += 2) {
      bytes.push(parseInt(cleanHexData.substr(i, 2), 16));
    }

    // 输出帧头
    console.log('帧头:', hexData.substring(0, 2));
    console.log('完整数据:', hexData);

    // 解析数据
    if (bytes.length > 0 && bytes[0] === 0xaa) {
      const frameHead = bytes[0]; // 帧头
      const extendChannel = bytes[1]; // 扩展通道
      const functionCode = bytes[2]; // 功能码
      const dataLength = (bytes[3] << 8) | bytes[4]; // 数据长度（2 字节）

      // 校验和计算
      const actualData = bytes.slice(0, dataLength + 5); // 从帧头到数据内容的所有字节
      const checksum = bytes[dataLength + 5]; // 实际校验和

      // 返回解析后的数据
      return {
        frameHead,
        extendChannel,
        functionCode,
        dataLength,
        actualData,
        checksum,
        bytes,
        hexData,
      };
    }

    // 如果帧头不正确，返回null
    return null;
  }

  /**
   * 将ArrayBuffer转换为十六进制字符串
   * @param {ArrayBuffer} buffer - 要转换的ArrayBuffer
   * @returns {string} 十六进制字符串
   */
  arrayBufferToHexString(buffer) {
    const bytes = new Uint8Array(buffer);
    return Array.from(bytes)
      .map(b => b.toString(16).padStart(2, '0'))
      .join(' ')
      .toUpperCase();
  }

  /**
   * 清空数据缓冲区
   */
  clearBuffer() {
    this.dataBuffer = '';
  }

  /**
   * 获取当前缓冲区内容
   * @returns {string} 当前缓冲区内容
   */
  getBuffer() {
    return this.dataBuffer;
  }

  /**
   * 计算校验和（累加和）
   * 将数据流中的所有字节相加，并取低8位作为校验值
   * @param {number[]|Uint8Array} bytes - 要计算校验和的字节数组
   * @returns {number} 校验和（低8位）
   */
  calculateChecksum(bytes) {
    let sum = 0;
    for (let i = 0; i < bytes.length; i++) {
      sum += bytes[i];
    }
    // 取低8位作为校验值
    return sum & 0xff;
  }

  /**
   * CRC16/X25 校验和计算（查找表法）
   * 多项式 0x1021，初始值 0xFFFF，最终异或 0xFFFF
   * @param {number[]|Uint8Array} bytes - 要计算校验和的字节数组
   * @returns {number} CRC16 校验和（16位）
   */
  calculateCRC16X25(bytes) {
    let fcs = 0xFFFF;
    for (let i = 0; i < bytes.length; i++) {
      fcs = (fcs >> 8) ^ CRC16_X25_TABLE[(fcs ^ bytes[i]) & 0xFF];
    }
    fcs ^= 0xFFFF;
    return fcs;
  }
}

// 创建全局单例
const dataProcessor = new DataProcessor();

export default dataProcessor;
