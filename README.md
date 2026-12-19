<!-- @updated 2026-12-19 -->
# 文枢 WenShu

**跨软件 AI 实时流式 Diff 改稿悬浮窗 + 全格式创作文档工作台**（Windows 桌面端）。

无需离开你习惯的编辑器——在 **Word、WPS、Obsidian、Typora、记事本** 等任意 Windows 软件中划选文字，即可呼出悬浮窗实时查看**逐字红绿 Diff**、多轮追改并一键无损替回原文档；配合工作台的**长文记忆预读、全书设定库、安全镜像编辑、论文 GB/T 7714 格式核查、40+ 文档格式解析与沙盒插件系统**，覆盖小说、学术论文、剧本口播、商业报告与专栏文章的完整创作流程。

---

## 核心功能

### 1. 跨软件 AI 实时内联改稿与光标创作
- **不换编辑器，随选随改**：支持全局快捷键唤起（默认 `Alt + Q`，可自定义）或「授权写作软件自动贴边 + 实时划词同步」，在原编辑器中选中文本即自动抓入，免去反复切窗与复制粘贴。
- **逐字流式红绿 Diff 与多轮追改**：流式实时呈现增删对比，支持「Diff 对比 / 纯净新版」一键切换；对结果不满意可基于当前新版连续多轮追改，满意后一键写回原文档并支持一键撤回。
- **光标处直接创作**：未选中文字时直接输入要求，AI 结合上下文在光标位置直接生成新段落并插入文档。
- **双层安全写回与剪贴板保护**：
  - 对 Markdown / 纯文本 / Obsidian / 镜像文档支持精确原文匹配定位、编码保护、冲突检测与原子直写；
  - 对 Word / 富文本等客户端采用选区防丢失校验粘贴，自动跳过 Windows 剪贴板历史（不污染 `Win + V`），并完整保护剪贴板中原有的图片或富文本内容。

### 2. 长文记忆预读与全局设定库（改稿不吃书、不跑偏）
- **一键「通读全文并缓存」**：AI 先完整阅读当前章节/文档与关联设定库，生成结构化的《全文理解档案》（涵盖文风指纹、人物口吻、关键数据口径、结构脉络与硬性禁忌），后续局部改稿自动挂载记忆与会话缓存，大幅提升上下文一致性并节省重复输入成本。
- **设定库压缩与项目管理**：支持将多份长设定文档流式压缩为高密度核心设定；按项目独立组织文档目录、设定目录、专属系统提示词（支持 AI 辅助生成项目提示词）与版本修改历史。

### 3. 六大垂直创作模式与学术论文核查
- **📖 小说创作**：贴合既有文风指纹与人设口吻，严守禁用标点/设定红线，内置精简去水、增强画面感、理顺动作因果、拉高张力等预设。
- **🎓 学术论文**：内置降重改写、去 AIGC 表达、学术规范润色预设；自带本地 **论文格式核查与一键自动修复**，覆盖 **GB/T 7713.1 摘要/关键词结构检查、GB/T 7714 参考文献编号与文献类型标识核对、AIGC 高频套话、口语化表达与隐藏零宽字符检测**，修复结果自动写入安全镜像供对比确认。
- **🎬 剧本与口播**：面向影视/短剧/短视频口播，强化开场 3 秒钩子、上嘴顺畅度、动作画面感与时长控制。
- **📊 报告与方案**：严禁篡改原始数字、日期与指标口径，支持结论前置（金字塔结构）、数据化精炼与高密度摘要。
- **📝 文章与专栏** & **📦 自定义模式**：自由创建与保存自定义快捷预设模板。

### 4. 全格式文档中枢与安全镜像沙盒（Safe Mirror）
- **40+ 创作与办公格式本地解析**：内置纯本地解析器，无需依赖外部 Office 插件即可读取 Markdown、TXT、Word（`.docx`/`.doc`/`.rtf`/`.odt`/`.wps`）、PDF、EPUB、Excel/CSV（`.xlsx`/`.xls`/`.ods`/`.csv`）、PPT（`.pptx`/`.ppt`）、剧本（`.fountain`/`.fdx`）、字幕（`.srt`/`.vtt`/`.ass`）、思维导图与大纲（`.opml`/`.xmind`/`.tex`/`.org`）等格式，并支持本地直接新建 `.docx` Word 文档。
- **安全镜像编辑**：为任意原稿创建隔离镜像副本，AI 批量润色、论文格式自动修复或插件净化均在镜像中完成；审阅全文红绿 Diff 确认无误后再提交写回原文件，随时可无损放弃。
- **AI 全文审校、跨项目搜索与历史回滚**：支持对整篇文档发起流式 AI 深度审校（按高/中/低严重度列出定位摘录与修改建议）、跨文档全文关键词检索以及任意修改记录的一键回滚。

