# 企业动态沙盘：本地建设登记接口

本功能从安全设计专篇或环境影响评价资料登记企业建设单元，并把承包商、作业票放在同一条作业记录中，按实际登记时间和人数汇总所在单元的作业情况。另行展示所关联工作的材料核对状态。没有现场实时接口，不推算重大危险源、风险等级、GPS人员位置或实际厂区平面坐标。

## 端点

- `GET /api/projects/:projectId/facility` → `{facility}`。需要现有本机会话，返回当前登记及由真实工作评价计算的视图。
- `POST /api/projects/:projectId/facility/extract`，请求 `{documentId,expectedRevision}` → `{candidates,sourceDocumentId,sourceVersion,baseRevision,alreadyRegisteredIds,warnings,notice,method}`。需要 CSRF。只从当前项目已解析原件做保守名称匹配，不写入登记。初始 revision 为 0。版本陈旧返回 409。
- `PUT /api/projects/:projectId/facility`，请求 `{expectedRevision,sourceDocumentId,units,operations?}` → `{facility,snapshot}`。需要 CSRF。整体保存，事务中核对版本，成功 revision 加 1；并发冲突返回 409，保留已有数据。`operations` 缺省时保留现有作业，显式 `[]` 清空；提供时全量校验替换。
- 现有项目 snapshot 和 JSON export 新增 `facility`；其他统计、工作与评价语义不变。
- 上传 `kind` 包括 `design`（安全设计专篇/建设资料）、`environment`（环境影响评价/环评）、`permit`（作业票/承包商记录）。已有其他类别的真实原件也可以作为明确选定的建设来源，不必重复上传。

## 保存数据与派生数据

```js
{
  projectId, revision: 0, sourceDocumentId: '', sourceVersion: '',
  units: [], operations: [], updatedAt: null,
  layoutMode: 'schematic', physicalState: 'not_connected',
  notice, activity,
  derived: {
    unitCount, confirmedUnits, candidateUnits, linkedCases,
    gapUnits, pendingUnits, historicalUnits,
    updatedAt, physicalState: 'not_connected'
  }
}
```

`sourceVersion` 是主原件 SHA256；不是模型猜出的设计版本。登记 `updatedAt` 为真实保存时间，`derived.updatedAt` 是登记时间及关联工作评价时间中的最近值，不使用随机或模拟现场更新时间。

建设单元：

```js
{
  id, name,
  kind: '生产' | '储存' | '公辅' | '环保' | '办公' | '其他',
  capacity: '', raw: '',
  x, y, // 0–100 示意坐标；提取时自动排布，缺省保存时自动补齐
  documentId, locator, excerpt,
  confirmed: false,
  caseIds: [], notes: '', sourceVersion,
  activity,
  derived: {
    status: 'candidate' | 'gap' | 'historical' | 'pending' | 'complete' | 'not_applicable' | 'unlinked',
    label, caseIds, caseCount,
    gapCases, pendingCases, completeCases, historicalCases, notApplicableCases,
    evidenceStatus: 'available' | 'needs_verification',
    lastEvaluatedAt, physicalState: 'not_connected', note
  }
}
```

`derived` 只读，服务端不接受客户端覆盖。当前材料齐备可以同时保留历史问题。没有关联工作时为 `unlinked`，不显示安全正常；未确认候选为 `candidate`。工作状态不会被宣称为设备实际运行状态或事故风险等级。

## 承包商与作业票登记

每项写入字段（`id` 由客户端生成稳定值，后续修改保留）：

```js
{
  id, unitId, workName,
  contractor: '',       // 空值表示本企业，不另建承包商人数记录
  permitNo: '',         // 可暂缺；显示“作业票待补”，不推断违规
  permitType: '',
  peopleCount: 1,       // 整数 1–999；登记人数，不是实际定位人数
  startAt, endAt,       // 带时区 ISO 时间；服务端统一存为 UTC ISO
  status: 'planned' | 'active' | 'finished' | 'cancelled',
  sourceDocumentId: '', sourceLocator: '', // 手动登记允许同时留空
  notes: '',
  evidenceReviewed: false // 可选、单次命令；仅用户明确重新核对本条原件时传 true
}
```

服务端补充 `sourceVersion`（原件 SHA256）、`sourceExcerpt`（保存时所选段落前 2000 字）、`recordedAt` 与 `updatedAt`，忽略客户端自报这些字段。新增记录时间由服务端生成；同一 ID 修改保留首次登记时间，字段未变化时不修改该条更新时间。

