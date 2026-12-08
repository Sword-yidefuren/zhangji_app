// 独立 App 的 0x52/FF 组合回包：同一数据域可能连续携带多帧 DL/T645。
// 按 645 自身的长度、结束符和校验和拆帧，避免把组合回包误交给 698 解析器。
export function extract645Frames(bytes) {
  const data = Array.from(bytes || []);
  const frames = [];
  for (let i = 0; i + 12 <= data.length;) {
    if (data[i] !== 0x68 || data[i + 7] !== 0x68) { i++; continue; }
    const length = 12 + data[i + 9];
    if (i + length > data.length) break; // 未收到完整的 645 帧
    const frame = data.slice(i, i + length);
    const sum = frame.slice(0, -2).reduce((n, b) => (n + b) & 0xFF, 0);
    if (frame[length - 1] !== 0x16 || sum !== frame[length - 2]) { i++; continue; }
    frames.push(frame);
    i += length;
  }
  return frames;
}
