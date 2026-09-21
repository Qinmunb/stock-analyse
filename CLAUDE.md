# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

软件测试实验室质量体系文档管理工具集。一个独立的 Python 脚本集合，用于 Word 文档处理、文件清单比对、作业指导书生成和 OCR 识别。

## Architecture

- **无包结构**：所有 `.py` 文件位于项目根目录，每个脚本独立运行，有 `if __name__ == '__main__':` 入口
- **所有路径硬编码**为 `C:\Users\dell\Desktop\...` 下的绝对路径，不可移植
- **无测试**，无 `pytest`，无 CI/CD

## Dependencies

虚拟环境 (`.venv`) 基本为空，脚本依赖系统级安装的包：

| 包 | 用途 |
|---|------|
| `python-docx` | 读写 .docx 文件 |
| `openpyxl` | 读写 .xlsx 文件 |
| `pywin32` | 通过 Word COM 自动化处理 .doc 文件（`.doc` 必须先转 `.docx` 才能用 python-docx 操作） |
| `Pillow` | 从剪贴板读取图片 |
| `requests` | 调用豆包视觉 API |
| `lxml` | 配合 python-docx 做 XML 级别字体操作 |

部分脚本依赖 Claude Code 外部技能模块（通过 `sys.path.insert` 导入）：
- `C:\Users\dell\.claude\skills\doc-guide-generator\generate.py` — 文档生成格式工具
- `C:\Users\dell\.claude\skills\doc-batch-replacer\` — 批量替换引擎

## Key Scripts by Domain

### 文件清单比对（141 vs JUN品）
- `finalize_report.py` — **最终版**，扫描两个目录的 Word 文档页眉页脚提取 ITC 编号，与 Excel 模板比对，输出结果 Excel
- `analyze_v2.py` — 前一个版本
- `analyze_files.py` / `check_files.py` — 早期原型

### 批量文本替换
- `batch_replacer.py` — 主力批量替换工具（管道式规则：项目编号→人名→日期，共5条规则），支持备份→扫描→替换→验证四阶段，处理 .doc 和 .docx
- `replace_fmx.py` / `batch_replace_name.py` / `retry_failed.py` / `retry_remaining.py` / `final_verify.py` — 针对特定目录的人员姓名替换及验证

### 字体管理
- `font_replacer.py` — 将所有文档 ASCII/拉丁字体统一为 Times New Roman，保留中文字体
- `unify_fontsize.py` — 将文档表格字体统一为五号 (10.5pt)，仅处理模板匹配的文档

### 文档生成
- `gen_xrunner.py` — 生成《XRunner性能测试作业指导书》（文件编号 ITC-4-S-J021-A0），19张配图
- `generate_cobot_doc.py` — **最大文件 (53KB)**，生成《库博静态代码检测作业指导书》，18张配图
- `generate_cobot_validation.py` — 生成《库博静态代码分析工具验证记录》

### OCR / 视觉
- `doubao_vision.py` — 豆包视觉 API 封装（火山引擎 ARK，模型 `doubao-seed-2-0-pro-260215`）
- `clipboard_ocr.py` — 从剪贴板读取图片调用豆包 OCR

## Common Patterns

- **.doc 文件处理**：先用 `win32com` 将 .doc 转 .docx → python-docx 修改 → 转回 .doc
- **字体操作**需同时修改 XML 中 `w:ascii`/`w:hAnsi`/`w:eastAsia` 属性
- **文档生成**使用 `generate.py` 中的 `make_para()`、`add_run()`、`_set_font()` 等格式辅助函数
- **文件备份**：修改前统一创建 `_backup_` 副本，验证后清理 `_tmp_`/`_scan_` 临时文件

## API Keys

豆包 API Key 配置在 `~/.claude/settings.json` 的 `env` 中：
- `DOUBAO_API_KEY`, `DOUBAO_MODEL`, `DOUBAO_ENDPOINT`
