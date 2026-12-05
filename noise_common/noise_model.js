/**
 * HPLC 背景噪声查询模型 — 微信小程序 JavaScript 模块
 * 
 * 算法来源：v4.0 桌面软件训练导出的 JSON 模型
 * 与桌面软件 query_noise() 函数完全等价
 * 
 * 用法:
 *   const model = NoiseModel.load(jsonData);
 *   const result = model.query(rssi, snr);
 *   // result = { noiseRaw, noiseNorm, grade, gradeLabel, method, samples }
 */

// 算法常量（与桌面软件一致）
var NOISE_MIN = -90;
var NOISE_MAX = 0;
var NOISE_GRADE_SMALL = -60;   // < -60: 小噪声
var NOISE_GRADE_MEDIUM = -30;  // < -30 且 >= -60: 中噪声
var KNN_K = 5;                  // 最近邻插值的邻居数

// 默认经验模型参数（无训练数据时使用）
var DEFAULT_MODEL_A = 0.889;
var DEFAULT_MODEL_B = 21.2;

/**
 * NoiseModel 类 —— 加载导出 JSON 并执行噪声查询
 */
function NoiseModel() {
  this.bins = {};         // {"rssi,snr": {noise, count}}  快速查找表
  this.binsList = [];     // [{rssi, snr, noise, count}]   用于 KNN 遍历
  this.p10 = null;
  this.p90 = null;
  this.meta = {};         // 训练元数据
  this.isReady = false;
}

/**
 * 从 JSON 数据加载模型（JSON 由 v4.0 桌面软件导出）
 * @param {Object|string} jsonData - JSON 对象或 JSON 字符串
 * @returns {NoiseModel} 加载完成的模型实例
 */
NoiseModel.prototype.load = function(jsonData) {
  if (typeof jsonData === 'string') {
    jsonData = JSON.parse(jsonData);
  }

  var data = jsonData;

  // 兼容两种 JSON 格式：紧凑格式 (v/b) 和可读格式 (version/bins)
  this.p10 = data.p10;
  this.p90 = data.p90;
  this.meta = {
    version: data.v || data.version || '4.0',
    trainedAt: data.t || data.trained_at || '',
    totalFrames: data.total_frames || 0,
    totalWindows: data.total_windows || 0,
    totalMeters: data.total_meters || 0,
    binCount: 0
  };

  var binsArray = data.bins || data.b || [];
  this.bins = {};
  this.binsList = [];

  for (var i = 0; i < binsArray.length; i++) {
    var bin = binsArray[i];
    // 支持数组格式 [rssi, snr, noise, count] 和对象格式
    var rssi, snr, noise, count;
    if (Array.isArray(bin)) {
      rssi = bin[0];
      snr = bin[1];
      noise = bin[2];
      count = bin[3] || 0;
    } else {
      rssi = bin.rssi !== undefined ? bin.rssi : bin.r;
      snr = bin.snr !== undefined ? bin.snr : bin.s;
      noise = bin.noise_value !== undefined ? bin.noise_value : bin.n;
      count = bin.sample_count !== undefined ? bin.sample_count : (bin.c || 0);
    }

    var key = rssi + ',' + snr;
    this.bins[key] = { noise: noise, count: count };
    this.binsList.push({ rssi: rssi, snr: snr, noise: noise, count: count });
  }

  this.meta.binCount = this.binsList.length;
  this.isReady = true;
  return this;
};

/**
 * 查询给定 (RSSI, SNR) 对应的背景噪声
 * 
 * 查询策略（三级回退）:
 *   1. 精确匹配 —— 在训练过的 (RSSI, SNR) 分箱中直接命中
 *   2. KNN 最近邻插值 —— 用最近的 k=5 个分箱加权平均
 *   3. 默认经验模型 —— noise = 0.889*(RSSI-SNR) + 21.2
 * 
 * @param {number} rssi - 信号强度 (0~253)
 * @param {number} snr  - 信噪比 (0~63)
 * @returns {Object} { noiseRaw, noiseNorm, grade, gradeLabel, method, samples, p10, p90 }
 */
