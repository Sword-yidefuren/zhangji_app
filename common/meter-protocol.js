/**
 * DL/T645-2007 与 DL/T698.45 电表协议公共模块
 * 供 pages/handheld/meter-reading.vue 与 pages/anti-theft/anti-theft.vue 复用
 *
 * 内容：常量字典、协议工具(crc16X25/反查/BCD/错误码)、唤醒码过筛、组帧、698 响应解析
 * 均为纯函数/常量，无 this 依赖（PIID 用模块级计数器，MAC 为硬编码临时实现）。
 *
 * ⚠️ 导出风格：统一 ESM 具名导出（与 common/parse-node-info.js 一致），
 *    禁止混用 module.exports / export default（会触发 mp-weixin 编译白屏）。
 */

// ========== 常量 ==========
// 0x53 多表并发抄读：单组最大电表数（硬件固件限制）
export const MAX_METERS_PER_53 = 5;

// ========== 645 协议工具 ==========
export const DLT645 = {
  _rb(b) { b = ((b & 0xF0) >> 4) | ((b & 0x0F) << 4); b = ((b & 0xCC) >> 2) | ((b & 0x33) << 2); b = ((b & 0xAA) >> 1) | ((b & 0x55) << 1); return b; },
  _r16(x) { x = ((x & 0xFF00) >> 8) | ((x & 0x00FF) << 8); x = ((x & 0xF0F0) >> 4) | ((x & 0x0F0F) << 4); x = ((x & 0xCCCC) >> 2) | ((x & 0x3333) << 2); x = ((x & 0xAAAA) >> 1) | ((x & 0x5555) << 1); return x; },
};

// ========== 698 协议工具 ==========
export const DLT698 = {
  _rb(b) { b = ((b & 0xF0) >> 4) | ((b & 0x0F) << 4); b = ((b & 0xCC) >> 2) | ((b & 0x33) << 2); b = ((b & 0xAA) >> 1) | ((b & 0x55) << 1); return b; },
  _r16(x) { x = ((x & 0xFF00) >> 8) | ((x & 0x00FF) << 8); x = ((x & 0xF0F0) >> 4) | ((x & 0x0F0F) << 4); x = ((x & 0xCCCC) >> 2) | ((x & 0x3333) << 2); x = ((x & 0xAAAA) >> 1) | ((x & 0x5555) << 1); return x; },
  crc16X25(dataArr) {
    let crc = 0xFFFF;
    for (let b of dataArr) {
      b = this._rb(b);
      crc ^= (b << 8);
      for (let i = 0; i < 8; i++) {
        crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xFFFF : (crc << 1) & 0xFFFF;
      }
    }
    crc = this._r16(crc);
    crc ^= 0xFFFF;
    return crc;
  },
};

// ========== hex / 唤醒码工具 ==========
export function bytesToHexNoSpace(bytes) {
  return Array.from(bytes).map(b => b.toString(16).padStart(2, '0').toUpperCase()).join('');
}

// 唤醒码过筛：645/698 回包帧头可能随机带若干 FE(0xFE)，剥掉前导 FE 后返回从 68 开始的纯帧
export function stripWakeupFE(bytes) {
  let i = 0;
  while (i < bytes.length && bytes[i] === 0xFE) i++;
  return Array.from(bytes.slice(i));
}

// ========== 645/698 数据项字典 ==========
export const READ_DICT_645 = {
  'voltage':        [0x02, 0x01, 0xFF, 0x00],
  'current':        [0x02, 0x02, 0xFF, 0x00],
  'currentEnergy':     [0x00, 0x01, 0x00, 0x00],
  'currentEnergy_neg': [0x00, 0x02, 0x00, 0x00],
  'frozenTime':      [0x05, 0x06, 0x00, 0x01],
  'frozenEnergy':    [0x05, 0x06, 0x01, 0x01],
  'frozenEnergy_neg':[0x05, 0x06, 0x02, 0x01],
};

