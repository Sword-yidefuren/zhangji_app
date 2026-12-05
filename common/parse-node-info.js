/**
 * 0x22/0x2A/0x00 搜表回包解析：国网/南网双协议分支
 *
 * 0x22 国网: [0]=节点总数1B + N×33B块
 *       块 = 9B头(NTB归属1 + NTB4 + CRC24 3 + 信道标识1) + 24B节点体
 *       节点体: NID3 发现标志1 MAC6 SNR1 RSSI1 TEI2 代理TEI2 层级1
 *               逻辑相线1 路径成功率1 上行RF跳数1 与PCO成功率1 与PCO下行成功率1 邻居数2
 *
 * 0x22 南网（2026-09-04 真实抓包修正）: 9B头(节点总数1 + NTB4 + CRC24 3 + 信道1)
 *       每节点 29B(SNID1 发现标志1 TEI2 代理TEI2 层级1 MAC6 SNR1 RSSI1
 *                   相线1 路径最小成功率1 与PCO成功率4 与PCO下行4 路由条目2 邻居2)
 *       ⚠️ 实际报文块步进 37B = 29B 节点 + 8B PCO 摘要(PCO MAC6 + 2B)，末节点可无摘要
 *       ⚠️ 多字节字段均为小端（TEI/路由/邻居/PCO成功率 4B），实测: TEI=0300→3, PCO=4E000000→78
 *
 * 0x2A（查询侦听节点信息，多节点）: data[0]=查询状态(01=已侦听/FF=未侦听)
 *       国网: 状态1B + 33B结构体（含NTB归属，字段偏移与0x22块一致）
 *       南网: 状态1B + 8B头(NTB4+CRC24 3+信道1) + 29B节点块
 *             （与0x22南网节点块完全一致，小端：SNID1+发现1+TEI2+代理TEI2+层级1+MAC6
 *              +SNR1+RSSI1+相线1+路径最小成功率1+PCO成功率4+PCO下行4+路由2+邻居2）
 *
 * 返回统一结构 { nodes:[{mac,nid,snr,rssi,level,successRate,...}], meta:{nodeCount,...} }
 * 字段名与国网原有解析对齐，下游页面模板零改动；南网 nid 显示为节点自己的 SNID。
 */
const GW_HEAD = 1,  GW_BLOCK = 33;   // 国网：节点数后每 33B 一块（9B头+24B节点体）
const NW_HEAD = 9,  NW_BLOCK = 29, NW_STEP = 37;  // 南网0x22：9B头；节点 29B；实际步进 37B(29+8摘要)
const NW2A_HEAD = 9;                 // 南网0x2A：status1B + 8B头(NTB4+CRC24 3+信道1)，节点块从偏移9开始

function toHex(bytes) {
  return Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase();
}

// 合法电表号：12 位 BCD（每位 0-9，无 A-F）。
// 载波网络里的非计量设备（CCO/路由/中继）MAC 含 A-F；scene 用错（国网界面解析南网帧，
// 或反之）导致的字节错位也会切出含 A-F 的乱码——这两种都不应作为「电表号」显示，统一过滤。
// 另：全 0 地址（000000000000）是无效应答/未初始化节点的占位，必须排除，
//     否则会被当成合法电表插入档案（现场已复现）。
function isBcdMeter(mac) {
  if (typeof mac !== 'string' || !/^[0-9]{12}$/.test(mac)) return false;
  if (mac === '000000000000') return false;   // 全 0：无效地址
  return true;
}

// 小端无符号整数（南网 0x22/0x2A 实测多字节字段为小端）
function leInt(bytes) {
  let v = 0;
  for (let i = bytes.length - 1; i >= 0; i--) v = (v << 8) | bytes[i];
  return v >>> 0;
}

// ── 内部：解析单个国网 33B 块（0x22 与 0x2A 共用） ──
function parseGwBlock(data, base) {
  return {
    mac:  toHex(data.slice(base + 13, base + 19)),
    nid:  toHex(data.slice(base + 9, base + 12)),
    snr:  data[base + 19],
    rssi: data[base + 20],                   // 原始字节（信号强度正着表示，不做补码换算）
    level: data[base + 25],
    successRate: data[base + 27],              // 路径成功率 1B
    pcoSuccess:    data[base + 29],            // 与PCO成功率 1B
    pcoDownSuccess: data[base + 30],           // 与PCO下行成功率 1B
  };
}