NoiseModel.prototype.query = function(rssi, snr) {
  rssi = parseInt(rssi, 10);
  snr = parseInt(snr, 10);

  var result = {
    noiseRaw: 0,
    noiseNorm: 0,
    grade: '--',
    gradeLabel: '未知',
    method: '',
    samples: 0,
    p10: this.p10,
    p90: this.p90
  };

  var key = rssi + ',' + snr;

  // ---- 第1级: 精确匹配 ----
  if (this.bins.hasOwnProperty(key)) {
    result.noiseRaw = this.bins[key].noise;
    result.method = 'exact';
    result.samples = this.bins[key].count;
  }
  // ---- 第2级: KNN 最近邻插值 ----
  else if (this.binsList.length > 0) {
    result.noiseRaw = this._knnQuery(rssi, snr);
    result.method = 'knn';
    // samples 近似
    result.samples = KNN_K;
  }
  // ---- 第3级: 默认经验模型 ----
  else {
    result.noiseRaw = DEFAULT_MODEL_A * (rssi - snr) + DEFAULT_MODEL_B;
    result.method = 'default';
    result.samples = 0;
  }

  // ---- 归一化到 [-90, 0] ----
  var p10 = this.p10 || 180.0;
  var p90 = this.p90 || 202.0;
  if (p90 - p10 < 0.01) {
    p90 = p10 + 1.0;
  }
  var noiseNorm = NOISE_MIN + (NOISE_MAX - NOISE_MIN) * (result.noiseRaw - p10) / (p90 - p10);
  noiseNorm = Math.max(NOISE_MIN, Math.min(NOISE_MAX, noiseNorm));
  result.noiseNorm = Math.round(noiseNorm * 10) / 10;  // 保留1位小数

  // ---- 分级 ----
  if (result.noiseNorm >= NOISE_GRADE_MEDIUM) {
    result.grade = '大';
    result.gradeLabel = '大噪声';
  } else if (result.noiseNorm >= NOISE_GRADE_SMALL) {
    result.grade = '中';
    result.gradeLabel = '中噪声';
  } else {
    result.grade = '小';
    result.gradeLabel = '小噪声';
  }

  return result;
};

/**
 * KNN 最近邻插值（内部方法）
 * 距离度量: Euclidean, 权重: 1/(dist+0.1) * sample_count
 */
NoiseModel.prototype._knnQuery = function(rssi, snr) {
  var list = this.binsList;
  var k = Math.min(KNN_K, list.length);

  // 计算所有分箱到查询点的距离
  var distances = [];
  for (var i = 0; i < list.length; i++) {
    var dr = list[i].rssi - rssi;
    var ds = list[i].snr - snr;
    distances.push({
      idx: i,
      dist: Math.sqrt(dr * dr + ds * ds),
      noise: list[i].noise,
      count: list[i].count
    });
  }

  // 按距离排序取前 k 个
  distances.sort(function(a, b) { return a.dist - b.dist; });
  var nearest = distances.slice(0, k);

  // 加权平均: 权重 = 1/(dist+0.1) * count
  var totalWeight = 0;
  var weightedSum = 0;
  for (var j = 0; j < nearest.length; j++) {
    var w = (1.0 / (nearest[j].dist + 0.1)) * Math.max(nearest[j].count, 1);
    totalWeight += w;
    weightedSum += w * nearest[j].noise;
  }

  return totalWeight > 0 ? weightedSum / totalWeight : 0;
};

/**
 * 获取模型摘要信息
 * @returns {Object} 模型元数据
 */
NoiseModel.prototype.getSummary = function() {
  return {
    version: this.meta.version,
    trainedAt: this.meta.trainedAt,
    totalFrames: this.meta.totalFrames,
    totalWindows: this.meta.totalWindows,
    totalMeters: this.meta.totalMeters,
    binCount: this.meta.binCount,
    p10: this.p10,
    p90: this.p90,
    isReady: this.isReady
  };
};

/**
 * 批量查询（用于一次性查询多对 RSSI/SNR）
 * @param {Array} pairs - [[rssi, snr], ...]
 * @returns {Array} 查询结果数组
 */
NoiseModel.prototype.batchQuery = function(pairs) {
  var results = [];
  for (var i = 0; i < pairs.length; i++) {
    results.push(this.query(pairs[i][0], pairs[i][1]));
  }
  return results;
};

// 为了兼容小程序 require/import 也暴露一个静态工厂方法
NoiseModel.load = function(jsonData) {
  var model = new NoiseModel();
  return model.load(jsonData);
};

// 统一使用 ES Module 默认导出（与项目内 common/auth-check.js 保持一致，避免混合导出导致模块加载失败）
export default NoiseModel;
