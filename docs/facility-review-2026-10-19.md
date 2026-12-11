# 企业动态区域定向复核

日期：2026-10-19。范围仅为最新完整测试和此前两项缺陷及作业证据全量保存问题的修复复核；未扩大到新的全面审查，未修改实现。

## 完整测试

本轮在 `homepage/` 实际执行 `npm test`，日志：[test-results-facility.txt](test-results-facility.txt)。结果：**155 tests，155 pass，0 fail，0 skipped，0 cancelled**。此日志已替换此前 131/151 项的结果；仅代表本次自动化测试执行，不替代桌面/手机浏览器验收。

## 原文证据失配：已修复

此前保存的摘录，在重解析后同一 locator 存在但文本变化时仍被标为 available。当前 `server/facility.mjs:14-16` 的 `savedEvidenceAvailable` 同时检查：

- 原件属于当前项目、状态可引用且该 locator 有文本；
- 保存的 sourceVersion 非空且与原件 sha256 一致；
- 保存的每个非空证据片段仍出现在当前段落。

`deriveFacility` 第 216 行把单位的 raw/excerpt/capacity 送入该检查；不匹配时保留登记并标 needs_verification。第 217 行在此前 complete 的情形降为 pending；已有 gap 或历史问题仍保留更优先的问题状态，同时证据状态不再显示可用。

本轮完整测试已实际执行同 locator 文本替换、原件 hash 变化、三类已存片段逐一失配的新增用例。对应日志测试名为 `same locator with changed text or a changed original hash cannot keep construction evidence verified` 与 `each saved evidence fragment is rechecked even when the original locator and hash remain present`。

## 保存后的旧刷新覆盖：已修复

当前 `dist/assets/facility-screen.js:87-93` 只请求一次项目 snapshot，并从同一响应读取 facility；成功与错误分支都检查 dead/busy 和同步 epoch。第 177 行在保存开始时递增 syncEpoch，第 179 行用保存响应更新状态与 fingerprint。

除阅读实现外，本轮从实际 JS 源码在内存 VM 中临时暴露 FacilityPage，未改写产品文件；对真实 refresh/save 方法注入可控延迟请求，执行以下定向交错：

| 操作 | 实际结果 |
| --- | --- |
| GET 旧 revision1 在途 → PUT 返回 revision2 → 旧 GET 成功返回 | facility 与 snapshot 保持 revision2；只有保存触发一次 render |
| GET 在途 → PUT 返回 revision2 → 旧 GET 失败返回 | revision2 保持；旧错误不写 syncError，不覆盖连接文案 |
| 当前 snapshot 与已有 fingerprint 相同 → refresh 返回 | 不调用 render；仅更新同步时间和连接状态 |

两种交错都只观察到单个项目 GET 和一个 PUT，未再请求独立 facility GET。以上验证针对 JavaScript 的状态应用和错误处理路径，不冒充真实浏览器网络延迟测试或焦点/布局验收。

## 全量保存不隐式重核作业证据：已修复

`server/facility.mjs:59-67` 当前以服务端已有作业为依据比较 sourceDocumentId/sourceLocator。同一引用且本条未明确 evidenceReviewed 时，保留服务端已有 sourceVersion/sourceExcerpt；因此修改另一条作业不会自动消除旧记录的证据失配提示。旧 locator 消失时同引用也可保留快照，但仍验证原件属于当前项目。新增/变更引用或明确重新核对时，必须提供当前原件中的真实有效位置。输出 clean 对象不持久化 evidenceReviewed。

本轮全量测试中四项新增回归均实际通过：修改另一条记录不刷新旧证据；旧定位失效仍可保留但明确复核必须选择真实位置；明确逐条核对才刷新证据且不保存命令标记；修改引用仍校验新位置和项目归属。

前端 `facility-screen.js:166/172` 在证据 needs_verification 的编辑窗口显示明确复核勾选，保存当前编辑记录时以 FormData 是否勾选传 evidenceReviewed；其余未编辑记录维持已有字段。此段为代码核对；该勾选的实际浏览器操作结果由主开发者另行验收，不在这里冒称已手工点击通过。

## 证据快照

以下为本轮检查时文件哈希；后续修改后应重新验证对应结论。

| 文件 | SHA-256 |
| --- | --- |
| `server/facility.mjs` | `52634feb740cf392efc8fd797f3c63ea9abc03f87bd07531badfb66d47d9bc8e` |
| `dist/assets/facility-screen.js` | `eea4ae722dcdd265fd9d65423496f909f51c01f41c29ee24cd58d7d5f353a3db` |
| `tests/facility.test.mjs` | `67f51404f41fde893efa21a7b4894d430cb180c33ad8a89d647fd8fe3e966da2` |
| `docs/test-results-facility.txt` | `d68c24316c707e6743f8236cfdcac9d854c5f5af507cd2a2a992a12ec0bd6ad2` |
| `tests/facility-operations.test.mjs` | `6b6f75968fa2de3af64b4115da974beb1c392fedc898c5d4a51dbb8221dbea8e` |
