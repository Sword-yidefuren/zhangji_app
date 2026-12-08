# 掌机·国网 独立 App

从「抄表器调试宝」小程序里抽出来的九个功能，做成独立安装的 App。
**本仓库只管 App，不碰小程序。**

## 技术栈

- uni-app（Vue3）+ HBuilderX 5.26
- 目标平台：Android 优先；鸿蒙 NEXT 待验证后接入
- 协议：BLE 自定义帧（55/AA，CS = sum & 0xFF ^ 0xFF），645 / 698 / 376.2

## 目录

```
pages/handheld/   九个功能页（与小程序共用同一份代码）
common/           协议层与工具（与小程序共用同一份代码）
api/              蓝牙引擎、数据处理（与小程序共用同一份代码）
components/       nav-back + ble-* 组件（与小程序共用）
noise_common/     噪声模型（与小程序共用）
uni_modules/      仅 uni-icons
App.vue main.js pages.json manifest.json    ← App 专属，不同步
common/app-mixin.js                          ← App 专属：只做引擎分流，不做鉴权
```

## 与小程序仓库的关系

代码是「一份源 + 一层薄补丁」：

- 小程序仓库 `电表小程序2.0` 是大部分共享代码的来源，独立 App 的蓝牙兼容修复只在本仓库维护。
- `api/bluetooth-manager.js`、`pages/handheld/meter-reading.vue`、`components/ble-connect-panel.vue`、`components/ble-drawer.vue` 在 App 端有独立改动；`common/app-645-bundle.js` 与 `common/app-mixin.js` 是 App 专属文件。
- `tools/sync-shared.ps1` 会跳过上述有独立改动的同名文件；要吸收小程序端对它们的改动，须手工对比合并，避免抹掉 BLE 分包节流和 645/FF 回包处理。
- 同步命令：

```powershell
.\tools\sync-shared.ps1 -Source "C:\Users\Sword\Desktop\电表小程序2.0"
```

同步前后都先看 `git status --short`，同步后用 `git diff` 检查改动再提交。跳过的 App 专属文件不会自动获得小程序的后续修改。

> 为什么不用 subtree/submodule：大部分功能仍按文件同步；蓝牙引擎、抄表页和连接组件含 App 专属修复，需要手工维护差异。

## 构建

1. HBuilderX 打开本目录
2. manifest.json → 基础配置 → 重新获取 appid（当前为空，必须换成本账号下的 appid，否则云打包会被拒）
3. 运行 → 运行到手机或模拟器 → Android
4. 发版：发行 → 原生 App 云打包

## 已知待办

- [ ] 鸿蒙 NEXT：先做 30 分钟 BLE 冒烟，通过后再接
- [ ] 三处微信专有 API（见 docs/P0 说明）
- [ ] pages.json 之外遗留的 monitor / clamp-monitor / net-manage 未注册，按需接入