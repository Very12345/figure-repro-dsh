# FigureRepro — 提交说明（challenge-cc48cba0「个人科研插件」）

本文件是参赛 ZIP 内的提交说明。插件源码、Skill、离线工作台、样例与测试都在本目录。

## 1. 交付内容

| 路径 | 内容 |
| --- | --- |
| `package.json` / `cordis.patch.yml` | DSH 官方 bundle manifest 与插入层 |
| `plugin/index.mjs` | 官方 `apply(ctx)` 模块：注册 `figure_repro_compare` 工具与运行时 Skill `figure-repro` |
| `skill/figure-repro/SKILL.md` | Agent 侧工作流与禁止伪造值的约束 |
| `core/engine.js` | 浏览器 / Node / 插件共用的解析、插值与误差核心 |
| `web/workbench.standalone.html` | 单文件离线工作台（双击即用，无后端、无联网） |
| `samples/` | 合成演示与边界样例（脱敏，非真实论文数据） |
| `tests/` / `tools/` | 18 项测试与构建脚本 |
| `evidence/` | 实测日志与截图（DSH 安装/加载、端到端、UI、字体、表格、批注） |

## 2. 实测环境

- DeepSeek Harness：**0.2.2-rc.5**（本机安装目录 `.../resources/app.asar`）
- Node.js：`v24.22.1`
- 操作系统：Windows 11，Git Bash（MSYS2）
- 浏览器：Chrome headless 158（工作台为纯静态 `file://` 页面）

## 3. 复现步骤

```sh
# 1) 解压后进入目录
unzip figure-repro-challenge-cc48cba0.zip
cd figure-repro

# 2) 跑核心与插件测试（预期 18/18 通过）
node --test tests/engine.test.js tests/plugin.test.mjs

# 3) 在隔离的 DSH_HOME 中创建 profile 并安装本目录（不要动当前桌面 profile）
DSH_HOME=/path/to/isolated-home dsh \
  --profile figdemo --from-default-profile headless --dump-config
DSH_HOME=/path/to/isolated-home dsh plugin --profile figdemo add "$(pwd)"

# 4) 确认组合层里出现 figure-repro-dsh
DSH_HOME=/path/to/isolated-home dsh --profile figdemo --dump-config | grep -A2 figure-repro

# 5) 真实 headless 加载：应看到 tool 与 runtime skill 都注册
FIGURE_REPRO_DEBUG=1 DSH_HOME=/path/to/isolated-home dsh --profile figdemo "hello"
#    输出包含：apply() ran; figure_repro_compare registered; skill figure-repro registered
#    没有 API key 时会停在模型凭据步骤，这是预期的

# 6) 端到端（本地 mock，验证真实 tool_use → plugin.execute → 写盘）
node tests/mock-provider.mjs .
printf '%s' 'e2e demo A' | DEEPSEEK_API_KEY=sk-mock-test \
  DEEPSEEK_BASE_URL=http://127.0.0.1:47831 \
  dsh --profile figdemo --patch ./plugin/cordis.local.patch.yml -
#    产物写入 evidence/dsh-e2e/，日志见 evidence/dsh-e2e.log
```

工作台不需要任何命令：直接双击 `web/workbench.standalone.html`，默认载入合成演示 A；演示 B、差异缺口、批注、查询、AI 询问包都可离线使用。

## 4. 工具与 Skill

- 工具：`figure_repro_compare`
  输入两份 CSV（数字化点与仿真/拟合）、图号/单位/参数等元数据；只在共同 x 区间比较，
  线性或最近邻插值，不向区间外插值；输出 record JSON、残差 CSV、Markdown 报告与警告。
- Skill：`figure-repro`，约束 Agent 只报告真实返回值、不伪造论文数值、不把拟合优度当物理结论。

## 5. 数据与占位说明

- `samples/` 与演示 A/B 全部是脚本生成的合成数据，**不是任何真实论文数值**。
- 外层 `outputs/artifacts/` 中的“研究产物”是**用户明确授权的占位符**：它们由本插件真实执行、
  真实写盘产生，但输入是合成演示数据，不能当作真实研究结果；替换为真实脱敏数据后重新运行即可。
- 没有上传任何 CSV；工作台默认不联网，记录只保存在本机浏览器。

## 6. 已验证 / 未验证

已验证：18/18 测试；隔离 DSH_HOME 安装与 headless 加载；本地 mock 下真实
`tool_use → plugin.execute → 写盘 → tool_result`；工作台在 1440×900 与 390×844 下的截图检查。

未验证：没有在正在运行的桌面 GUI 里安装；没有调用真实 DeepSeek 供应商；没有使用真实论文数据。
