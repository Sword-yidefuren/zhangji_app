<template>
  <view class="ble-settings-host">
    <view class="modal-mask" v-if="showSettings" @click="showSettings = false">
      <view class="modal-box" @click.stop>
        <view class="modal-title">设置</view>
        <view class="setting-item"><text>TF卡存储</text><switch :checked="tfCardEnabled" @change="onTfCardToggle" /></view>
        <view class="setting-item"><text>TF卡存储业务报文</text><switch :checked="tfCardBusinessEnabled" @change="onTfCardBusinessToggle" /></view>
        <view class="setting-item"><text>侦听节点</text><switch :checked="listenNodeEnabled" @change="onListenNodeToggle" /></view>
        <view class="setting-cmds">
          <button class="setting-cmd" @click="onCmdTap({key:'bluetoothRename',needInput:true,inputFields:['name']})">蓝牙重命名 (0xFB)</button>
          <button class="setting-cmd" @click="onCmdTap({key:'readClock'})">时钟读取 (0x0A)</button>
          <button class="setting-cmd" @click="onCmdTap({key:'setClock',customHandler:true})">时钟设置 (0x0B)</button>
          <button class="setting-cmd" @click="onCmdTap({key:'setTfCardSuccessRate',needInput:true,inputFields:['enabled']})">TF卡成功率上报 (0x58)</button>
        </view>
        <button class="modal-close" @click="showSettings = false">关闭</button>
      </view>
    </view>
  </view>
</template>

<script>
import { resolveBluetoothManager, buildFrame, bytesToHexStr, asciiToBytes } from '@/common/bluetooth-context.js';

export default {
  name: 'BleSettings',
  props: {
    isConnected: { type: Boolean, default: false },
  },
  data() {
    return {
      showSettings: false,
      tfCardEnabled: false,
      tfCardBusinessEnabled: false,
      listenNodeEnabled: false,
    };
  },
  methods: {
    // 由父页面在白色卡片齿轮处调用：检查连接后弹出设置框
    openSettings() {
      if (!this.isConnected) {
        uni.showToast({ title: '请先连接设备', icon: 'none' });
        return;
      }
      this.showSettings = true;
    },
    async _sendCmd(bytes) {
      const bm = resolveBluetoothManager();
      if (!bm || !bm.getConnectionStatus().isConnected) return;
      const did = bm.getConnectionStatus().connectedDevice;
      if (!did) return;
      try { await bm.sendCommandToDevice(did, bytesToHexStr(bytes)); } catch (e) { console.error(e); }
    },
    onTfCardToggle(e) { this.tfCardEnabled = e.detail.value; this._sendCmd(buildFrame(0x28, [this.tfCardEnabled ? 0x01 : 0x00])); },
    onTfCardBusinessToggle(e) { this.tfCardBusinessEnabled = e.detail.value; this._sendCmd(buildFrame(0x59, [this.tfCardBusinessEnabled ? 0x01 : 0x00])); },
    onListenNodeToggle(e) { this.listenNodeEnabled = e.detail.value; this._sendCmd(buildFrame(0x29, this.listenNodeEnabled ? [0, 0, 0, 0, 0, 0] : [0x00])); },
    onCmdTap(item) {
      if (item.needInput) { this.promptForParams(item); return; }
      if (item.customHandler) { this.handleSetClock(); return; }
      this.sendCmdByKey(item.key, {});
    },
    promptForParams(item) {
      uni.showModal({
        title: '输入参数', editable: true, placeholderText: item.inputFields.join(','),
        success: (res) => { if (res.confirm) this.sendCmdByKey(item.key, { [item.inputFields[0]]: res.content }); }
      });
    },
    handleSetClock() {
      const now = new Date();
      const bcd = n => { const s = n.toString().padStart(2, '0'); return parseInt(s.substr(0, 1), 16) * 16 + parseInt(s.substr(1, 1), 16); };
      const y = now.getFullYear() % 100;
      this._sendCmd(buildFrame(0x0B, [bcd(y), bcd((now.getMonth() + 1)), bcd(now.getDate()), bcd(now.getHours()), bcd(now.getMinutes()), bcd(now.getSeconds())]));
    },
    sendCmdByKey(key, params) {
      let frame = null;
      if (key === 'bluetoothRename') {
        const name = (params.name || '').trim();
        if (!name) { uni.showToast({ title: '名称不能为空', icon: 'none' }); return; }
        if (name.length > 15) { uni.showToast({ title: '名称最长15个字符', icon: 'none' }); return; }
        const bytes = asciiToBytes(name);
        if (!bytes) { uni.showToast({ title: '名称仅支持字母/数字/符号', icon: 'none' }); return; }
        frame = buildFrame(0xFB, bytes);
      } else if (key === 'readClock') {
        frame = buildFrame(0x0A, [0x00]);
      } else if (key === 'setTfCardSuccessRate') {
        frame = buildFrame(0x58, [params.enabled === '1' ? 0x01 : 0x00]);
      }
      if (frame) this._sendCmd(frame);
    },
    // 由父页面通过 $refs 调用：解析 0xFB 重命名返回结果（data 为帧数据区字节数组，data[0]=状态）
    handleRenameResult(data) {
      if (!data || data.length === 0) return;
      const st = data[0];
      const msgMap = { 0x01: '蓝牙重命名成功', 0x02: '名称一致，无需修改', 0xFC: '蓝牙模块未开启', 0xFB: '保存失败', 0xFD: '名称不合法', 0xFE: '指令格式错误' };
      uni.showToast({ title: msgMap[st] || ('重命名返回 0x' + st.toString(16).toUpperCase()), icon: (st === 0x01 || st === 0x02) ? 'success' : 'none' });
    },
  },
};
</script>

<style scoped>
.ble-settings-host { position: absolute; left: 0; top: 0; width: 0; height: 0; overflow: hidden; }
.modal-mask { position: fixed; top: 0; left: 0; right: 0; bottom: 0; background: rgba(0,0,0,.5); display: flex; align-items: center; justify-content: center; z-index: 200; }
.modal-box { background: #fff; border-radius: 24rpx; width: 600rpx; max-height: 80vh; padding: 30rpx; overflow: hidden; }
.modal-title { font-size: 30rpx; font-weight: 600; margin-bottom: 20rpx; }
.modal-close { margin-top: 20rpx; background: #95a5a6; color: #fff; border-radius: 16rpx; border: none; }
.modal-close::after { border: none; }
.setting-item { display: flex; justify-content: space-between; align-items: center; padding: 16rpx 0; font-size: 28rpx; }
.setting-cmds { margin-top: 20rpx; }
.setting-cmd { background: #f0f0f0; margin-bottom: 12rpx; font-size: 26rpx; border-radius: 12rpx; border: none; }
.setting-cmd::after { border: none; }
</style>
