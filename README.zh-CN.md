# Roam Power Cipher Blocks 加密块

**有些块不该人人都能看。用口令锁上：你照常阅读，协作者、Roam AI 和搜索只看到密文。AES-256，全程在你的浏览器里完成。**

![Roam Power Cipher Blocks](https://raw.githubusercontent.com/dragonforce2010/roam-power-cipher-blocks/main/docs/media/market.gif)

- 🔐 **只锁一个块，不锁整个图谱。** 其他内容照样能搜。
- 👀 **解锁后就是普通笔记。** 引用和侧栏里也一样。
- ⏱️ **走开也放心。** 闲置后自动上锁。

▶ **[在 YouTube 看演示](https://youtu.be/GZc7smSSXdU)** · [50 秒看完 10 个 Roam Power 插件](https://youtu.be/i9vgICCSAX0)

[English](https://github.com/dragonforce2010/roam-power-cipher-blocks/blob/main/README.md)

## 细节

- **按块加密，而不是整个 graph。** 健康记录、薪资数字、客户细节保持私密，graph 其余部分照样可搜索、可被 AI 使用。
- **真正的密码学。** AES-256-GCM，每个 graph 一把随机的 256 位密钥，每块随机 IV，可检测篡改。密钥本身用你的口令锁住（PBKDF2-SHA256，60 万次迭代）。
- **重装也不怕。** 用口令锁住的密钥同时保存在扩展设置和 graph 的“Cipher Blocks Key”页面里。即使设置被清空，凭口令仍能打开加密块。
- **安全更换口令。** 只重新锁住密钥，写入一个块；加密块不会改写，中途中断也不会出现一半新一半旧。
- **解锁后像普通笔记一样阅读。** 明文原地显示——主窗口、侧栏、((引用))、嵌入——空闲后自动上锁。
- **坦诚说明边界。** 会提醒你：给已有块加密时 Roam 的块历史可能仍保留旧内容，并提供“新建加密块”让秘密从不以明文存储。

## 安装

1. 在 Roam 左侧栏打开 **Roam Depot**。
2. 搜索 **Roam Power Cipher Blocks**，点击 **Install**。
3. 设置位于 **Settings → Roam Power Cipher Blocks**。

## 使用

1. 运行 **Cipher Blocks: New encrypted block**（或右键圆点 → **Encrypt block**）。首次使用时设置口令（至少 8 个字符）。
2. 解锁状态下，加密块带紫色左边线显示明文；悬停出现 **编辑** 与 **上锁**。
3. 点击顶栏的锁可立即上锁，页面上的明文会全部移除；打开中的编辑器会保留草稿，解锁后继续。

![Roam Power Cipher Blocks](https://raw.githubusercontent.com/dragonforce2010/roam-power-cipher-blocks/main/docs/media/hero.png)

## 命令

- Cipher Blocks: New encrypted block
- Encrypt focused block / … and children
- Decrypt focused block permanently
- Unlock / Lock now / Change passphrase
- Block menu: Encrypt / Edit / Decrypt; multi-select: Encrypt selected

## 设置

- 空闲 N 分钟自动上锁（默认 10）
- 标签页隐藏时上锁
- 口令提示语（明文保存——不要写口令本身）
- 加密已有内容的块时不再提示
- 更换口令
- 界面语言

## 隐私与数据

加密在浏览器中用 WebCrypto 完成，不联网。不受保护的：页面标题、块的存在/结构/长度、附件，以及加密前就存在的明文（块历史、导出、搜索索引）。

## 已知限制

- 忘记口令就无法找回内容。
- 请保留“Cipher Blocks Key”页面。如果它被删除，扩展设置也被清空，加密块就打不开了。
- 更换口令不会更换密钥本身。知道旧口令、又有旧密钥副本（来自块历史或导出）的人仍能打开加密块。
- 加密文本中的链接和 #标签 不再产生引用。

## 质量

使用 Roam 自带的 React 与 Blueprint（不打包 UI 框架），提供 English 与简体中文界面，适配明暗主题。禁用后它添加的一切都会被移除。经过单元测试与真实 Roam graph 中的端到端测试。

## 许可

MIT © 2026 Michael Zhang (dragonforce2010)