已有作业的 `sourceDocumentId/sourceLocator` 未变化时，默认保留服务端原有证据版本及摘录；全量保存其他作业不会自动刷新旧条目的证据、消除其待核实提示。即使旧定位重新解析后消失，只要原件仍属于本项目，也允许保留旧条目并保存其他作业。新记录、引用变化，或该条显式 `evidenceReviewed:true` 时，才校验当前已解析的真实段落并更新证据快照。此标记必须为布尔值且不持久化，前端应在本条重新核对完成后勾选，不应批量自动置 true。

返回每项只读字段：

```js
derived: {
  status: 'active' | 'scheduled' | 'needs_verification' | 'finished' | 'cancelled',
  label, isCurrent, recordedWorkPeople,
  permitStatus: 'registered' | 'pending',
  evidenceStatus: 'available' | 'needs_verification' | 'manual',
  timeStatus: 'within_window' | 'future' | 'expired' | 'unknown',
  note
}
```

- 只有登记 `status=active` 且 `startAt <= 当前时间 < endAt`，才计入 `isCurrent` 与当前登记作业人次。到结束时间仍登记 active 时为 `needs_verification`、人数计 0；未到开始时间却登记 active 同样提示核对。计划、结束、取消均不计当前人数，不自动推断实际开工或收工。
- 带原件时，原件必须本项目已解析，定位精确命中有内容段落；无原件可手动登记，证据状态为 `manual`。重新提取后原文内容或 hash 失配为 `needs_verification`，保留登记。原件待核实不删除手工登记的人次，前端必须同时显示证据状态。
- 同一非空票号在重叠业务时段不能出现两条未取消记录，即使分属两个单元或承包商也拒绝保存，避免承包商表与票证表重复累计。票号比较做全半角、大小写、空白归一化。相邻不重叠时段允许同票号；已取消记录不参与冲突。空票号可多条登记并提示待补。
- `unitId` 必须是本次保存的本项目单元。删单元时必须一并迁移/移除其作业，不能留下失去位置的记录。每项目最多 500 条；记录 ID 唯一。
- 时间必须明确时区且结束晚于开始。原生 `datetime-local` 表单提交前应转换为 `Date(...).toISOString()`；不能把未带时区的字符串交给后端猜测。

`facility.activity` 与每个 `unit.activity` 结构相同：

```js
{
  operationCount, activeOperations, recordedWorkPeople,
  contractorOperations, ownOperations,
  permitPendingOperations, needsVerificationOperations,
  plannedOperations, finishedOperations, cancelledOperations,
  updatedAt, note
}
```

`recordedWorkPeople` 是**当前有效 active 作业按作业累计的“登记作业人次”**；同人跨票未去重。`activeOperations` 同样只算当前有效窗口。其余分类数量基于全部已登记记录：承包商/本企业按 contractor 是否为空分组，计划/结束/取消按登记状态分组；待补票排除取消记录；待核对包含时间状态待核对或原件证据待核实的记录。`updatedAt` 是这些作业最近保存时间，不是人员实时上报时间。读取时重新按当前时间派生数量，不改变 revision、保存时间或评价历史；前端轮询可见时间边界变化。

作业 `activity` 与原有工作评价 `derived` 相互独立。登记作业人数、缺票提示不能生成法规违规结论，也不能把某单元判为现场安全。

## 核验与限制

- 最多 100 个单元；每个单元 ID 唯一。`name` 不超过 120 字，`notes/capacity/raw/excerpt` 不超过 2000 字。
- 主原件、各单元原件必须属于当前项目且已解析。`locator` 必须精确命中有内容的 segment。
- `capacity/raw/excerpt` 非空时必须是对应 segment 原文中的字面片段；人工解释写入 notes。容量仅保留原文，禁止把 `2×5000m³` 算为当前实际库存或重大危险源等级。
- 同一段落同时提到多个单元时，不自动把其中一个容量分配给所有单元；保留 raw，capacity 可以为空。
- `caseIds` 必须是当前项目已有工作。未知、外项目引用或伪造定位返回 422。
- 原件只有部分文本时仍可提取有出处的候选，明确警告未覆盖全部建设内容。
- 提取只发现明确建设语境或列表里的部分常见名称。无候选不证明没有建设单元；可以人工登记并选择真实原文位置。
- 重复名称在本次候选中合并并提示复核。已登记相同原件/名称或相同 ID 的单元不再次返回为新候选，登记内容不被提取覆盖。
- 提取候选均 `confirmed:false`；前端需让用户勾选、核实并决定是否保存，不能在用户未核实的情况下自动变成已确认单元。
- 原件重新提取后若旧定位不可用、已保存 `raw/excerpt/capacity` 不再出现在同段落，或原件 SHA256 与保存 `sourceVersion` 不一致，派生视图提示 `evidenceStatus:needs_verification`；不删除既有登记或声称已核实当前资料。

数据库以新增 `facilities` 表保存，不重置现有项目、原件、工作或评价。测试只使用临时目录；没有自动重启或改写既有运行实例。