export const READ_DICT_698 = {
  'voltage':        [0x05, 0x01, 0x01, 0x20, 0x00, 0x02, 0x00, 0x00],
  'current':        [0x05, 0x01, 0x01, 0x20, 0x01, 0x02, 0x00, 0x00],
  'currentEnergy':     [0x05, 0x01, 0x01, 0x00, 0x10, 0x02, 0x00, 0x00],
  'frozenEnergy': [
    0x05, 0x03, 0x01, 0x50, 0x04, 0x02, 0x00,    // GET-Request[5]→GetRequestRecord[3], PIID=01, OAD=50040200
    0x09, 0x01,                                    // RSD: Selector9, n=1 (上第1次记录)
    0x03,                                          // RCSD: 3列选择
    0x00, 0x00, 0x10, 0x02, 0x00,                  // CSD[0]: OAD=00100200 (冻结正向有功总)
    0x00, 0x00, 0x20, 0x02, 0x00,                  // CSD[1]: OAD=00200200 (冻结反向有功总)
    0x00, 0x50, 0x04, 0x02, 0x00,                  // CSD[2]: OAD=50040200 (日冻结数据时间)
    0x00,                                          // 分隔NULL
  ],
  'currentEnergy_neg': [0x05, 0x01, 0x01, 0x00, 0x20, 0x02, 0x00, 0x00],
};

export const DAR_DESC_698 = {
  0: '成功', 1: '硬件故障', 2: '暂时失效', 3: '拒绝读写',
  4: '对象未定义', 5: '接口类不符合', 6: '对象不存在',
  7: '类型不匹配', 8: '越界', 9: '数据块不可用',
  15: '密码错/未授权'
};

export const ITEM_META = {
  voltage:       { label: '电压', unit: 'V',   scale: 10 },
  current:         { label: '电流', unit: 'A',   scale: 1000 },
  currentEnergy:     { label: '当前电量', unit: 'kWh', scale: 100, security: true },
  currentEnergy_neg: { label: '当前反向电量', unit: 'kWh', scale: 100, security: true },
  frozenEnergy:      { label: '冻结电量', unit: 'kWh', scale: 100, security: true },
  frozenEnergy_neg:  { label: '冻结反量', unit: 'kWh', scale: 100, security: true },
  frozenTime:        { label: '日冻结', unit: '',     scale: 1,   security: true },
};

export const ITEM_META_BY_DI = (() => {
  const map = {};
  for (const [key, di] of Object.entries(READ_DICT_645)) {
    const diKey = di.map(b => b.toString(16).padStart(2, '0').toUpperCase()).join('');
    map[diKey] = { key, ...ITEM_META[key] };
  }
  return map;
})();

export const OAD_TO_KEY = {
  '20000200': 'voltage', '20010200': 'current',
  '00100200': 'currentEnergy', '00200200': 'currentEnergy_neg',
  '50040200': 'frozenEnergy',
};

export const ITEM_META_BY_OAD = {};
for (const [oad, key] of Object.entries(OAD_TO_KEY)) {
  ITEM_META_BY_OAD[oad] = { key, ...ITEM_META[key], oad };
}

// ========== 反查 ==========
export function lookupMeta645(pure645) {
  if (!pure645 || pure645.length < 14) return null;
  const ctrlCode = pure645[8];
  if ((ctrlCode & 0x40) === 0x40) return null;
  const di = [pure645[10], pure645[11], pure645[12], pure645[13]].map(b => (b - 0x33 + 256) & 0xFF);
  // ★ 645 帧内 DI 按 DI0..DI3（低字节在前）传输，而字典键是 DI3DI2DI1DI0，
  //   直接拼接会得到 "00FF0202" 而字典里是 "0202FF00"，永远匹配不上。必须先反转再比对。
  const diKey = di.slice().reverse().map(b => b.toString(16).padStart(2, '0').toUpperCase()).join('');
  return ITEM_META_BY_DI[diKey] || null;
}