// ── 内部：解析单个南网 0x22/0x2A 29B 节点块（含每节点 SNID/发现标志，小端） ──
//   withPco=true  : 0x22，节点块后紧跟 8B PCO 摘要，提取 pcoMac
//   withPco=false : 0x2A，节点块连续 29B 无摘要，不提取 pcoMac（否则会误吞下一块前6字节）
function parseNwBlock29(data, base, withPco) {
  const snid = data[base];
  const mac = toHex(data.slice(base + 7, base + 13));
  const obj = {
    snid,                                        // 节点SNID（网络级，本包内相同）
    discoverFlag: data[base + 1],                // 发现列表接收标志（任意值）
    tei:     leInt(data.slice(base + 2, base + 4)),
    proxyTei: leInt(data.slice(base + 4, base + 6)),
    level: data[base + 6],
    mac,
    nid:  snid.toString(16).padStart(2, '0').toUpperCase(),  // 显示 SNID
    snr:  data[base + 13],
    rssi: data[base + 14],                   // 原始字节（信号强度正着表示，不做补码换算）
    phase: data[base + 15],                    // 逻辑相线
    successRate: data[base + 16],              // 路径最小通信成功率 1B
    minSuccessRate: data[base + 16],
    pcoSuccess:     leInt(data.slice(base + 17, base + 21)),  // 与PCO成功率 4B 小端百分比
    pcoDownSuccess: leInt(data.slice(base + 21, base + 25)),  // 与PCO下行成功率 4B
    routeCount:     leInt(data.slice(base + 25, base + 27)),  // 上行路由条目数
    neighborCount:  leInt(data.slice(base + 27, base + 29)),  // 邻居节点数
  };
  // 可选：29B 节点后的 8B PCO 摘要（仅 0x22 有，0x2A 节点连续无摘要）
  if (withPco && base + NW_BLOCK + 6 <= data.length) {
    obj.pcoMac = toHex(data.slice(base + NW_BLOCK, base + NW_BLOCK + 6));
  }
  return obj;
}

// ── 0x22 国网解析（字节偏移与原有代码完全一致，行为不变） ──
export function parseNodeInfo22Guowang(data) {
  if (!data || data.length < GW_HEAD) return { nodes: [], meta: {} };
  const nodeCount = data[0];
  const meta = { nodeCount };
  if (nodeCount === 0 || nodeCount > 32) return { nodes: [], meta };
  // ★ 结构门槛：数据域必须装得下 nodeCount 个完整块，否则整帧拒收。
  //   原来只在中途越界时 break、已解析的“半个好节点”照样上屏——垃圾帧切出
  //   的巧合 BCD 地址（如 030424100000 时间戳串）就是这样混进来的。
  if (data.length < GW_HEAD + nodeCount * GW_BLOCK) {
    meta.rejected = 'len-mismatch';
    return { nodes: [], meta };
  }
  const nodes = [];
  for (let i = 0; i < nodeCount; i++) {
    const base = GW_HEAD + i * GW_BLOCK;
    const n = parseGwBlock(data, base);
    if (isBcdMeter(n.mac)) nodes.push(n);
  }
  meta.rawCount = nodeCount;        // 帧内原始节点数
  meta.meterCount = nodes.length;   // 合法 BCD 电表数（过滤后）
  return { nodes, meta };
}

// ── 0x22 南网解析（9B头 + 步进37B 取 29B 节点；末节点可 29B 收尾） ──
export function parseNodeInfo22Nanwang(data) {
  if (!data || data.length < NW_HEAD) return { nodes: [], meta: {} };
  const nodeCount = data[0];
  const meta = {
    nodeCount,
    ntb:  toHex(data.slice(1, 5)),               // 节点接收NTB
    crc24: toHex(data.slice(5, 8)),              // 报文CRC24
    channelId: data[8],                          // 00=载波信道 01=无线信道
  };
  if (nodeCount === 0 || nodeCount > 32) return { nodes: [], meta };
  // ★ 结构门槛：南网 0x22 步进 37B、末节点可无 8B PCO 摘要，
  //   故最小长度 = 9B头 + (n-1)×37 + 29；装不下即整帧拒收（理由同国网分支）。
  if (data.length < NW_HEAD + (nodeCount - 1) * NW_STEP + NW_BLOCK) {
    meta.rejected = 'len-mismatch';
    return { nodes: [], meta };
  }
  const nodes = [];
  for (let i = 0; i < nodeCount; i++) {
    const base = NW_HEAD + i * NW_STEP;          // 9, 46, 83, 120 ...
    if (base + NW_BLOCK > data.length) break;    // 至少需要 29B 表计体
    const n = parseNwBlock29(data, base, true);
    if (isBcdMeter(n.mac)) nodes.push(n);
  }
  meta.rawCount = nodeCount;
  meta.meterCount = nodes.length;
  return { nodes, meta };
}

// ── 0x22 统一入口：按 scene 分发 ──
export function parseNodeInfo22(data, scene) {
  return (scene === 'nanwang') ? parseNodeInfo22Nanwang(data) : parseNodeInfo22Guowang(data);
}

// ── 0x2A 查询侦听节点信息（单节点，data[0]=查询状态） ──
export function parseNodeInfo2AGuowang(data) {
  const status = data && data.length > 0 ? data[0] : -1;
  const meta = { status, nodeCount: 0 };
  if (status !== 0x01) return { nodes: [], meta };        // FF=未侦听到数据或未设置侦听
  if (data.length < 1 + GW_BLOCK) return { nodes: [], meta };
  meta.nodeCount = 1;
  const n = parseGwBlock(data, 1);
  meta.rawCount = 1;
  meta.meterCount = isBcdMeter(n.mac) ? 1 : 0;
  return { nodes: isBcdMeter(n.mac) ? [n] : [], meta };
}