### 5. 沙盒插件系统与 AI 生成插件
- **开箱内置实用插件**：内置「网文标点与破折号净化器（自动跳过 Frontmatter、代码块与 HTML）」「高频词与重复度分析」「双语润色套件」。
- **安全扩展与 AI 写插件**：插件运行于隔离的 `vm` 沙盒中，可实现文档批处理净化、自动审校、向悬浮窗注入快捷指令或挂载提示词钩子；在工作台直接用自然语言描述需求即可让 AI 自动生成并加载新插件。

### 6. 开放的多 AI 引擎架构与本地安全底座
- **标准 OpenAI 协议 API**：自由接入 OpenAI、DeepSeek、Qwen、Ollama 本地模型及任意兼容接口，内置连接测试与本地代理自动探测。
- **本地 CLI Agent 集成**：原生支持 Antigravity CLI (`agy`)、Claude Code CLI、OpenAI Codex CLI 等本地智能体，支持复用本地登录态与多轮会话缓存。
- **离线演示引擎（Mock）**：无需 API Key，安装后即可立刻体验完整划词、流式 Diff、镜像与审校流程。
- **本地 HTTP / SSE 引擎底座**：运行于 `http://127.0.0.1:18923`，默认强制本地 `Host` / `Origin` 白名单与随机 `X-Wenshu-Token` 鉴权，方便第三方前端或 Obsidian 插件安全扩展。

### 7. 多主题工作台与双悬浮窗皮肤（经典面板 ↔ 可选萌宠皮肤）
- **6 套浅/深色主题**：提供浅色、羊皮纸、海洋蓝、午夜、森林、琥珀 6 套精致配色，工作台与悬浮窗实时同步切换。
- **双悬浮窗皮肤无重启切换**：
  - **经典贴边悬浮窗（默认）**：紧凑高效的矩形侧边改稿面板，收起后化为文档右侧迷你耳标；
  - **桌宠漫画思考气泡皮肤（可选）**：与经典悬浮窗共享相同的唤起/收起/隐藏生命周期（平时不常驻占屏），呼出时在桌宠头顶弹出两阶段极简漫画思考气泡（输入态 ↔ 输出态），支持 8 向拖拽缩放、动作状态联动，内置 4 位开源 AI 形象并支持导入自定义 `PNG / GIF / WebP / APNG / SVG / 透明 WebM` 或角色文件夹。

---

## 快速安装（Windows 用户推荐）

1. 前往本仓库右侧 [**Releases**](../../releases) 下载最新的 Windows 安装包（`WenShu-Setup-x.x.x-win-x64.exe`）。
2. 双击安装（**无需提前安装 Node.js**），启动后程序自动拉起本地引擎底座并常驻系统托盘。
3. 在「工作台 → 设置」中配置你的 AI API Key 或本地 CLI 引擎（也可先使用「离线演示引擎」零成本体验全部流程），按需选择悬浮窗唤起方式与皮肤样式。

> 用户配置与本地数据统一保存在 `%APPDATA%\WenShu\`，升级或重装安装包不会覆盖你的配置与项目数据。

---

## 源码开发与本地构建

前置环境：Node.js 20+（Windows 10/11）。

```powershell
git clone https://github.com/w3220832944-byte/WenShu.git
cd WenShu
npm install
npm --prefix packages/overlay install

# 运行自动化测试（12 项核心回归与安全测试）
npm test

# 开发模式启动桌面端
npm run dev

# 打包 Windows NSIS 安装包（输出至 dist/）
npm run dist
```

---

## 本地引擎接口概览（Bridge API）

| 接口 | 说明 |
| --- | --- |
| `GET /api/health` | 引擎底座健康状态与各 AI Provider 就绪探测 |
| `GET / PUT /api/config` | 读取 / 更新配置（含引擎、代理、主题、唤起方式与悬浮窗皮肤） |
| `POST /api/edit/stream` | SSE 流式改稿 / 光标处创作（推送 `meta` / `status` / `delta` 含 `diff` / `done`） |
| `POST /api/context/warmup` | SSE 流式通读全文与设定库并生成记忆缓存 |
| `POST /api/context/audit` | SSE 流式全文深度审校 |
| `POST /api/paper/format-check` & `format-fix` | 学术论文 GB/T 7713.1 / GB/T 7714 格式检查与安全镜像修复 |
| `POST /api/mirrors/open` / `diff` / `commit` | 安全镜像沙盒创建、全文对比与确认提交 |
| `GET / POST /api/plugins/*` | 沙盒插件管理、运行与 AI 生成插件 |

---

## 开源桌宠致谢 · 欢迎去 GitHub 给原作者点亮 Star

可选桌宠皮肤中内置的 4 位 AI 拟人角色立绘与性格台词源自开源社区创作者的优秀作品。为方便开箱即用我们提前内置了素材，欢迎喜欢这些桌宠的朋友顺手前往原仓库点亮一颗 **Star** 支持原作者创作：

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
