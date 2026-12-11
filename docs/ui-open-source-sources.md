# 本地图谱与界面开源来源、许可和验收准备

核对日期：2026-10-19。范围是本次本地界面改造与 3D/2D 合规图谱；不代表整个应用的全部第三方依赖清单。运行依赖的安装和构建由主开发者完成，本文记录独立来源核对与验收准备。下方逐项区分已执行、部分通过和待执行；自动化测试通过不能替代未做的浏览器交互或压力验证。

## 实际复用和设计参考

| 项目 | 本次用途 | 安装版本 / 参考版本 | 官方来源与许可 |
| --- | --- | --- | --- |
| 3d-force-graph | 实际运行依赖，3D 力导向布局、交互和 Three.js 渲染桥接 | npm `1.80.1`，package-lock.json 固定解析版本与 integrity | [官方仓库](https://github.com/vasturiano/3d-force-graph)；[MIT 原文](https://github.com/vasturiano/3d-force-graph/blob/5ccd00f47d72a571319da70ccac080bb8e09709f/LICENSE) |
| force-graph | 实际运行依赖，2D Canvas 视图及降级路径 | npm `1.52.0`，package-lock.json 固定 | [官方仓库](https://github.com/vasturiano/force-graph)；[MIT 原文](https://github.com/vasturiano/force-graph/blob/0f059c894bf5b7504460b7028b00bc6e4d95f0d9/LICENSE) |
| Three.js | 实际运行依赖，WebGL 场景、相机、材质等 | npm `0.186.1`，package-lock.json 固定 | [官方仓库 mrdoob/three.js](https://github.com/mrdoob/three.js)；[MIT 原文](https://github.com/mrdoob/three.js/blob/ad4f951a8643638482f9e40435c653782e8b9541/LICENSE) |
| shadcn-admin | 仅参考命令搜索入口、快捷键提示与可访问性表达，用原生 JS/CSS 自行实现；不复制组件代码、不安装其依赖 | 参考快照 `e16c87f213a5ba5e45964e9b67c792105ec74d26` | [实际读过的 search.tsx](https://github.com/satnaing/shadcn-admin/blob/e16c87f213a5ba5e45964e9b67c792105ec74d26/src/components/search.tsx)；[MIT 原文](https://github.com/satnaing/shadcn-admin/blob/e16c87f213a5ba5e45964e9b67c792105ec74d26/LICENSE) |
| Magic UI | 仅参考克制的首次入场、透明度和位移动效模式，用原生 JS/CSS 自行实现；不复制组件代码、不安装其依赖 | 参考快照 `efe76fc5755eca1142dd4f74c1d6f0ace2887e3c` | [实际读过的 blur-fade.tsx](https://github.com/magicuidesign/magicui/blob/efe76fc5755eca1142dd4f74c1d6f0ace2887e3c/apps/www/registry/magicui/blur-fade.tsx)；[MIT 原文](https://github.com/magicuidesign/magicui/blob/efe76fc5755eca1142dd4f74c1d6f0ace2887e3c/LICENSE.md) |

UI 开发者报告读取的是上述文件的 `main` 分支内容，本文用同次核对获取的仓库快照固定参考链接。未成功读取的 app-sidebar 和 magic-card 不列为实际代码参考。Obsidian 是用户指定的交互风格参照；本次未下载或复用 Obsidian 代码、图标、商标或资源，不称为集成 Obsidian。

五个仓库的固定快照、许可证下载地址、原文 SHA-256 存在 [official-source-manifest.json](third-party-ui-notices/official-source-manifest.json)。这些 commit 是核对时的官方源码参考快照，**不冒充对应 npm 发布包的源 commit**。实际安装来源以 package-lock.json 的版本、resolved 和 integrity 为准；安装包信息另见 [installed-package-manifest.json](third-party-ui-notices/installed-package-manifest.json)。

## 已保存的许可材料与分发要求

1. 五个直接来源项目的 MIT 许可证原文已保存在 [third-party-ui-notices](third-party-ui-notices/)；实际安装的三个运行根依赖及其传递依赖共 43 个包，逐包保存了版本、来源、哈希和许可材料。已对照 [graph-bundle-inputs.json](graph-bundle-inputs.json) 核对本次构建：40 个包在输出 `graph-vendor.js` 中具有非零 `bytesInOutput`，全部包含在已收集许可范围内。`d3-format`、`d3-time-format`、`d3-time` 虽在安装依赖树中，但未贡献本次 bundle 运行字节。
2. 42 个安装包带有完整许可文本，涉及 MIT、ISC、BSD-3-Clause；逐包原文保存在 `installed-packages/`，并汇总为 [THIRD-PARTY-UI-LICENSES.txt](third-party-ui-notices/THIRD-PARTY-UI-LICENSES.txt)。保留原作者版权声明、许可条件和免责声明。BSD 条款中的不得冒用作者名称作背书也应保留。
3. `bezier-js@6.1.4` 的已安装发布包没有独立完整 LICENSE。包元数据、源文件头部以及[官方 README 的 License 节](https://github.com/Pomax/bezierjs/blob/master/README.md#license)均声明 MIT。已保存原文声明和作者字段到 [LICENSE-DECLARATION](third-party-ui-notices/installed-packages/bezier-js--6.1.4--LICENSE-DECLARATION.txt)，明确它不是补造的上游完整许可证。清单保留 `missingFullLicenseText` 标记；公开分发前应复核上游补充的完整版权/许可文本，或记录项目负责人对现有声明证据的处理决定。
4. 合并许可文本已复制到 [dist/assets/vendor/THIRD-PARTY-UI-LICENSES.txt](../dist/assets/vendor/THIRD-PARTY-UI-LICENSES.txt)，随构建产物分发；保留全部 43 个安装包声明，作为 40 个实际入包依赖的许可超集。构建另有 `graph-vendor.js.LEGAL.txt`，当前脚本包含该 LEGAL 文件的链接及合并 notice 引用。首次核对发现注释未链接、notice HTTP 404，主开发者已修复构建和受限静态路由；复测图谱脚本、LEGAL 与合并 notice 三个本地地址均 HTTP 200，响应 SHA-256 与磁盘文件一致。
5. 根依赖版本固定；升级后重新生成传递依赖清单、对照 bundle metafile、核对新增/变化的许可。构建工具 esbuild 是开发依赖，本清单没有将其误列为浏览器运行依赖；如果分发包含开发工具或 node_modules，另行加入其许可。
6. 本次采用本地 bundle，不在浏览器执行时依赖第三方 CDN。网络检查仍须实际执行；依赖安装成功和许可证齐备不等于没有运行时外联，也不等于性能、数据安全或业务判断已经验收。

本次匹配结果保存为 [bundled-package-manifest.json](third-party-ui-notices/bundled-package-manifest.json)，包含输出/元数据 SHA-256、逐包输入文件和贡献字节、法律注释引用状态、分发 notice 哈希以及本地 HTTP 校验结果。含下述兼容调整的 bundle 为 1,641,694 字节；重新构建后必须重新计算这些字段。输入被解析但被完全摇树去除的模块没有计入 40 个运行贡献包；这是按构建元数据得出的范围，不是逐字节原创性鉴定。

本次还包含一处第三方构建时兼容调整：主开发者在 [scripts/build-ui.mjs](../scripts/build-ui.mjs) 用 esbuild `onLoad` 精确匹配 `3d-force-graph@1.80.1` 的拖拽结束代码，把向 document 发送缺少 pointerId 的合成 touch pointerup 改为在可用时通过 controls 的公开 `disconnect/connect` 生命周期复位，以处理 Three r186 OrbitControls 读取缺失触摸坐标的错误。它在内存中变换构建输入，未写回安装包；上游片段匹配不唯一或升级变化会使构建失败，要求重新审阅。原 MIT 许可保留；bundle 首行声明本地修改及构建脚本路径。manifest 的 `localModifications` 保存了安装源码和构建脚本的 SHA-256。构建成功和声明完整本身不代表交互修复已验证，修复后操作结果另见 QA。

## 图谱验收准备

统一使用本地 `http://127.0.0.1:4180/` 和合成企业数据，不另启服务，不把真实企业资料发送给外部服务。每次执行记录应用版本、浏览器、设备/视口、输入 snapshot 标识、操作步骤、实际结果和证据文件。若某项依赖尚未实现，标“未实现”或“未执行”，不要用旧版截图替代本轮结果。

| ID / 优先级 | 操作与输入 | 通过条件与需保留的证据 | 当前状态 |
| --- | --- | --- | --- |
| G01 / P0 | 打开 3D 模式，拖动空白画布、滚轮缩放、重置视角 | 节点有真实 xyz 坐标；相机位置和透视变化可观察；画布由 WebGL 渲染，不能仅靠 CSS 旋转平面图。保存交互前后截图或短录屏及 renderer/camera 检查结果 | 部分通过：主开发者本轮 IAB 实测画布拖动前后视角变化；WebGL/camera 仪器记录未另存 |
| G02 / P0 | 分别拖空白区域与单一节点，松开后继续操作 | 旋转相机与拖节点互不混淆；节点 ID/证据关联不随位置变化；固定位置策略和恢复布局行为一致。位置变化不会改写合规结论 | 部分通过：修复后连续拖节点 2 次、背景旋转和 2D/3D 切换正常，旧坐标错误未复现；固定位置与恢复布局的完整业务保持待补（E2/E6） |
| G03 / P0 | 悬停任务节点、关联材料节点，再移出；触摸设备点选 | 只强调该节点及真实相邻关系；移出后恢复；触摸有可替代选中路径。含 HTML 字符的名称作为文本显示，不执行标签或事件 | 部分通过：Chrome 拖动后 tooltip、邻接高亮及其他节点淡出已观察；移出恢复、触屏替代和浏览器恶意标签用例待补（E2） |
| G04 / P0 | 点击任务、材料、规则、缺口节点，打开右侧详情/证据 | 聚焦实际节点；详情与节点 ID、当前项目、任务、原文定位、规则/文件版本一致；空证据和失效引用明确提示，不生成伪造证据或自动声称闭环 | 部分通过：IAB 点击历史节点显示对应人员/日期，再从原文第 2 行进入正确企业原件详情；服务重启旧 token 提示刷新，刷新后通过；其余节点类型/失效引用待补（E1） |
| G05 / P0 | 搜索任务名/文号，组合状态和类型过滤，清空搜索 | 搜索来自当前 snapshot；结果计数与列表一致；空结果有明确反馈；保留解释所需的上下文节点，不出现悬空边、跨企业引用或无关证据 | 部分通过：IAB 搜索李晓红返回 4 匹配并保留 26 个上下文节点，Enter 聚焦人员；不存在词显示 0 节点空态；模型过滤测试通过。组合状态/类型过滤仍待完整操作验证（E1/E3） |
| G06 / P0 | 同一任务含多个材料，另设缺失、待核实、历史问题节点 | 同一任务正常节点使用同组颜色；已确认问题为红色；未知状态明确标识；图例、文字/形状同时表达含义。历史发生过的不合规不能因后补资料被抹成从未发生 | 部分通过：IAB 历史节点保持红色，显示李晓红 2026-10-02 晚于启用日，当前齐备仍保留历史；任务颜色稳定等模型测试通过；全部视觉编码待补（E1/E3） |
| G07 / P0 | 选中节点、设置筛选后切换 3D/2D，多次切回 | 两模式共享相同业务数据、选中 ID 和过滤条件；节点坐标变化不产生新事实。2D 能点击证据和缩放。模拟 WebGL 不支持/上下文丢失时应降级或给出可操作提示，不能白屏 | 部分通过：修复后 2D 实际渲染并切回 3D 正常；跨模式选择/筛选保持和强制 WebGL 不可用降级未完整实测（E1/E6） |
| G08 / P0 | 暂停动效、继续、重复操作，切换系统减少动态效果偏好 | 暂停覆盖物理布局、自动相机/粒子动画；必要点击仍可使用；恢复只产生一套循环。减少动态效果偏好不强制自动旋转或连续装饰动画，并提供清晰状态 | 部分通过：IAB 暂停开关后仍可手动拖动；物理/自动动画停止、恢复单循环和系统减少动效偏好仍待仪器验证（E1） |
| G09 / P0 | 图谱进入/离开 10 次，期间切换 2D/3D、调整窗口 | 当前只存在所需实例；退出销毁 renderer、controls、监听器、ResizeObserver、定时器及 RAF；无累计回调或 WebGL 上下文增长。必须结合计数/运行检查与代码审阅，只有“一个 canvas”不能证明无 RAF 泄漏 | 待执行 |
| G10 / P0 | 仅键盘操作搜索、筛选、节点列表、详情与关闭按钮 | Tab 顺序和焦点可见；列表/按钮能替代必须拖拽的操作；Enter/Space 能聚焦任务并读到证据；切换按钮有状态名称，画布有摘要，关闭详情回到合理焦点，无焦点陷阱 | 部分通过：全站命令面板的快捷键、过滤、上下键、Enter、Escape、焦点返回已实测；图谱方向键 →、+、0、Escape恢复及 / 搜索聚焦已操作，搜索 Enter 聚焦人员。视角数值变化和完整 Tab/节点列表/详情焦点链待补（E1/E5） |
| G11 / P1 | 1440、768、390 CSS 像素宽度和 DPR 2 测试，触屏拖动/点选 | 画布尺寸与容器一致，无横向溢出；工具栏可操作；详情不完全遮住关键导航；页面可正常滚动。低性能/小屏可选择 2D 或静态布局，不强迫持续 3D 动效 | 部分通过：Chrome 响应式窗口 390×844 的主页/档案/表单/侧栏/图谱无横向溢出；修复后拖节点、切模式、展开宽390/恢复宽375通过，刷新后无新控制台错误；非真机触屏，768/DPR2未单独验证（E5/E6） |
| G12 / P0 | 新材料写入、补齐培训证据、重新判定，再刷新页面 | 使用真实 snapshot/evaluations/archiveLinks 更新；稳定 ID 保持；图谱、任务台账和证据详情一致；后补资料保留发生时间与原历史问题，展示状态只来自业务层 | 部分通过：IAB 历史迟训事实与详情一致、当前齐备仍保留历史；新写入到全部台账同步的本轮完整操作待补（E1） |
| G13 / P0 | 空项目、单任务、全部待核实、部分 OCR、失效材料、跨项目引用、恶意标题 | 不报错、不捏造关联；部分提取不得冒充完整证据；无法判断要保留不确定状态；拒绝跨项目数据；恶意标题不触发 HTML/脚本 | 模型测试通过：空输入、部分提取、跨项目引用、原文身份与文本标签等；浏览器对应边界场景未全部实测（E3） |
| G14 / P1 | 10/100/500 节点合成规模分别冷启动、交互、暂停与退出 | 记录加载时间、交互延迟、实际帧率/CPU 与设备；不凭截图声称流畅，不把 500 节点当已承诺容量。出现卡顿应降级，离开页面不继续昂贵绘制 | 待执行 |
| G15 / P0 | 冷启动图谱检查 Network、页面报错、产物和 notice 地址 | 图谱运行资源为本地；未加载 CDN/第三方跟踪，未因可视化对外发送企业内容；无模块加载/渲染错误；分发包包含许可材料且版本可追溯 | 部分通过：bundle/LEGAL/notice HTTP200且哈希一致、许可引用齐备；兼容修复后的指定操作序列无新控制台错误。网络面板外联检查仍待执行（E4/E6） |

业务正确性测试应先于视觉验收：布局库只负责节点位置与呈现，不能通过空间距离、连线动画或图形聚类推断“已履职”“违法”或“证据已充分”。图谱的判断需要可追溯的规则、输入材料、任务时间与人工确认状态。红色提示也应注明是规则缺口、历史问题或待核实事项，避免统一解释成已完成法律定性。

## 本轮验收证据

- **E1：2026-10-19 主开发者本轮 CUA/IAB 操作回报。** 覆盖画布旋转、暂停后拖动、历史节点详情与第 2 行证据跳转、2D 渲染，以及搜索李晓红的 4 匹配/26 个上下文、Enter 聚焦和不存在词的空态。还实际按下图谱方向键 →、+、0、Escape、/；未做视角位移数值比对，因此不据此声称相机数值行为全部通过。由主开发者实际操作，本许可审阅者按协作回报记录；没有把该回报扩大为未执行的降级、性能或完整生命周期通过。
- **E2：2026-10-19 UI 开发者 Chrome 操作及截图。** [ui-refresh-graph-drag-tooltip.png](../../tmp/ui-refresh-graph-drag-tooltip.png) 记录拖节点后的 tooltip、邻接高亮和其他节点淡出；单张截图不能证明完整动作过程、触摸或无动画泄漏。
- **E3：本轮自动化日志。** [test-results-ui-refresh.txt](test-results-ui-refresh.txt) 记载 `105 tests / 105 pass / 0 fail / 0 skipped`，包含图谱投影、可读名称、过滤上下文、历史问题、资料解析等测试。这是自动化执行证据，不等同 105 个浏览器验收场景。
- **E4：许可分发实测。** [bundled-package-manifest.json](third-party-ui-notices/bundled-package-manifest.json) 的 `localHttpChecks` 记录 bundle、LEGAL 和合并 notice 三个地址的 HTTP 200、字节数及文件哈希匹配。
- **E5：UI 开发者的本轮桌面/响应式验收记录。** [ui-refresh-verification.json](../../tmp/ui-refresh-verification.json) 记录 Chrome 1470×781、390×844 的实际操作及对应截图。主页/档案/表单的手机窗口 `body.scrollWidth = clientWidth = 375`；图谱展开宽 390、恢复宽 375，均无横向溢出；侧栏关闭时的 inert/aria-hidden、入口 aria-expanded 和命令面板焦点返回已实测。它也如实记录拖节点后的 vendor 错误；不得用界面仍可操作解释成无错误，更不能把响应式鼠标验证描述为真机触屏验证。

- **E6：兼容修复后的定向回归。** [ui-refresh-graph-retest.json](../../tmp/ui-refresh-graph-retest.json) 记录从 `2026-10-19T15:10:46.906Z` 重新加载补丁 bundle 后，节点拖动两次、背景旋转、2D、3D、390×844、展开和恢复的序列，`newErrors: []`。截图包括 [拖动](../../tmp/ui-refresh-graph-drag-fixed.png)、[2D](../../tmp/ui-refresh-graph-2d-fixed.png)、[手机展开](../../tmp/ui-refresh-mobile-graph-expanded-fixed.png)。旧坐标错误在此范围内未复现，可标该兼容问题的定向回归通过；该结果不外推为所有设备或无限次切换均无错误。

## 本次交付的证据边界

已完成：官方来源/许可证核对、固定参考 commit、实际安装版本核对、43 个运行依赖的许可材料收集、40 个实际入包依赖匹配、分发 notice 复制、QA 用例准备。浏览器基础交互由主开发者与 UI 开发者执行，按 E1/E2 的实际范围更新本表；本许可审阅者核验了自动化日志和许可文件 HTTP/哈希。大图压力、强制 WebGL 不可用、完整键盘操作、10 次切换销毁及减少动效仪器检查尚未完成。后续应逐项补具体结果，不能批量改为通过。
