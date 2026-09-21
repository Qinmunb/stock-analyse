---
version: alpha
name: Pre-market Operations Desk
description: A light, evidence-first A-share pre-market decision workspace.
colors:
  paper: "#F1F3F5"
  surface: "#FFFFFF"
  surfaceMuted: "#E6EAEE"
  ink: "#17202A"
  inkSoft: "#52606D"
  line: "#D5DCE3"
  graphite: "#202A33"
  amber: "#B26800"
  up: "#087F5B"
  down: "#C92A2A"
  blue: "#2563A9"
typography:
  body:
    fontFamily: "Segoe UI, Microsoft YaHei, system-ui, sans-serif"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1.5
  heading:
    fontFamily: "Segoe UI, Microsoft YaHei, system-ui, sans-serif"
    fontSize: 18px
    fontWeight: 700
    lineHeight: 1.25
  data:
    fontFamily: "Cascadia Mono, Consolas, monospace"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 1.4
rounded:
  sm: 4px
  md: 6px
spacing:
  sm: 8px
  md: 18px
  lg: 36px
components:
  primary-action:
    backgroundColor: "{colors.amber}"
    textColor: "#FFFFFF"
    rounded: "{rounded.sm}"
    padding: 9px 13px
  evidence-panel:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    padding: 20px 22px
  ai-decision-panel:
    backgroundColor: "{colors.graphite}"
    textColor: "#F7F9FA"
    rounded: "{rounded.sm}"
    padding: 20px 22px
---

## Overview

盘前作战台是一种 evidence-first 的 Operate 界面：它把盘前工作拆成市场状态、AI 归纳、风险确认和原始证据四步。视觉上的秩序来自数据状态和阅读顺序，不来自装饰性卡片或渐变。

## Colors

冷白工作区承载新闻和行情；深石墨只承载 AI 决策摘要，使它成为首屏的判断锚点。琥珀表示待确认或进行中，绿色和红色只表示涨跌与明确状态，蓝色表示来源、链接和当前选择。

## Typography

全局使用系统无衬线字体，确保中文阅读和产品操作稳定。等宽字体只用于时间、数量、价格和接口状态等真实测量数据，不作为装饰性技术风格。

## Layout

桌面端为左侧窄导航、顶部工作栏、主内容与右侧状态栏；主内容以 1.7:0.8 的工作区比例组织。移动端折叠为单列，AI 判断先于证据，行情表允许横向滚动而不挤压数字。

## Components

AI 判断面板展示情绪、理由和热点；风险确认面板强调主动核对；数据源面板展示每个源的条数与可用性；证据新闻使用双列密度和按来源切换；选股页采用自然语言输入、AI 拆解和数据表验证三段式流程。

## Do's and Don'ts

- Do 让判断和来源时间在首屏可见。
- Do 在 AI 失败时保留原始新闻和明确恢复动作。
- Do 使用图标库图标和键盘焦点态。
- Don't 恢复玻璃态、霓虹、渐变或同尺寸卡片墙。
- Don't 把 AI 情绪写成确定性投资建议。
- Don't 使用颜色作为唯一的涨跌或风险信息。
