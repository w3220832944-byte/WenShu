<!-- @updated 2026-12-19 -->
# 文枢 WenShu

跨软件的 **AI 实时流式改稿悬浮窗 + 全格式创作文档工作台 + 萌宠漫画思考气泡皮肤**（Windows 桌面端）。

在 Word、WPS、Obsidian、记事本、Typora 等任意编辑器中划选文字，即可呼出悬浮窗实时查看红绿逐字 Diff、多轮追改并一键无损替回原文档；支持**经典贴边悬浮窗**与**萌宠头顶漫画思考气泡皮肤**随时无重启切换。

---

## 核心特性

### 1. 跨软件实时内联改稿与创作
- **红绿流式 Diff**：实时逐字对比改动，支持「Diff / 纯净新版」切换、多轮追改、一键替回原文档及撤回。
- **光标处直接创作**：未选中文字时直接输入要求，在光标处生成新段落并写回。
- **两种唤起模式**：支持全局快捷键（默认 `Alt + Q`）或授权写作软件自动贴边 + 实时划词同步。
- **安全写入保护**：Obsidian / Markdown / 纯文本直写支持冲突检测与原子撤回；Word 等富文本编辑器支持选区校验粘贴与 Windows 剪贴板历史隔离。

### 2. 双悬浮窗皮肤：经典面板 ↔ 萌宠漫画思考气泡
- **经典贴边悬浮窗**：原版紧凑侧边面板，收起为文档右侧耳标，专注高效。
- **桌宠漫画思考气泡皮肤**：遵循与经典悬浮窗完全一致的呼出/收起/隐藏生命周期（平时不常驻占屏）：
  - 气泡从桌宠**头顶**弹出，3 颗由小到大的漫画思考圆圈直指桌宠头顶，思考/改稿时圆圈依次脉动并自动切换「倾听 / 思考 / 忙碌改稿 / 开心 / 得意 / 摸头」动作。
  - **两阶段极简气泡**：输入态仅保留原文、快捷预设与指令输入框；输出态仅保留红绿 Diff 与操作按钮；引擎、模型、记忆设置收纳于右上角 `⚙` 抽屉。
  - **8 向自由拖拽缩放**：气泡四边与四角（及右下角 `◢`）可自由调节尺寸并自动持久化。
  - **内置 4 位开源 AI 萌宠 + 自定义导入**：内置 DeepSeek 蓝鲸女仆、Gemini 星辰紫猫、Claude 橙花书娘、GPT 御姐白龙；支持在工作台上传单张/多状态 `PNG / GIF / WebP / APNG / SVG / 透明 WebM`，或一键导入整个角色文件夹（原生兼容 CrossPet / dsh-pet 角色包）。

### 3. 全格式文档中枢、长文记忆与安全镜像
- **多模式创作工作台**：覆盖小说、论文、剧本口播、报告方案、专栏文章等模式，内置 6 套浅/深色主题（浅色、羊皮纸、海洋蓝、午夜、森林、琥珀）。
- **AI 记忆预读与缓存**：一键通读全文与设定库并缓存上下文摘要，改稿时自动挂载前后文与设定禁忌。
- **安全镜像编辑**：对 Word/PDF/复杂文档开启沙盒镜像，确认 Diff 后再提交回原文件，防止误改。
- **论文格式核查与插件系统**：支持 GB/T 7714 参考文献与 AIGC 常见格式检查，内置标点净化、词频分析等沙盒插件并支持 AI 生成自定义插件。

### 4. 多 AI 引擎接入
- **OpenAI / DeepSeek / Qwen / Ollama 兼容 API**
- **Antigravity CLI (`agy`)**、**Claude Code CLI**、**OpenAI Codex CLI** 等本地 CLI Agent
- **离线演示引擎 (Mock)**：无需配置密钥即可立刻体验完整改稿与桌宠互动流程

---

## 快速安装（Windows 用户推荐）

1. 前往本仓库右侧 [**Releases**](../../releases) 下载最新的 Windows 安装包（`WenShu-Setup-x.x.x-win-x64.exe`）。
2. 双击安装（无需提前安装 Node.js），启动后程序自动拉起本地引擎底座并常驻系统托盘。
3. 打开「工作台 → 设置」：
   - 配置你的 AI API Key 或本地 CLI 引擎（或先使用内置离线演示引擎体验）；
   - 在「悬浮窗皮肤样式」中自由切换「经典贴边悬浮窗」或「桌宠漫画思考气泡皮肤」。

> 用户配置与本地数据统一保存在 `%APPDATA%\WenShu\`，升级或重装安装包不会覆盖你的配置与项目数据。

---

## 源码开发与本地构建

前置环境：Node.js 20+（Windows 10/11）。

```powershell
git clone https://github.com/w3220832944-byte/WenShu.git
cd WenShu
npm install
npm --prefix packages/overlay install

# 运行自动化测试
npm test

# 开发模式启动桌面端
npm run dev

# 打包 Windows NSIS 安装包（输出至 dist/）
npm run dist
```

---

## 开源桌宠致谢 · 欢迎去 GitHub 给原作者点亮 Star

文枢内置的 4 位 AI 桌宠立绘与性格台词源于开源社区创作者的优秀作品。为方便开箱即用我们提前内置了素材，但希望每位喜欢这些角色的朋友都能顺手前往原仓库点亮一颗 **Star** 支持原作者创作：

| 项目 | 关系说明 | 协议 | 点亮 Star |
| --- | --- | --- | --- |
| [**lokicorvus/crosspet**](https://github.com/lokicorvus/crosspet) | **内置 4 位桌宠立绘与台词直接来源**（DeepSeek 蓝鲸女仆、Gemini 星辰紫猫、Claude 橙花书娘、GPT 御姐白龙）。鸣谢原型「溟月」**上善无形**、B站 **ZipZipPipe** 及社区画师。 | CC BY-NC-SA 4.0（立绘） / MIT（代码） | [⭐ 去 GitHub 点亮 Star](https://github.com/lokicorvus/crosspet) |
| [**PC2005-cloud/dsh-pet**](https://github.com/PC2005-cloud/dsh-pet) | DeepSeek 蓝鲸女仆透明 WebM 动画开源桌宠（文枢自定义文件夹导入原生兼容其动画包） | MIT | [⭐ 去 GitHub 点亮 Star](https://github.com/PC2005-cloud/dsh-pet) |
| [**AwesomeHou/openpet-ai-girls**](https://github.com/AwesomeHou/openpet-ai-girls) | CrossPet 角色设定致谢的 AI 拟人桌宠开源参考项目 | Open Source | [⭐ 去 GitHub 点亮 Star](https://github.com/AwesomeHou/openpet-ai-girls) |
| [**lshhhhhhh/ai-school-op**](https://github.com/lshhhhhhh/ai-school-op) | CrossPet 角色设定致谢的 AI 拟人二创参考仓库 | Open Source | [⭐ 去 GitHub 点亮 Star](https://github.com/lshhhhhhh/ai-school-op) |

> 完整角色素材署名与许可条款请见 [assets/pets/LICENSE.md](assets/pets/LICENSE.md)。软件本身为非官方开源工具，与各 AI 厂商无隶属关系。

---

## 开源协议

- 本项目源代码采用 **[MIT License](LICENSE)** 开源。
- `assets/pets/` 目录下的内置角色立绘与设定沿用原仓库 **[CC BY-NC-SA 4.0](assets/pets/LICENSE.md)** 协议（署名、非商业性使用、相同方式共享）。
