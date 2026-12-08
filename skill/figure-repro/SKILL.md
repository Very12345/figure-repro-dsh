---
name: figure-repro
description: "对照论文图表的数字化点与自己的仿真/拟合 CSV，按共同 x 区间计算残差、误差分布与最大偏差，并留下图号、单位、来源哈希、插值与解释的可追踪记录。Trigger on: '对照这张图', '复现图 3', 'digitized points vs simulation', 'compare my fit to the paper curve', 'figure residual check', '图表误差对照'."
---

# 图证 / FigureRepro

把一个**可核对的图表对照**做成可回看的记录，而不是把两组数贴进同一张表。

## 何时使用

用户已经（或准备）从论文/报告图中读出数字化点，并且有自己的仿真、拟合或实验 CSV，想知道：

- 两条曲线在共同 x 区间内差多少；
- 误差是系统性的还是个别点造成的；
- 最大偏差出现在哪里；
- 这个结论能否追溯到图号、源文件、单位、参数与当时的解释。

## 工作流

1. **确认材料**：图题、原图来源（文件名/页码/DOI）、x/y 单位、实验或仿真参数。网页版的「导入数据」允许先跑对照，保存或下载时要求图号。会直接写产物的 DSH 工具应先确认图号或用户约定的记录编号。
2. **准备两份 CSV**：两列 `x,y`；表头可选；`#` 注释可用；点号小数。数字化点与仿真数据各一份。
3. **调用工具** `figure_repro_compare`（本插件注册）：
   - `digitized_path`、`simulated_path` 必填；
   - 建议同时给 `figure_no`、`source_file`、`unit_x`、`unit_y`、`parameters`、`interpretation`；
   - 默认 `interpolation: "linear"`、`duplicate_x: "error"`；
   - 默认输出到 `figure-repro-out/`，也可给 `out_dir`。
4. **只报告工具返回的值**：RMSE、MAE、最大 |Δ|、bias、NRMSE、R² 等；不要手工改数或把演示数据说成论文原值。
5. **解释边界**：残差 = 仿真 − 数字化；只在两套数据 x 范围的交集中比较，**不向区间外插值**。单位不会自动换算，物理可比性由研究者判断。
6. **保留产物**：JSON 记录、逐点残差 CSV、Markdown 报告。把 `artifacts.record` 的路径写进回答或实验记录。

## 输入与失败

- 无重叠：工具返回 `NO_OVERLAP`，并给出两边 x 范围；不要用外推“补”一条曲线。
- 重复 x：默认报错；只有在明确接受取均值时才设 `duplicate_x: "mean"`。
- 非数字/NaN/inf：报行号，不静默丢弃。
- 少于 3 个可比点：报 `TOO_FEW_POINTS`。
- 单位不同（如 nm vs eV）：工具不会换算；先统一单位，或在解释中明确不可比。

## 输出约定

- 残差表：`index,x,y_digitized,y_simulated,residual,abs_residual,interpolation,digitized_source_line`
- 记录：`schema: "figure-repro/record@1"`，含图号、源文件、单位、参数、解释、区间、插值、逐点结果、两个文件的 SHA-256。
- 演示：如果数据是合成的，必须设置 `demo: true`，并在回答里显式标注，不得写成真实论文提取值。

## 禁止

- 不虚构论文原文值、作者、试用者或科研收益。
- 不把“拟合更好”直接写成“物理结论已证实”。
- 不在没有记录的情况下只报一个 RMSE 数字。
