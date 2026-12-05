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

- 共享目录（common / api / pages/handheld / components / static / noise_common / uni_modules）
  的**唯一真源是小程序仓库** `电表小程序2.0`。
- 本仓库只维护 4 个 App 专属文件（App.vue / main.js / pages.json / manifest.json）
  和 1 个 App 专属混入（common/app-mixin.js，替代 auth-check 的鉴权）。
- 同步命令：

```powershell
.\tools\sync-shared.ps1 -Source "C:\Users\Sword\Desktop\电表小程序2.0"
```

同步后先 `git diff` 看差异，确认只动了共享代码再提交。

> 为什么不用 subtree/submodule：共享目录在 App 侧只需要改一行 import，
> 其余完全一致；用拷贝 + 脚本打补丁更直观，也避免新手碰 subtree 的坑。

## 构建

1. HBuilderX 打开本目录
2. manifest.json → 基础配置 → 重新获取 appid（当前为空，必须换成本账号下的 appid，否则云打包会被拒）
3. 运行 → 运行到手机或模拟器 → Android
4. 发版：发行 → 原生 App 云打包

## 已知待办

- [ ] 鸿蒙 NEXT：先做 30 分钟 BLE 冒烟，通过后再接
- [ ] 三处微信专有 API（见 docs/P0 说明）
- [ ] pages.json 之外遗留的 monitor / clamp-monitor / net-manage 未注册，按需接入