export function lookupMeta698(mFrame) {
  for (let i = 0; i + 6 < mFrame.length; i++) {
    if (mFrame[i] === 0x85) {
      const oadKey = mFrame.slice(i + 3, i + 7).map(b => b.toString(16).padStart(2, '0').toUpperCase()).join('');
      const meta = ITEM_META_BY_OAD[oadKey];
      if (meta) return meta;
    }
  }
  return null;
}

// ========== BCD / 错误码 ==========
export function parseBCDToFloat645(bytes, sc = 100) {
  let resultStr = '';
  let isNegative = false;
  for (let i = bytes.length - 1; i >= 0; i--) {
    let val = (bytes[i] - 0x33 + 256) % 256;
    if (sc === 1000 && i === bytes.length - 1) {
      if ((val & 0x80) === 0x80) isNegative = true;
      val = val & 0x7F;
    }
    const hi = (val >> 4) & 0x0F;
    const lo = val & 0x0F;
    if (hi > 9 || lo > 9) return null;
    resultStr += hi.toString() + lo.toString();
  }
  const fixDigits = sc === 10 ? 1 : sc === 100 ? 2 : 3;
  let floatVal = parseInt(resultStr, 10) / sc;
  if (isNegative && floatVal !== 0) floatVal = -floatVal;
  return Number(floatVal.toFixed(fixDigits));
}

export function translate645Error(errCode) {
  if (errCode === null || errCode === undefined) return '通信超时/无响应';
  if ((errCode & 0x02) === 0x02) return '电表无此寄存器';
  if ((errCode & 0x04) === 0x04) return '密码错误或操作未授权';
  if ((errCode & 0x08) === 0x08) return '通信速率不支持更改';
  if ((errCode & 0x10) === 0x10) return '年时区数超限';
  if ((errCode & 0x20) === 0x20) return '日时段数超限';
  if ((errCode & 0x40) === 0x40) return '费率数超限';
  if ((errCode & 0x01) === 0x01) return '其它错误';
  return `未知异常码(0x${errCode.toString(16).toUpperCase()})`;
}

// ========== 698 安全壳 / MAC / PIID ==========
let _macWarningShown = false;

// ESAM SM4-CMAC 安全签名计算
// ⚠️ 当前为硬编码临时实现，正式发布前必须替换为掌机 ESAM 安全芯片的动态计算
export function computeMAC698(plainApdu) {
  if (!_macWarningShown) {
    _macWarningShown = true;
    console.warn('[SECURITY] computeMAC698 使用硬编码 MAC，非 ESAM 动态签名。');
  }
  return [0x66, 0x32, 0x0D, 0xB7, 0x31, 0x58, 0xA3, 0x5A,
          0x25, 0x5D, 0x05, 0x17, 0x58, 0xE9, 0x5E, 0xD4];
}

// 将裸 APDU 包裹为 DL/T698.45 SECURITY-APDU 格式: [10 00 len] [plainApdu] [01 10] [16B MAC]
export function wrapSecurity698(plainApdu) {
  const mac = computeMAC698(plainApdu);
  const innerLen = plainApdu.length;
  return [0x10, 0x00, innerLen, ...plainApdu, 0x01, 0x10, ...mac];
}

// 698 PIID 动态自增（0~63 循环），模块级计数器，防止短间隔重抄被电表拒绝
let _piidCounter = 0;
export function nextPIID() {
  _piidCounter = (_piidCounter + 1) & 63;
  return _piidCounter;
}

// ========== 组帧 ==========
// V2.0 自定义帧：`[帧头55][通道CH][功能码FC][长度2B 高+低][数据N][CS]`
// CS = SUM(0x55..数据末尾) & 0xFF ^ 0xFF
// 供各页统一组帧（原 anti-theft buildFrame / data·clamp-monitor buildV2Frame 四处重复实现，收敛到此）
export function buildV2Frame(funcCode, dataBytes, channel = 0) {
  const ch = channel || 0;
  const len = dataBytes.length;
  const frame = [0x55, ch, funcCode, (len >> 8) & 0xFF, len & 0xFF, ...dataBytes];
  const cs = (frame.reduce((a, b) => (a + b) & 0xFF, 0)) ^ 0xFF;
  frame.push(cs);
  return frame;
}

