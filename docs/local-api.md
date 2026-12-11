# 蒙小智 V2 本地贯通版 · 实施约定

用户已明确本地运行，不部署云端。保持现有八区视觉及 demo 能力，新增真实本地企业工作空间。Node 24 + SQLite + 本地原件目录，监听 127.0.0.1:4180；本机单用户，不冒称多用户权限/手机远程接入已完成。

## API（全部 JSON 除文件上传/下载）

- GET `/api/bootstrap` -> `{version, csrfToken, capabilities, projects, operator}`。后续写请求带 `X-MXZ-CSRF`。浏览器同源 cookie 自动发送。
- POST `/api/projects` `{name,site,industry,city}` -> `{project}`。industry 为中文五行业之一。
- GET `/api/projects/:projectId` -> snapshot 下述形状。
- POST `/api/projects/:projectId/documents` multipart `file` + `kind`（policy/procedure/roster/training/regulatory/design/other）-> `{document, duplicate, snapshot}`。design 为安全设计专篇/建设资料。
- GET `/api/projects/:projectId/documents/:documentId` -> `{document}`（含 segments 与候选字段）。
- GET `/api/projects/:projectId/documents/:documentId/original` 下载原件。
- POST `/api/projects/:projectId/cases` `{title}` -> snapshot，新建空白规程变更工作。
- PUT `/api/projects/:projectId/cases/:caseId` `{expectedRevision, data: CaseData}` -> snapshot。更新时服务端验证引用归属并即时重新校核；冲突返回 409，不能静默覆盖。
- POST `/api/projects/:projectId/cases/:caseId/evaluate` -> snapshot。
- POST `/api/projects/:projectId/documents/:documentId/analyze` -> `{document,snapshot}`。只有配置模型后调用；未配置返回 503，不能预设假回答。
- POST `/api/projects/:projectId/documents/:documentId/reparse` -> `{document,snapshot}`。重新提取已保存原件，不新建重复原件；提取变化重新校核工作并清空旧模型候选。
- POST `/api/examples` -> `{project,snapshot}`。创建独立虚构体验企业及可查看的样本原件；不替换用户资料。
- GET `/api/library` -> 来源种子登记，含 coverage/as_of/sources。不是完整现行适用清单。
- GET `/api/projects/:projectId/export` 下载含全部原件清单、工作、评估历史的 JSON 包，不是政府报送包。
- GET `/api/system` -> 无密钥的运行/模型配置状态、支持格式、数据位置说明。
- GET `/api/projects/:projectId/facility` -> `{facility}`；POST 同路径 `/extract` 只生成未保存候选；PUT 同路径按 `expectedRevision` 保存建设登记。详细字段及校验见 `facility-api.md`。

所有错误 `{error:{code,message}}`，状态码 400/401/403/404/409/413/422/503。

## Snapshot

`{project, documents:Document[], cases:Case[], evaluations:Evaluation[], facility, summary:{documents,cases,pending,gaps,complete,archiveLinks}, capabilities}`。facility 是建设登记及关联工作派生视图，物理现场状态仍为未接入。

Project: `{id,name,site,industry,city,createdAt}`。
Document: `{id,projectId,name,kind,mime,size,sha256,status,createdAt,segments:[{locator,text}],warnings:[],candidates:{},partial?,previousVersionId?,analysis?}`。
status: processing / parsed / needs_ocr / unsupported / parse_failed。原件保存成功与解析状态分别呈现。candidates 仅候选，不自动改写已确认事实。partial=true不能作为完整台账范围证明。
Case: `{id,projectId,title,revision,createdAt,updatedAt,data:CaseData,evaluation:Evaluation|null}`。

## CaseData（新建默认未知）

```
{
 applicability:'unknown', applicabilityNote:'',
 procedureNumber:'', version:'', effectiveDate:'', inUse:null,
 procedureDocumentId:'', procedureLocator:'',
 policyDocumentId:'', policyLocator:'',
 requirementConfirmed:false, beforeUseRequired:null, assessmentRequired:null,
 rosterDocumentId:'', rosterLocator:'',
 people:[{id:'',name:''}],
 training:[{id:'',personId:'',version:'',date:'',passed:null,documentId:'',locator:''}],
 coverage:{status:'unknown',from:'',to:'',sourceDocumentIds:[],note:''},
 businessStatus:'in_progress', notes:''
}
```

people.id 是企业内部稳定编号；不能只按姓名匹配。一份培训记录可同文档多人员，但版本、时点、考核状态分别核对。
日期使用 `YYYY-MM-DD`。空字符串/未知不变成 false。有效时间以 Asia/Shanghai 当前日。
applicability 只能为 unknown/applicable/not_applicable；只有明确适用才能输出材料缺口或齐备。不适用需已确认制度依据、真实原件定位与说明。
资料覆盖完整 status=complete 只有当有来源、日期范围和说明才接受。证据 locator 必须在原件 segments 中找到，至少要求所填位置存在；用户人工核实事实，不宣称模型已判断真实性。

## Evaluation（由 evaluator 输出）

`{id?,caseId?,ruleVersion:'SOP-TRAINING-1.0',evaluatedAt,status:'pending'|'gap'|'complete'|'not_applicable',label,reason,missingPeople:[{id,name,reason}],matchedPeople:[{id,name,trainingId,late}],historicalIssues:[],findings:[{key,status,title,detail,nextAction,documentIds:[]}],archiveLinks:[{documentId,element:'4.5'|'4.9'|'4.15',reason}],counts:{people,matched,missing},scope,inputsDigest?}`。

业务状态独立；无受影响名单不能显示完整；没有已确认依据/启用/覆盖等条件时待核实。完整数据下记录缺口不证明实际未开展培训。事后补做可以更新当前齐备情况但保留历史问题。

## 前端实现边界

- 新增 `dist/assets/local-workspace.js/.css`，主代理/前端代理协商接入 index。脚本最后加载，可用 window.workspacePages 覆盖八页；原 render() 保留。
- 默认本地真实模式，无项目显示建档引导；可切换“查看演示”恢复原页面。真实模式不能夹带 128/24/80% 等演示指标。
- 各页从同一 snapshot 派生。企业页建档/资料列表/处理状态；履职页工作表单/人员培训明细；档案页20要素保持并挂实际文档；图谱页当前任务证据节点+异常清单；监管/现场标未接入但可切换演示。
- 后端身份、规则和事实持久化不能只在浏览器状态保存；CSRF、Host/Origin 校验由服务器承担。
- 法规先展示已核对来源种子与覆盖状态；本轮不假称完整法规服务、定时更新已启用。

## 责任边界

主代理：server/main.mjs、store.mjs、parsers.mjs、package.json、启动、基础数据、集成和运行验证。
架构/规则代理：server/evaluator.mjs 与 tests/evaluator.test.mjs。
前端代理：dist/assets/local-workspace.js/.css 与 index 接入。
质量/Harness 代理：修 app.js 去重与 operations.js 导出；研究 Harness 接入，必要时编写 server/harness.mjs、tests/harness.test.mjs；不读取或打印用户密钥。
