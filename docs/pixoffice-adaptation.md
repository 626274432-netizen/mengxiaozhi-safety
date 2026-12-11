# PixOffice 工业企业示意沙盘适配记录

核对日期：2026-10-19。官方仓库：[workbzw/pixoffice](https://github.com/workbzw/pixoffice)。固定源码 commit：`1f9baee961d33ecb7bcd50dc98182fa72f128254`。源码、文档哈希及实际移植范围见 [pixoffice-source-manifest.json](pixoffice-source-manifest.json)。

## 本轮实际采用

采用一个与渲染、业务、图片无关的路径辅助模块，工业厂房、道路和设备由蒙小智自行绘制。最终页面不包含巡查小人或随机移动人员；人数来自承包商及作业票登记。**没有引入整个 PixOffice 应用、React、PixiJS、办公室人物图片、原有服务端或实时定位模块。**

| 本地文件 | 用途 | 上游或本地变化 |
| --- | --- | --- |
| [ui/vendor/pixoffice/orthogonalPath.ts](../ui/vendor/pixoffice/orthogonalPath.ts) | 横竖路线候选、压缩、距离及简化 | 来自固定 commit 的 `packages/runtime/src/orthogonalPath.ts`；保留六个函数原实现，仅加来源/版权头并替换 type-only Point 引用 |
| [point.ts](../ui/vendor/pixoffice/point.ts) | `{x:number,y:number}` 类型 | 本地结构类型，无运行代码，避免带入上游 model/protocol |
| [LICENSE](../ui/vendor/pixoffice/LICENSE) | MIT 许可全文 | 原文，Copyright (c) 2026 teejoo |
| [UPSTREAM.json](../ui/vendor/pixoffice/UPSTREAM.json) | 可追溯清单 | commit、源路径、原始/本地 SHA-256、修改范围和导出列表 |

该模块只有 TypeScript 的类型引用，编译后没有运行依赖。它不是上游 package.json 的公开 subpath：本次是明确注明来源的**内部源码移植**，不能写成安装或完整集成了 `@pixoffice/runtime`。本地生产入口和 Canvas 交互由主开发者另外装配。

## 六个实际可调用函数

| 函数 | 参数和返回 | 边界 |
| --- | --- | --- |
| `pathDistance(points)` | `Point[] → number` | 相邻点曼哈顿距离之和；没有米、秒或测量精度含义 |
| `axisAligned(a,b)` | 两点 → boolean | 判断同一水平或竖直方向 |
| `compactPath(points)` | `Point[] → Point[]` | 去掉重复点和同向中间点，保留掉头；输出坐标为新对象 |
| `comparePaths(a,b)` | 两条路线 → number | 先按曼哈顿长度、再按点数比较，可传给 sort |
| `elbowPaths(from,to,clear)` | 两点及可通行线段回调 → `Point[][]` | 仅生成并过滤直线/两条 L 形候选；两条均不通时返回空，不是任意障碍的完整寻路 |
| `shortenPath(points,clear)` | 已有路线及线段回调 → `Point[]` | 简化已有四方向路线，不自行建立网格，也不承担 A* 搜索 |

页面已通过 `ui/facility-vendor.mjs` 和 `scripts/build-facility.mjs` 构建本地资源。当前实际用途为：选中装置时，用正交虚线表达同一承包商在其他装置的登记作业关联。该线不是行走路线、安全通道或实际距离。

以下保留上游路径能力的调用说明（不代表页面启用了巡查动画）：

```ts
import * as FacilityPath from './vendor/pixoffice/orthogonalPath.ts';

// 宿主先限定有限、整数、地图范围内的坐标。
// segmentClear 必须检查整个水平/竖直线段，而不是只检查端点。
const candidates = FacilityPath.elbowPaths(startCell, targetCell, segmentClear)
  .sort(FacilityPath.comparePaths);
const route = candidates[0] ?? [];
if (route.length === 0) {
  showRouteUnavailable();
} else {
  playIllustrativePatrol(FacilityPath.compactPath(route));
}
```

如果工业场景只需沿预设安全走道展示巡查流程，可以输入人工设置的路线节点；如果两条 L 形候选不可走，须显示无法生成路线或采用已知合法的预设路线，不能画一条穿越建筑的连线并称“避障成功”。输入坐标、点数和地图范围应由宿主限制；本模块不提供输入 Schema 或业务安全边界。

本轮独立合成验证使用实际本地化模块，通过 esbuild 在内存中移除类型后执行：[验证脚本](pixoffice-path-verification.mjs)、[执行记录](pixoffice-path-verification.txt)。**6/6 通过，0 失败、0 跳过**，覆盖单条候选被障碍排除、所有 L 形候选被阻塞、压缩保留反向路径、绕墙简化、输入坐标不被修改、空输入和导出边界。它只证明这些路径函数用例，不是厂区 Canvas、实时数据链路或浏览器动画的验收。

## 已核对但未引入的上游运行时

上游目前是仓库 workspace 包，统一 `0.1.0`；官方文档说明尚未发布 npm。正式使用完整包需要先构建/打包受控源码，不应直接假设公共 npm 上的同名包就是本仓库产物。[官方架构](https://github.com/workbzw/pixoffice/blob/1f9baee961d33ecb7bcd50dc98182fa72f128254/docs/architecture/README.md)

`@pixoffice/runtime` 根入口真实导出：`SceneRuntime`、`createSceneRuntime`、`scenePackManifestSchema`、`GridNavigation`、`PluginHost`、`scenePrimitives`，以及相关类型。包真实运行依赖为 `@pixoffice/protocol@0.1.0`、`pathfinding^0.4.18`、`zod^4.6.5`；protocol 另依赖 `zod^4.6.5`。它不依赖 React、Pixi 或办公室美术。完整 runtime 仍包含协议校验、活动、地图编辑等较多能力，本轮没有引入。[入口源码](https://github.com/workbzw/pixoffice/blob/1f9baee961d33ecb7bcd50dc98182fa72f128254/packages/runtime/src/index.ts)、[包声明](https://github.com/workbzw/pixoffice/blob/1f9baee961d33ecb7bcd50dc98182fa72f128254/packages/runtime/package.json)

| 可复用能力 | 精确源路径 / 公开入口 | API 与依赖判断 |
| --- | --- | --- |
| 四向网格 A* | `packages/runtime/src/navigation.ts`；`@pixoffice/runtime/navigation` | `new GridNavigation({template(id)})`；`anchor/walkable/segmentClear/path/validate`。依赖 pathfinding、SceneFault、orthogonalPath、walkableArea、furnitureGrid，不能仅孤立复制 navigation.ts |
| 活动状态和调度 | `SceneRuntime.ts`；`@pixoffice/runtime/SceneRuntime` | 构造参数必须包含 `world/plugins/createNavigation`；可选 `now/persistence/runtimeId/supportsPose`。`submit/tick/subscribe/readWorld/readActors/snapshot/getRecord/dispose` 均实际存在 |
| 场景工厂 | `createSceneRuntime.ts`；`@pixoffice/runtime/createSceneRuntime` | `createSceneRuntime(pack, options)`；pack 具有 `manifest/plugins/createWorld`，默认注入 GridNavigation，可独立于绘图使用 |
| 基础行为 | `builtin/primitives.ts`；`@pixoffice/runtime/builtin/primitives` | `scenePrimitives` 提供 `scene.move` 与 `scene.say`；前者占人物 body 通道，后者占 speech 通道。移动目的地是对象 ID + anchor，不能直接用设备 GPS 参数冒充 |
| 格子移动 | `cellMovement.ts`；`@pixoffice/runtime/cellMovement` | `CELL_STEP_MS=480`、`occupiedCells/cellAvailable/advanceCell`；依赖 model、furnitureGrid、protocol。每次邻格移动，动画同时预约起点/终点，不是现实防碰撞安全系统 |
| 资源占用 | `resources.ts`，未公开为 package subpath | `ResourceManager.define/validate/available/acquire/release/snapshot`；依赖 SceneFault/type Claim。用于动画资源互斥，不能作为作业票或设备安全联锁 |
| 插件注册 | `plugins.ts`；`@pixoffice/runtime/plugins` | `PluginHost` 校验模板/依赖/重复能力；插件是受信代码，不能接受上传文件注入任意可执行插件 |

未来若确实需要完整场景活动调度，可参考这个调用形状（**本轮未安装/执行完整 runtime**）：

```ts
import { createSceneRuntime, scenePrimitives } from '@pixoffice/runtime';

// industrialPack 由宿主提供：manifest、plugins、createWorld。
// plugins 必须包括 scenePrimitives 和工业对象的模板；World 采用整数格。
const runtime = createSceneRuntime(industrialPack);
const unsubscribe = runtime.subscribe(() => render(runtime.readActors()));
const commandId = crypto.randomUUID();
const accepted = runtime.submit({
  protocolVersion: '2.0', sceneId: runtime.sceneId, commandId,
  type: 'activity.start', capability: 'scene.move',
  participants: [{ entityId: 'illustrative-patrol', role: 'actor' }],
  params: { targetId: 'inspection-point-a', anchor: 'approach' }
});
// 宿主只启用一个推进时钟，在帧循环中调用 runtime.tick(dtMs)。
// accepted 是命令状态，不是现实巡检完成；查看 getRecord(commandId) 得到动画结果。
// 退出时停止宿主帧循环，再执行：
unsubscribe();
runtime.dispose();
```

最小世界的准确结构可看 [example/isolated-scene/src/world.ts](https://github.com/workbzw/pixoffice/blob/1f9baee961d33ecb7bcd50dc98182fa72f128254/example/isolated-scene/src/world.ts)。渲染器只读 `readActors()`，使用 `actor.step.from/to/elapsedMs/durationMs` 插值即可自行画圆点、人员符号或自有角色；不需要下载原人物图片。该例子的 `assembly.ts` 仍用 Pixi/FrameAdapter 和 walker 美术，不能把整个例子误称为无图片依赖。

## 企业动态区域的数据边界

最终企业区域只呈现已登记建设内容与承包商/作业票信息；不插入独立虚构场景。每项值保留来源类型、原件位置与更新时间：

- **档案/业务记录**：企业资料、风险清单、培训、设备台账、作业登记等，从本系统 snapshot 读取。可以在厂区区域卡片显示“待核实”“台账已登记”“记录更新于…”，但不能据文件解析生成“设备正在运行”“此人现在位于罐区”等实时事实。
- **手工登记**：以登记人和登记时间为依据，显示“人工登记”；不要等同于传感器实时采样。
- **真实接口**：只有实际取得人员定位、作业系统或监测设备数据后，才显示具体来源、采集时间、更新时间及过期/离线状态。文档、文件接收接口和动画推送协议都不是 IoT 数据源。
- **人员归属**：固定在作业所登记的建设单元上显示人数标签。单条作业显示人数，跨票汇总为未去重的登记作业人次；无随机人员、移动轨迹或动画完成记录。

上游也明确区分业务快照和浏览器人物位置：快照负责成员、任务与指标，浏览器运行时管理路径和动画；缺失系统指标应显示未提供。业务数据版本按 `seq` 单调应用，重复旧事件不能反复播放成新的现场活动。[上游快照约定](https://github.com/workbzw/pixoffice/blob/1f9baee961d33ecb7bcd50dc98182fa72f128254/integration/docs/dashboard-integration.md)

本轮未接入 PixOffice Fastify/SSE 服务。其原服务主要做最新快照的内存缓存和转发，重启会丢失缓存；业务持久化和权限属于外部系统。`202 cached` 只表示缓存，不代表页面已应用；浏览器 SSE 默认不内置用户登录或租户隔离。这些能力不能包装成蒙小智已经完成实时监管接入。[HTTP 协议](https://github.com/workbzw/pixoffice/blob/1f9baee961d33ecb7bcd50dc98182fa72f128254/integration/docs/office-integration.md)、[消息通道边界](https://github.com/workbzw/pixoffice/blob/1f9baee961d33ecb7bcd50dc98182fa72f128254/integration/docs/message-relay.md)

## 许可与交付

代码许可为 MIT，版权为 `2026 teejoo`；全文另存 [pixoffice-LICENSE.txt](pixoffice-LICENSE.txt)。上游 README 明确要求图片素材授权另行确认，`licenses/README.md` 明确软件第三方声明不证明美术权利。本次没有复用 `art/`、`assets/office/`、人物图集或办公室背景；保留了 [上游许可说明原文](pixoffice-upstream-license-notes.txt)。

已打包 `window.MXZFacilityPath`，PixOffice MIT 许可随 `dist/assets/vendor/PIXOFFICE-LICENSE.txt` 分发，构建首部注明来源和本地 type-only 适配。若未来增加 pathfinding/heap/Zod/Pixi 等依赖，要重新审计实际 bundle 及其许可证；不能把本轮“0 运行依赖”的结论沿用到完整 SDK。未来换入自有/购买的图片，也应独立保存它们的来源与授权记录。