// ========== 收帧校验 ==========
// 与 buildV2Frame 同一 CS 算法：CS = SUM(帧头..数据末尾) & 0xFF ^ 0xFF
// （已用现场抓包验证：AA 00 73 00 04 01 01 18 76 → 0xB1^0xFF = 0x4E ✓）
export function calcV2Checksum(bytes) {
  let sum = 0;
  for (let i = 0; i < bytes.length; i++) sum = (sum + bytes[i]) & 0xFF;
  return sum ^ 0xFF;
}

/**
 * V2 完整帧严格校验：帧头(0x55/0xAA) + 长度自洽 + CS 三项全过才放行。
 * 背景：接收链路原来只查帧头和长度上限，不验 CS —— BLE 缓冲区一旦错位，
 * 其他功能码的数据帧可能被切成「功能码恰好=0x22」的垃圾帧，解析出假电表。
 * @param {Array|Uint8Array} frame 含帧头到 CS 的完整帧
 * @returns {{ok:boolean, reason:string, funcCode?:number, dataLen?:number}}
 */
export function verifyV2Frame(frame) {
  if (!frame || frame.length < 6) return { ok: false, reason: 'too-short' };
  const head = frame[0];
  if (head !== 0x55 && head !== 0xAA) return { ok: false, reason: 'bad-head' };
  const funcCode = frame[2];
  const dataLen = (frame[3] << 8) | frame[4];
  // 长度自洽：帧总长必须恰为 帧头1+通道1+功能码1+长度2+数据N+CS1
  if (frame.length !== 6 + dataLen) {
    return { ok: false, reason: 'len-mismatch', funcCode, dataLen };
  }
  const csExpect = calcV2Checksum(Array.from(frame.slice(0, frame.length - 1)));
  if (csExpect !== frame[frame.length - 1]) {
    return { ok: false, reason: 'cs-mismatch', funcCode, dataLen };
  }
  return { ok: true, reason: '', funcCode, dataLen };
}

// 0x96 主控版本回包解析：上行数据域是 ASCII 版本串，逐字节 String.fromCharCode
// 供 data.vue / anti-theft.vue / monitor.vue 三处统一调用（原三种写法：map().join / ...data / apply+Array.from）
export function parseMasterVersion(data) {
  if (!data || data.length < 1) return '';
  return data.map(b => String.fromCharCode(b)).join('');
}

export function build645RequestFrame(meterNo, type) {
  const diRaw = READ_DICT_645[type];
  if (!diRaw) return null;
  const diProcessed = [...diRaw].reverse().map(b => (b + 0x33) & 0xFF);
  const bcdReversed = [];
  for (let i = 10; i >= 0; i -= 2) bcdReversed.push(parseInt(meterNo.substr(i, 2), 16));
  const body = [0x68, ...bcdReversed, 0x68, 0x11, 0x04, ...diProcessed];
  const cs = body.reduce((acc, b) => (acc + b) & 0xFF, 0);
  return [...body, cs, 0x16];
}

export function build698RequestFrame(meterNo, type) {
  const template = READ_DICT_698[type];
  if (!template) return null;
  const plainApdu = [...template];
  plainApdu[2] = nextPIID();  // 动态注入 PIID
  const apdu = wrapSecurity698(plainApdu);
  const bcdReversed = [];
  for (let i = 10; i >= 0; i -= 2) bcdReversed.push(parseInt(meterNo.substr(i, 2), 16));
  const addrArea = [0x05, ...bcdReversed, 0x10];  // 1+6+1=8B
  const length = 2 + 1 + addrArea.length + 2 + apdu.length + 2;
  const l_l = length & 0xFF, l_h = (length >> 8) & 0xFF;
  const headerToCalc = [l_l, l_h, 0x43, ...addrArea];
  const hcs = DLT698.crc16X25(new Uint8Array(headerToCalc));
  const frameBody = [...headerToCalc, hcs & 0xFF, (hcs >> 8) & 0xFF, ...apdu];
  const fcs = DLT698.crc16X25(new Uint8Array(frameBody));
  return [0x68, ...frameBody, fcs & 0xFF, (fcs >> 8) & 0xFF, 0x16];
}

