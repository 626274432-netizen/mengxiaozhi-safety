# DOCX 本机流式提取

DOCX 的提取由 `server/docx-text.py` 使用 Python 3 标准库完成，需要 `python3` 在服务进程 PATH 中可用。本机已验证 `/usr/bin/python3`（3.9.6）。不安装额外 Python 包，不联网，不上传原件到模型或第三方服务。

此前使用 Mammoth 将正文 XML 转为完整对象树；大型、格式节点密集的设计专篇会在 Node worker 的 384 MB 堆限制内耗尽内存。现方案从 ZIP 内分块读取 `word/document.xml`，用 XML 事件逐段、逐行提取，不构造完整 DOM、不解压到磁盘，也不需要扩大服务进程内存上限。

## 接口与定位

原有 `parseDocument(file,name)` 返回结构保持不变：`status/segments/warnings/candidates/partial`。`candidates.docx` 仅新增本机解析统计，无数据库迁移，现有 document JSON、snapshot、export 原样保留。

- 正文定位 `段落N`。N 是正文 XML 中段落的顺序编号，空段、表格内段落也参与编号；显示结果可能跳号。
- 表格定位 `表格N·行M`。N 为正文中表格出现顺序，M 为表内行号。单元格以 ` | ` 分隔，空单元格保留，多段落单元格内部保留换行。嵌套表格有独立编号。
- 可用文本框文字按其 XML 段落提取，布局与阅读顺序仍需核对原件。自动编号、合并单元格、公式/图片和样式不重建为 Word 版面。
- `w:t` 显示文字、制表符及换行被保留；域指令和修订删除文字不作为当前要求。含修订时给出核对提示。
- 表格定位与旧 Mammoth 的按段落拆分方式不同。重新解析后，已有引用必须按新原文位置核对，不自动把旧表格段落号映射到新行号。

`candidates.docx` 包括 `parser/xmlBytes/bodyParagraphs/tables/tableRows/drawings/textboxes/extractedSegments/textTruncated`。其中表格/段落计数属于 XML 结构统计，图形数量不等于实际图片数量，也不表明已识别图内内容。

## 明确的覆盖范围

DOCX 专用上限为 60 万 UTF-16 字符、12000 条结果、单段或单行 10 万字符。超过后保留有界前缀，明确 `partial=true` 并给出上限警告。UTF-16 字符数与 JavaScript 字符串限制一致，截断不会切坏 Unicode 辅助字符。其他文件格式原有 18 万字符/6000 片段限制保持不变。

以下情况即使正文提取成功，也设置 `partial=true`：

- 含图片、图形或嵌入对象，图内文字没有进行 OCR。
- 含页眉、页脚、脚注、尾注或批注附属 XML 部件；本轮只处理正文及表格，附属内容未被算作已读。
- 达到正文、片段或单段上限。

因此 `parsed` 只代表有可追溯文本，不代表整份资料完整、全部事实已确认，或 DeepSeek 已分析全书。`textTruncated=false` 只表示正文文本未触发提取限额，不能覆盖图片和附属部件的缺口。

## 处理边界

原件最大 15 MB，DOCX 正文 XML 最大 64 MB、ZIP 最多 5000 个条目、XML 嵌套最多 256 层。只读目标 ZIP 部件，不执行宏、域指令或外部关系。拒绝 DTD、实体声明、重复正文部件、损坏/加密或超限输入。Python 子进程有 35 秒墙钟超时与可用平台的资源限制，仍处在原有独立 Node worker 之外；失败保留原件。

## 验证

回归覆盖中文表格行及空列、多段单元格、嵌套表、文本框、分散文字样式、严格命名空间、修订/域指令、大于 10 MB 的样式密集 XML、64 MB Node 堆下完成提取、所有截断边界、非法 XML/DTD、膨胀 ZIP、缺失 Python 运行环境，以及提取统计和表格定位经 SQLite 重启与导出保留。

真实设计专篇仅在本机独立进程中只读验证；诊断日志保留在工作区的 `tmp/design-run-20261020/parser-diagnostic`，不进入网页资源。运行实例是否重新解析由主流程操作，不由测试自动修改。