export function parseNodeInfo2ANanwang(data) {
  const status = data && data.length > 0 ? data[0] : -1;
  const meta = {
    status,
    nodeCount: 0,
    ntb:  data && data.length >= 5  ? toHex(data.slice(1, 5)) : '',    // 节点接收NTB 4B
    crc24: data && data.length >= 8 ? toHex(data.slice(5, 8)) : '',    // 报文CRC24 3B
    channelId: data && data.length >= 9  ? data[8] : -1,               // 0=载波 1=无线
  };
  if (status !== 0x01) return { nodes: [], meta };        // FF=未侦听到数据
  if (data.length < NW2A_HEAD + 29) return { nodes: [], meta };   // 1状态+8头+29块=38B 起步
  // 头部 8B 共用一次，之后每节点连续 29B（无 0x22 的 8B PCO 摘要），按长度循环取块
  const nodes = [];
  let base = NW2A_HEAD;                                   // 节点块偏移 9
  while (base + 29 <= data.length) {
    const n = parseNwBlock29(data, base, false);          // 0x2A：节点连续 29B，不提取 pcoMac
    if (isBcdMeter(n.mac)) nodes.push(n);
    base += 29;
  }
  meta.rawCount = Math.floor((data.length - NW2A_HEAD) / 29);
  meta.nodeCount = meta.rawCount;
  meta.meterCount = nodes.length;
  return { nodes, meta };
}

// ── 0x2A 统一入口：按 scene 分发 ──
export function parseNodeInfo2A(data, scene) {
  return (scene === 'nanwang') ? parseNodeInfo2ANanwang(data) : parseNodeInfo2AGuowang(data);
}

// ── 0x31 查询网络信息：data = [查询状态1B][网络数M1B] + M×块 ──
// 国网块 15B: NID3 序号1 CCO MAC6 SNR1 RSSI1 调制1 信道1 频段1（SNR 在前）
// 南网块 13B: SNID1 序号1 CCO MAC6 SNR1 RSSI1 调制1 信道1 频段1（SNR 在前）
export function parseNetworkInfo31Guowang(data) {
  if (!data || data.length < 2) return { networks: [], meta: {} };
  const queryStatus = data[0];
  const networkCount = data[1];
  const meta = { queryStatus, networkCount };
  if (networkCount === 0 || networkCount > 16) return { networks: [], meta };
  const SIZE = 15;
  const networks = [];
  for (let i = 0; i < networkCount; i++) {
    const base = 2 + i * SIZE;
    if (base + SIZE > data.length) break;
    const ccoMac = toHex(data.slice(base + 4, base + 10));
    networks.push({
      nid: toHex(data.slice(base, base + 3)),
      seqNo: data[base + 3],
      ccoMac,
      ccoMacFormatted: ccoMac.match(/.{2}/g)?.join(':').toUpperCase() || ccoMac,
      rssiRaw: data[base + 11],              // RSSI 在后(base+11)
      snr: data[base + 10],                  // 国网：SNR 在前(base+10)
      modType: data[base + 12],
      channel: data[base + 13],
      freqBand: data[base + 14],
    });
  }
  return { networks, meta };
}

export function parseNetworkInfo31Nanwang(data) {
  if (!data || data.length < 2) return { networks: [], meta: {} };
  const queryStatus = data[0];
  const networkCount = data[1];
  const meta = { queryStatus, networkCount };
  if (networkCount === 0 || networkCount > 16) return { networks: [], meta };
  const SIZE = 13;
  const networks = [];
  for (let i = 0; i < networkCount; i++) {
    const base = 2 + i * SIZE;
    if (base + SIZE > data.length) break;
    const ccoMac = toHex(data.slice(base + 2, base + 8));
    const snid = data[base];
    networks.push({
      nid: snid.toString(16).padStart(2, '0').toUpperCase(),  // 显示 SNID
      snid,
      seqNo: data[base + 1],
      ccoMac,
      ccoMacFormatted: ccoMac.match(/.{2}/g)?.join(':').toUpperCase() || ccoMac,
      snr: data[base + 8],                   // 南网：SNR 在前(base+8)
      rssiRaw: data[base + 9],               // RSSI 在后(base+9)
      modType: data[base + 10],
      channel: data[base + 11],
      freqBand: data[base + 12],
    });
  }
  return { networks, meta };
}

// ── 0x31 统一入口：按 scene 分发（缺省/非 nanwang 一律按国网） ──
export function parseNetworkInfo31(data, scene) {
  return (scene === 'nanwang') ? parseNetworkInfo31Nanwang(data) : parseNetworkInfo31Guowang(data);
}