export function build645FullCmd(meterNo, type) {
  const pure645 = build645RequestFrame(meterNo, type);
  if (!pure645) return null;
  const bcdForward = [];
  for (let i = 0; i < 12; i += 2) bcdForward.push(parseInt(meterNo.substr(i, 2), 16));
  const payload = [...bcdForward, 0x02, ...pure645];
  return new Uint8Array(buildV2Frame(0x52, payload));
}

export function build698FullCmd(meterNo, type) {
  const pure698 = build698RequestFrame(meterNo, type);
  if (!pure698) return null;
  const bcdForward = [];
  for (let i = 0; i < 12; i += 2) bcdForward.push(parseInt(meterNo.substr(i, 2), 16));
  const payload = [...bcdForward, 0x03, 0xFE, 0xFE, 0xFE, 0xFE, ...pure698];
  return new Uint8Array(buildV2Frame(0x52, payload));
}

export function build53MultiCmd(meters, type, segmentTotal = 0, segIndex = 0, defaultProtocol = '698') {
  const meterBlocks = [];
  for (const m of meters) {
    const bcdForward = [];
    for (let i = 0; i < 12; i += 2) bcdForward.push(parseInt(m.addr.substr(i, 2), 16));
    const is698 = m.protocol ? m.protocol === '698' : defaultProtocol === '698';
    let requestData, protoType;
    if (is698) {
      const pure698 = build698RequestFrame(m.addr, type);
      if (!pure698) continue;
      requestData = [0xFE, 0xFE, 0xFE, 0xFE, ...pure698];
      protoType = 0x03;
    } else {
      requestData = build645RequestFrame(m.addr, type);
      if (!requestData) continue;
      protoType = 0x02;
    }
    const dataLen = requestData.length;
    meterBlocks.push([...bcdForward, protoType, (dataLen >> 8) & 0xFF, dataLen & 0xFF, ...requestData]);
  }
  if (meterBlocks.length === 0) return null;
  // 分段头: [segmentTotal][segIndex][meterCount]
  const dataPayload = [segmentTotal & 0xFF, segIndex & 0xFF, meterBlocks.length];
  for (const block of meterBlocks) dataPayload.push(...block);
  return new Uint8Array(buildV2Frame(0x53, dataPayload));
}

