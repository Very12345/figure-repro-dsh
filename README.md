# 图证 FigureRepro — 论文图表与仿真/拟合的可追踪对照

第四期学术效率赛 · 个人科研插件 · 原提交 Attempt **141546**。附[评审正文与实测材料](评审材料.md)。

公开仓库包含可重建的工作台、插件和源数据样例。个人运行日志、原始会话与参赛归档保存在本机。可用 `npm test` 验证核心与工具，并用 `npm run build:web` 重建离线页面。

[在线工作台](https://very12345.github.io/figure-repro-dsh/web/workbench.standalone.html) · [公开复现反馈与设计依据](docs/reproduction-pain-points.md)

> 12 月 3 日北大第四期效率赛 · 个人科研插件 · `challenge-cc48cba0`
>
> 本题唯一写入目录：`figure-repro/`。不提交、不部署、不改全局 Harness 设置。

把「从论文原图读出的数字化点」和「自己的仿真 / 拟合 CSV」放到**同一段可比区间**里：
叠图、逐点残差、误差分布、最大偏差、来源哈希与解释一起留下。默认不联网、不上传、不向区间外插值。

## 30 秒上手

1. 直接双击 **`web/workbench.standalone.html`**（单文件离线版；推荐给演示）。
2. 或打开 `web/index.html`（与 `web/styles.css`、`web/app.js`、`core/engine.js` 同级，`file://` 可直接运行）。
3. 页面会自动载入**合成演示 A**：图占满主区域，顶栏出现 `R1/R2…` 差异缺口。
4. 点缺口放大并看「差异」抽屉；`M` 打开材料改单位/参数/CSV，`D` 打开数据抽屉，`A` 打开 AI 询问。

无需安装、无需本地服务器、无 API key。数据只留在当前浏览器。

## 界面与操作（figure-first）

首屏显示演示图。可从图上方直接点「放入参考数据」「放入你的结果」，也可从顶栏打开「导入数据」。先对照看图，保存或下载时再填图号。

- **图表占满主区域**：顶栏 + 状态栏之外都是图；叠图约 60% 高度，残差约 34%。指标、逐点表、记录、材料全部收进抽屉，按需呼出（`D` 数据 / `M` 材料 / `A` AI）。
- **差异缺口**：算法按 `max(RMSE×1.05, P70)` 找出差异区，在图上画成可点击的缺口带（顶栏 `R1/R2…` 与图上色带同步）；点击即放大到该 x 区间，`全图` 返回。
- **严重程度与类型（启发式粗估）**：每个缺口给出 轻微/中等/严重、模式（单点离群 / 比例·幅度相关（疑似指数型）/ 随 x 趋势 / 系统性偏移 / 插值采样差异 / 随机散布）、残差范围与相对幅度。页面明确标注这是离线启发式，不是模型结论。
- **从图找到数据**：点图可查看并定位逐点表，其中保留参考表行号。点差异区域可只查这一段。也可从「误差与导出」打开指标、逐点数据和记录。
- **准备 AI 提问**：从差异区域或「更多工具」进入。提问包包含总图、局部图、区间、单位与残差统计；纯网页可以复制提问或下载，接入模型的宿主才显示直接分析与发送入口。
  在支持宿主里设置 `window.FIGREPRO_AI_BRIDGE = async (payload) => reply` 即可真正发送：payload 含 `prompt`、`images.full`、`images.region`（PNG data URL）、`region`、`global`、`thread`。离线 `file://` 下不联网，只生成请求包。
- **字体（论文常见搭配）**：正文/UI 用 `Cambria → Times New Roman → 思源宋体/Noto Serif CJK → 微软雅黑/苹方 → 宋体`；图、表、坐标轴、批注用 `Arial → Helvetica → Microsoft YaHei`（论文插图常用无衬线，比 Times/宋体厚）。本机实测：英文/数字 = Cambria，中文 = Microsoft YaHei；SVG 文字 = Arial。正文 15px；图上轴刻度 15px、轴标题 16px；表格 18px、表头 16.5px 粗体（单位移到表格上方一行，抽屉加宽到 780px）；顶栏按钮高 36px；**批注工具 46×42px，Font Awesome Free 6.7.2 内嵌 SVG 图标**（CC BY 4.0，离线可用）；AI 操作按钮高 40px；手机底部运行/清空高 48px。见 `evidence/verify-font-smooth.log`、`evidence/verify-icons-legibility.log`。
- **平滑曲线**：仿真线改为 Fritsch–Carlson 单调三次插值（过点、不过冲、保单调），不再是折线；demo B 的 13 个仿真点渲染为 12 段三次贝塞尔，`L` 折线段为 0。见 `verify-font-smooth.log` 的 `CURVE_B`。
- **丝滑操作**：滚轮以光标为锚点缩放（带 120–210ms 缓动）、按住拖拽平移、双击缺口放大 / 双击空白复位；`全图` 一键复位。输入改动后 420ms 自动重算（顶栏「自动」可关），CSV 拖入也会自动算。
- **批注**：`B` 或顶栏「批注」打开工具条（Font Awesome 图标）：手 / 笔 / 箭 / 文 / 标 / 擦 / 清。批注按 **数据坐标** 存储，缩放和重绘后仍贴着同一个点；**图上批注文字随图宽自适应，桌面约 29px、手机 26px**（比原先大一倍）。配色可读且不遮图：文字亮橙 `#FF6B00` + 深蓝描边 `#1B2A6B`，底衬是蓝→粉（`#2E5BFF`→`#FF4FA3`）**20% 透明度**的圆角胶囊，不再是白色实心框；画笔、箭头、编号标记统一亮橙。写进记录 JSON、Markdown 和 SVG 导出。
- **查询**：`Ctrl+K` 或 `/` 打开命令面板，支持 `x=0.6` 跳到最近点、`|Δ|>0.05` 列出超差点、`R2` 跳到差异区、图号/标题/解释/批注文字全文检索；↑↓ 选择、Enter 跳转。
- **AI 弹窗占满屏幕**：总图 1800×1170、局部图 1400×900，图片占满弹窗主区；提示词、区域事实、追问线程都压缩到边缘，不再抢图面。

## 两个入口，一套核心

| 入口 | 位置 | 用途 |
| --- | --- | --- |
| 本地工作台 | `web/workbench.standalone.html`（构建产物）/ `web/index.html`（源） | 人直接操作：输入、叠图、残差、保存、导出 |
| DSH 原生插件 | `package.json` + `cordis.patch.yml` + `plugin/index.mjs` | Agent 在工作流里直接调用 `figure_repro_compare`，同时注册运行时 Skill `figure-repro` |
| 数据处理核心 | `core/engine.js` | 浏览器、Node 测试、DSH 插件共用同一套解析 / 插值 / 误差实现 |

### DSH 插件安装（官方组合包）

已在一个**隔离的 `DSH_HOME`** 中实际验证（不碰当前桌面 profile）：

```sh
# 在一个隔离的 DSH_HOME 里，profile 先来自 headless 模板
DSH_HOME=/path/to/isolated-home dsh \
  --profile figtest2 --from-default-profile headless --dump-config

# 安装本目录为组合包（package.json 声明 dsh.bundle）
DSH_HOME=/path/to/isolated-home dsh plugin --profile figtest2 add /abs/path/figure-repro

# 不启动 GUI，验证组合层
DSH_HOME=/path/to/isolated-home dsh --profile figtest2 --dump-config

# 真实加载（本机无 DEEPSEEK_API_KEY，加载后停在模型凭据步骤）
FIGURE_REPRO_DEBUG=1 DSH_HOME=/path/to/isolated-home dsh --profile figtest2 "hello"
```

实际输出（见 `evidence/dsh-load.log`）：

```text
[figure-repro] apply() ran; figure_repro_compare registered; skill figure-repro registered
dsh: MISSING_CREDENTIAL: llm-deepseek: no API key ...
```

也可不安装、用本地 overlay 试：

```sh
dsh --profile headless --patch ./plugin/cordis.local.patch.yml "…"
```

插件注册的模型工具：

- `figure_repro_compare`：读两份 CSV，按共同 x 区间对照；返回指标、最大偏差、警告，写入
  `figure-repro-out/<图号>-<时间>/` 下的 `*.json`、`*.residuals.csv`、`*.report.md`。
- 运行时 Skill `figure-repro`：告诉 Agent 何时调用、如何解释边界、禁止伪造原文值；源文件在
  `skill/figure-repro/SKILL.md`，插件加载时读取正文并注册。

**没有**把插件装进正在使用的桌面 GUI，也没有重启当前会话；当前 GUI 看不到它。这是遵守题面
“不改已安装的全局 Harness 设置 / 不接管其他对话”的结果。

## 核心口径

- **残差**：`residual = simulated − digitized`；正残差 = 仿真偏高。
- **区间**：两套数据 x 范围的交集；可选 `x_min` / `x_max` 再收窄，但只会在交集内，**绝不外推**。
- **对照栅格**：数字化点的 x；仿真值在相邻两点间线性插值（可选最近邻）。不向区间外补点。
- **重复 x**：默认报错并给行号；明确选择 `duplicate_x: "mean"` 才取 y 均值。
- **坏输入**：空文件、缺 x/y 列、NaN/inf、非数字、点太少、无重叠、非法设置都返回稳定错误码
  （`NO_OVERLAP`、`BAD_NUMBER`、`DUPLICATE_X`、`TOO_FEW_POINTS` 等），不静默丢点。
- **单位**：只作为元数据保存，不做 nm↔eV 等换算；物理可比性由研究者判断。
- **指标**：N、RMSE、MAE、最大 |Δ| 与位置、bias、残差标准差、P95 |Δ|、NRMSE（÷数字化 y 跨度）、R²；
  R² 仅描述，不作为模型正确的证据。
- **指纹**：对**消费到的 CSV 文本**做 SHA-256（UTF-8，CRLF→LF，去 BOM），使 Windows/Unix
  行尾不产生假差异；浏览器用 WebCrypto，不可用时退回 `fnv1a32` 并在记录里明确标注算法，
  绝不冒称 SHA-256。它不是原始字节哈希，不用于校验磁盘文件未被改动。

## CSV 格式

两份 CSV 声明了坐标单位时，工作台和 DSH 工具会在计算前核对 x、y 的单位。单位有冲突就列出各自的写法并暂停导出。请在源文件里统一数值和单位，例如先把透过率百分数除以 100，再改表头。历史上使用的无表头双列文件仍可读取。

两列 `x,y`，表头可选；`#` 注释、空行、逗号/分号/Tab/竖线分隔都支持；点号小数。

```csv
# 演示合成数据（非真实论文提取）
x (a.u.),y (a.u.)
0.0000,1.000
0.0500,0.998
```

表头可用 `x (nm), y (a.u.)` 自动带出单位；也可用 `xvalue` / `yvalue` 别名。额外列忽略。
不支持千分位、逗号小数、科学计数法以外的本地化数字格式。

## 两套演示与独立验算

全部样例均为脚本生成的**合成演示**（`samples/generate_demo.py`），不是任何真实论文的数字化值。
`demo-A-source-plot.svg` / `demo-B-source-plot.svg` 是带 `SYNTHETIC DEMO` 水印的合成“原图”，让记录里的源文件字段有实际对应物。

| 数据 | 共同区间 | N | RMSE | MAE | 最大 \|Δ\| | bias | P95 \|Δ\| | NRMSE | R² |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A 吸收峰 | [0, 1] | 21 | 0.015434192098 | 0.009 | 0.054 @ x=0.6 | −0.003142857143 | 0.0255 | 2.530% | 0.994695 |
| B 饱和响应 | [0, 1.2] | 31 | 0.037669873305 | 0.034993548387 | 0.054 @ x=0.36 | −0.034993548387 | 0.0529 | 3.860% | 0.980695 |

- A 的仿真 x 步长 0.02、数字化步长 0.05；x=0.60 处故意把数字化 y 写高 0.030，用来展示
  “单点误读主导最大偏差”的识别。
- B 的仿真网格（0.10）比数字化网格（0.04）粗；页面会显式警告残差含插值误差，不能全归因于物理差异。
- `samples/expected.json` 由**独立的 Python 实现**（自己的解析 + 线性插值 + 指标）算出；
  Node 核心与它逐项对齐到 1e-9（测试见下）。

## 记录与导出

当前输入、参数和批注会自动暂存。刷新或误返回后，顶部会提示草稿已找回，可以继续填写或清空重新开始。正式保存后将清除临时草稿。比较可先运行，保存或下载时再补图号。

「存进本机记录」把结果留在当前浏览器（最多 20 条）。「下载文件」会生成可发送给合作者的材料：

- **JSON**：`schema: "figure-repro/record@1"`，含图号、图题、原图来源、单位、参数、解释、
  区间、插值、逐点结果、警告、两个文件的哈希、创建时间。
- **残差 CSV**：`index,x,y_digitized,y_simulated,residual,abs_residual,interpolation,digitized_source_line`。
- **Markdown 报告**：溯源表、指标、最大偏差行、警告。
- **叠图 + 残差 SVG**：两幅图一起导出。

UI 导出的样例在 `evidence/export-samples/`。`localStorage` 记录会附带 CSV 原文（总长 < 180k 字符时），
以便回看；DSH 插件写出的 JSON 不含原文，只保留来源文件名与哈希。

## 实际做过的检查

### 1. 自动化测试（18/18 通过）

```sh
cd figure-repro
node --test tests/engine.test.js tests/plugin.test.mjs
```

- 14 个核心测试：两套数据指标对齐、插值、无重叠、重复 x、NaN 行号、点太少、窗口裁剪、
  未排序输入、CSV 导出、Markdown 报告。
- 4 个插件测试：官方 raw tool 定义、真实执行写三类 artifact + SHA-256、无重叠结构化失败、
  读文件失败不崩溃。
- 原始输出：`evidence/tests.log`。

### 2. DSH 原生加载

- 组合包安装进隔离 profile：`evidence/dsh-install.log`
- 组合层包含 `figure-repro`：`evidence/dsh-dump-config.log`
- 真实 headless 加载：`evidence/dsh-load.log`（工具 + Skill 均注册；因无 API key 停在模型步骤）

### 3. DSH 端到端（本地 mock，真实工具分派）

用 `tests/mock-provider.mjs` 起一个仅监听 `127.0.0.1` 的 Anthropic Messages mock：
第一次请求返回 `tool_use: figure_repro_compare`，工具结果返回后再给最终文本。这样不接外网、不需要真实
API key，但 DSH 的 `tool_use → 工具注册表 → plugin.execute → 写文件 → tool_result` 是真实执行的。

```sh
node tests/mock-provider.mjs .
printf '%s' 'e2e demo A' | DEEPSEEK_API_KEY=sk-mock-test DEEPSEEK_BASE_URL=http://127.0.0.1:47831 dsh --profile headless --patch ./plugin/cordis.local.patch.yml -
```

实际输出：`[figure-repro] apply() ran; ... skill figure-repro registered`，随后
`端到端验收通过：figure_repro_compare 已在真实 DSH 内执行`。工具写出
`evidence/dsh-e2e/图-2(b)-20261203-102152/` 下的 JSON / 残差 CSV / Markdown。
请求记录见 `evidence/dsh-e2e-requests.jsonl`；原始输出见 `evidence/dsh-e2e.log`。

### 4. 浏览器实操

截图在 `evidence/`，原始断言在 `evidence/ui-verification.log`。

| 轮次 | 操作 | 结果 |
| --- | --- | --- |
| 1. 新人可发现性 | 打开页面 → 自动演示 A → 清空图号 → 点运行 | 自动载入并出图；缺图号时红框 + 聚焦 + 中文状态；图表不被清空 |
| 1. 错误提示 | 换成两段不相交 CSV | `NO_OVERLAP` 中文说明 + 两边 x 范围；不静默外推 |
| 2. 手机 390×844 | 图表、缺口、抽屉、AI | 无横向溢出（`scrollWidth=390`）；叠图 386×375、残差 251；顶栏运行隐藏，底部运行条保留；抽屉与 AI 全宽 |
| 3. 第二份材料 | 演示 B | N=31、RMSE=0.03767、最大 0.054、粗网格警告；见 `demo-b.png` |
| 3. 无效输入不覆盖 | B 有效结果 → 不相交 CSV → 运行 | 仍显示 B（图 5(a)，31 行）；出现“上一份有效结果”横幅；保存/JSON 导出均 `disabled`；修复后恢复可保存 |

### 5. 视觉 / 可访问性

- 1440×900 与 390×844 的视口检查；无 console error、无水平溢出；图表 1438×509（桌面）/388×338（手机），按钮均达到可点击尺寸。
- 键盘：`Ctrl/⌘+Enter` 运行、`Ctrl/⌘+S` 保存、`Ctrl/⌘+K` 查询、`M/D/A/R` 材料/数据/AI/全图、`B` 批注、图表 `←/→/Home/End` 逐点、`?` 帮助。
- 状态区 `aria-live`、错误 `role=alert`、图表 `role=img` + 键盘逐点 + 逐点表格；`prefers-reduced-motion`。
- 低对比文字已提亮/加深；禁用主按钮有明确淡出样式。

## 本轮 figure-first 改动

1. **最大化图面**：删除 hero、说明卡、页脚长文；`body` 改为顶栏 / 图表 / 状态栏三段；叠图+残差占满视口（1440×900 下叠图 1436×525、残差 272）。指标与表格移入抽屉，默认不占图面。证据：`verify-figure-first.log` 的 `DESKTOP`。
2. **差异缺口与严重程度**：新增差异区算法、图上缺口带与顶栏缺口 tab；点击放大并打开区域抽屉；严重程度、模式、误差范围、相对幅度全部给出，并明确标注启发式粗估。证据：`REGION`、`region-drawer.png`。
3. **AI 询问包**：自动渲染总图（叠图+残差）与局部放大图为 PNG，连同提示词、区域统计与追问线程生成请求包；`FIGREPRO_AI_BRIDGE` 宿主回调可直接发送并回填回复。验证：请求包 84 KB/41 KB 图片、bridge mock 回填 `MOCK_REPLY`，见 `verify-ask-bridge.log`、`ask-ai.png`。
4. **手机**：390px 下 `scrollWidth=390`，图表 388×389，顶栏运行按钮隐藏，底部保留运行/清空；批注条和 AI 弹窗全宽。证据：`MOBILE`、`mobile.png`、`mobile-ai.png`。
5. **批注 / 查询 / 自动**：滚轮缩放、拖拽平移、双击复位均通过；画笔/文本批注写入 SVG、记录 JSON（`annotations`）与 Markdown；查询 `x=0.6` 返回 8 条候选并跳到逐点表。证据：`verify-smooth.log`、`annotations.png`、`query.png`。

## 未验证 / 边界

- **没有**在正在运行的桌面 GUI 里安装或重启；只验证了隔离 `DSH_HOME` 中的组合包安装与 headless 加载。
- **没有**调用真实 DeepSeek 供应商（本机没有有效 `DEEPSEEK_API_KEY`）；端到端用的是本地 mock，
  只验证 DSH 协议、工具分派与写盘，不评估真实模型行为。真实模型首次调用前建议先跑演示 A/B。
- **没有**使用真实论文数据；A/B 与所有截图均为合成演示，文中没有真实原文值、作者或他人试用记录。
- 单位不换算；数字化过程本身（从像素到坐标）不在本工具内，输入点的可靠性由研究者负责。
- 浏览器记录只在本机 `localStorage`，不是数据库；清站点数据会丢失，请导出 JSON。
- 图表导出为屏幕尺寸 SVG，不替代出版社要求的矢量图规范。

## 文件地图

```text
figure-repro/
├─ web/workbench.standalone.html   # 单文件离线演示（推荐双击）
├─ web/index.html                  # 源页面（file:// 可开）
├─ web/{styles.css,app.js,demo-data.js}
├─ core/engine.js                  # 唯一数据处理核心（浏览器/Node/插件共用）
├─ plugin/index.mjs                # 官方 apply 模块：tool + runtime skill
├─ cordis.patch.yml                # 组合包层
├─ plugin/cordis.local.patch.yml   # 本地 --patch overlay
├─ skill/figure-repro/SKILL.md     # Skill 正文（插件加载时读取）
├─ samples/                        # 两套演示 + 边界用例 + expected.json + 生成器
├─ tests/                          # 14 核心 + 4 插件测试
├─ tools/build-web.mjs             # 生成 demo-data.js 与 standalone
├─ evidence/                       # 截图、原始日志、导出样例
└─ package.json                    # dsh.bundle manifest（engines.dsh 0.2.2-rc.5）
```

环境：DeepSeek Harness `0.2.2-rc.5`（安装目录 `/resources/app.asar`），Node `v24.22.1`，
Python `3.13.9`，Chrome headless `158`。页面可在普通本地浏览器直接打开，无需后端。