// ========== 698 响应解析 ==========
export function parse698Response(mFrame, oad) {
  const data = mFrame;
  if (data.length < 14 || data[0] !== 0x68 || data[data.length - 1] !== 0x16) {
    return { success: false, error: '无效698帧' };
  }
  let pos = 3;
  const saFlag = data[pos + 1];
  const addrLen = (saFlag & 0x0F) + 1;
  let apdu = data.slice(pos + 2 + addrLen + 1 + 2, data.length - 3);

  if (apdu[0] === 0x90 && apdu[1] === 0x00) {
    const lenByte = apdu[2];
    let head = 3, apduLen = -1;
    if (lenByte <= 0x7F) { head = 3; apduLen = lenByte; }
    else if (lenByte === 0x81) { head = 4; apduLen = apdu[3]; }
    else if (lenByte === 0x82) { head = 5; apduLen = (apdu[3] << 8) | apdu[4]; }
    else return { success: false, error: '安全壳A-XDR长度异常' };
    // ★ 必须按 A-XDR 声明长度截断明文 APDU，丢弃尾部安全尾(01 00 04)与 MAC。
    //   只 slice(head) 剥头不截尾，残留的 MAC 字节会被 parseDE 当成数据类型继续解析，
    //   产出随机伪值（典型现象：单相表多出一个 B 相 0.00 / 0.206 等随机数）。
    apdu = apdu.slice(head, head + apduLen);
  }

  let svcPos = -1;
  for (let i = 0; i < apdu.length - 1; i++) { if (apdu[i] === 0x85) { svcPos = i; break; } }
  if (svcPos === -1) {
    for (let i = 0; i < apdu.length - 1; i++) { if (apdu[i] === 0xEE) { svcPos = i; break; } }
    if (svcPos !== -1) {
      const errPIID = apdu[svcPos + 1];
      const errInfo = apdu.slice(svcPos + 2);
      return { success: false, error: `ERROR-Response PIID=0x${errPIID.toString(16)} DAR=... 原始数据: ${Array.from(errInfo).map(b => b.toString(16).padStart(2, '0').toUpperCase()).join(' ')}` };
    }
    return { success: false, error: '未找到GetResponse或ERROR-Response服务' };
  }
  const subType = apdu[svcPos + 1];
  let idx = svcPos + 7;  // 跳过 85(1) + subType(1) + PIID(1) + OAD(4) = 7B

  const resultType = apdu[idx]; idx++;
  if (resultType !== 0x01) {
    if (resultType === 0x00 && idx < apdu.length) {
      const dar = apdu[idx];
      const darText = DAR_DESC_698[dar] || '未知(' + dar + ')';
      if (dar === 2) {
        return { success: false, error: 'DAR=2: 电表暂时失效', needRetry: true, dar: dar };
      }
      return { success: false, error: 'DAR错误: ' + darText + ' (码=' + dar + ')' };
    }
    return { success: false, error: '结果类型非数据: 0x' + resultType.toString(16) };
  }

  const values = [];
  // A-XDR 递归下降解析。★ 每个分支都做越界保护：
  // 越界时 bytes[i+n] 为 undefined，位运算会静默产出 0，导致"凭空多出一个 0 值"的假数据。
  const parseDE = (bytes, start) => {
    let i = start;
    while (i < bytes.length) {
      const t = bytes[i];
      if (t === 0x01 || t === 0x02) {
        if (i + 1 >= bytes.length) break;
        const m = bytes[i + 1]; i += 2;
        for (let j = 0; j < m; j++) i = parseDE(bytes, i);
      } else if (t === 0x06) {
        if (i + 4 >= bytes.length) break;
        values.push(((bytes[i + 1] << 24) | (bytes[i + 2] << 16) | (bytes[i + 3] << 8) | bytes[i + 4]) >>> 0);
        i += 5;
      } else if (t === 0x05) {
        if (i + 4 >= bytes.length) break;
        values.push((bytes[i + 1] << 24) | (bytes[i + 2] << 16) | (bytes[i + 3] << 8) | bytes[i + 4]);
        i += 5;
      } else if (t === 0x12) {
        if (i + 2 >= bytes.length) break;
        values.push((bytes[i + 1] << 8) | bytes[i + 2]);
        i += 3;
      } else if (t === 0x10) {
        if (i + 2 >= bytes.length) break;
        let v = (bytes[i + 1] << 8) | bytes[i + 2];
        if (v & 0x8000) v -= 0x10000;
        values.push(v);
        i += 3;
      } else if (t === 0x11 || t === 0x16 || t === 0x0F) {
        if (i + 1 >= bytes.length) break;
        let v = bytes[i + 1];
        if (t === 0x0F && (v & 0x80)) v -= 0x100;
        values.push(v);
        i += 2;
      } else if (t === 0x09 || t === 0x0A) {
        if (i + 1 >= bytes.length) break;
        const sl = bytes[i + 1];
        i += 2 + sl;
      } else {
        i++;
      }
    }
    return i;
  };
  parseDE(apdu, idx);
  if (values.length === 0) return { success: false, error: '未找到有效数据' };
  if (oad === '20000200' || oad === '20010200') return { success: true, rawValue: values[0], values: values.slice(0, 3) };
  if (oad === '00100200' || oad === '00200200') return { success: true, rawValue: values[0], values: values.slice(0, 5) };
  return values.length === 1 ? { success: true, rawValue: values[0] } : { success: true, values };
}

// ========== 645 抄读回包解析（纯函数，供各页 0x52/0x53 复用） ==========
// 输入 645 裸帧（可能带前导 FE 唤醒码），剥壳 + 结构校验 + 异常检测 + 数据域提取，
// 返回结构化中间态。页面只负责"结果落点 + 队列推进"等编排，协议算法细节统一走这里。
export function parse645MeterFrame(subFrame) {
  const pure = stripWakeupFE(subFrame);
  if (pure.length < 12 || pure[0] !== 0x68 || pure[7] !== 0x68) {
    return { ok: false, abnormal: false, errCode: null, errText: null, ctrlCode: null, dataLen: 0, valueBytes: [] };
  }
  const ctrlCode = pure[8];
  const dataLen = pure[9];
  const abnormal = (ctrlCode & 0x40) === 0x40;
  if (abnormal || dataLen <= 4) {
    const errCode = dataLen > 0 ? (pure[10] - 0x33 + 256) % 256 : null;
    return { ok: true, abnormal, errCode, errText: translate645Error(errCode), ctrlCode, dataLen, valueBytes: [] };
  }
  return { ok: true, abnormal: false, errCode: null, errText: null, ctrlCode, dataLen, valueBytes: pure.slice(14, 10 + dataLen) };
}

// 645 三相数据提取：kind='voltage'(2B×3, scale10) | 'current'(3B×3, scale1000)
// 返回 { a, b, c }，解析失败为 null
export function extract645ThreePhase(valueBytes, kind) {
  if (kind === 'voltage') {
    if (valueBytes.length < 6) return { a: null, b: null, c: null };
    return {
      a: parseBCDToFloat645(valueBytes.slice(0, 2), 10),
      b: parseBCDToFloat645(valueBytes.slice(2, 4), 10),
      c: parseBCDToFloat645(valueBytes.slice(4, 6), 10),
    };
  }
  if (kind === 'current') {
    if (valueBytes.length < 9) return { a: null, b: null, c: null };
    return {
      a: parseBCDToFloat645(valueBytes.slice(0, 3), 1000),
      b: parseBCDToFloat645(valueBytes.slice(3, 6), 1000),
      c: parseBCDToFloat645(valueBytes.slice(6, 9), 1000),
    };
  }
  return { a: null, b: null, c: null };
}

// 698 三相格式化：把 parse698Response 的 values 按 scale 转成 A/B/C 相位字符串数组
export function format698ThreePhase(parsed, scale) {
  const phases = ['--', '--', '--'];
  if (parsed && parsed.values) {
    for (let i = 0; i < Math.min(parsed.values.length, 3); i++) {
      phases[i] = (parsed.values[i] / scale).toFixed(scale === 10 ? 1 : scale === 100 ? 2 : 3);
    }
  }
  return phases;
}

// 0x53 多表回包子包遍历：剥离 [表号6B][协议1B][长度2B][子帧N] 结构
// 返回 { totalSegments, currentSegment, meterCount, packets:[{addrHex,protoType,subFrame,isFailed}], overflowAddr }
// overflowAddr：子包长度越界时记录该表号（表头不足静默 break 时为 null），供页面补诊断日志
export function parse53SubPackets(data) {
  if (!data || data.length < 3) return { totalSegments: 0, currentSegment: 0, meterCount: 0, packets: [], overflowAddr: null };
  const totalSegments = data[0];
  const currentSegment = data[1];
  const meterCount = data[2];
  const packets = [];
  let overflowAddr = null;
  let p = 3;
  for (let m = 0; m < meterCount; m++) {
    if (p + 9 > data.length) break;
    const addrHex = Array.from(data.slice(p, p + 6)).map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase();
    p += 6;
    const protoType = data[p]; p += 1;
    const subLen = (data[p] << 8) | data[p + 1]; p += 2;
    if (p + subLen > data.length) { overflowAddr = addrHex; break; }
    const subFrame = data.slice(p, p + subLen);
    p += subLen;
    const isFailed = subLen === 16 && subFrame.every(b => b === 0xFF);
    packets.push({ addrHex, protoType, subFrame, isFailed });
  }
  return { totalSegments, currentSegment, meterCount, packets, overflowAddr };
}

// 698 日冻结(50040200)纯解析：剥 APDU + 安全壳 → 提取冻结时间 + 扫描 01 05 06 电量数据块
// 返回 { abnormal, formattedTime, posVal, negVal }；异常响应(0xEE)时 abnormal=true
export function parse698FrozenEnergy(mFrame) {
  let pos3 = 3;
  const saFlag3 = mFrame[pos3 + 1];
  const addrLen3 = (saFlag3 & 0x0F) + 1;
  const apduStart3 = pos3 + 2 + addrLen3 + 1 + 2;
  const apduEnd3 = mFrame.length - 3;
  let pureApdu3 = (apduStart3 < apduEnd3) ? mFrame.slice(apduStart3, apduEnd3) : [];
  if (pureApdu3[0] === 0x90 && pureApdu3[1] === 0x00) {
    const lenByte3 = pureApdu3[2];
    if (lenByte3 <= 0x7F) pureApdu3 = pureApdu3.slice(3);
    else if (lenByte3 === 0x81) pureApdu3 = pureApdu3.slice(4);
    else if (lenByte3 === 0x82) pureApdu3 = pureApdu3.slice(5);
  }
  if (pureApdu3[0] === 0xEE) {
    return { abnormal: true, formattedTime: '--', posVal: 0, negVal: 0 };
  }
  let formattedTime = '--';
  let scanStart = 0;
  for (let ti = 0; ti + 8 < pureApdu3.length; ti++) {
    if (pureApdu3[ti] === 0x1C) {
      const y = (pureApdu3[ti + 1] << 8) | pureApdu3[ti + 2];
      const mo = pureApdu3[ti + 3], d = pureApdu3[ti + 4], h = pureApdu3[ti + 5], mi = pureApdu3[ti + 6];
      if (y >= 2000 && y <= 2100 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
        formattedTime = y + '-' +
          (mo < 10 ? '0' + mo : mo) + '-' +
          (d < 10 ? '0' + d : d) + ' ' +
          (h < 10 ? '0' + h : h) + ':' +
          (mi < 10 ? '0' + mi : mi);
        scanStart = ti + 8;
        break;
      }
    }
  }
  const arrays = [];
  let si = scanStart;
  while (si < pureApdu3.length - 27) {
    if (pureApdu3[si] === 0x01 && pureApdu3[si + 1] === 0x05 && pureApdu3[si + 2] === 0x06) {
      arrays.push(si);
      si += 27;
    } else { si++; }
  }
  let posVal = 0, negVal = 0;
  if (arrays.length >= 2) {
    const rawPos = ((pureApdu3[arrays[0] + 3] << 24) | (pureApdu3[arrays[0] + 4] << 16) | (pureApdu3[arrays[0] + 5] << 8) | pureApdu3[arrays[0] + 6]) >>> 0;
    posVal = Number((rawPos / 100).toFixed(2));
    const rawNeg = ((pureApdu3[arrays[1] + 3] << 24) | (pureApdu3[arrays[1] + 4] << 16) | (pureApdu3[arrays[1] + 5] << 8) | pureApdu3[arrays[1] + 6]) >>> 0;
    negVal = Number((rawNeg / 100).toFixed(2));
  }
  return { abnormal: false, formattedTime, posVal, negVal };
}
