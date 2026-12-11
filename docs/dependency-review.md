# 本地版本依赖审阅

核对日期：2026-10-19。范围是当前 Node 本地服务的依赖与实际调用，不是全面安全审计，也不等于公开、多用户或生产环境认证。

## 初始审计结果

本轮实际执行 `npm audit --json --cache .npm-cache`，返回 5 条 moderate、0 条 high/critical。5 条是依赖节点计数，对应两条底层公告链：

| 依赖链 | 公告 | 初始安装版本与含义 |
|---|---|---|
| exceljs → uuid | GHSA-w5hq-g745-h8pq / CVE-2026-41907 | ExcelJS 4.4.0 依赖 uuid 8.3.2；告警范围为 uuid <11.1.1 |
| mammoth → argparse → sprintf-js | GHSA-hp3w-g68c-fv3c / CVE-2026-97058 | Mammoth 1.13.0 经 argparse 1.x 引入 sprintf-js 1.0.3；相关三个包均显示传递影响 |

`npm audit` 提议的 `exceljs@3.4.0`、`mammoth@0.3.29` 属于向旧主版本退回，未按这些建议强制修复。当前注册表查询显示 ExcelJS 最新为 4.4.0、Mammoth 最新为 1.13.0；不存在本次可以直接升级到的同库新发布版。

## uuid：采用限定作用域的官方修复版

官方公告针对 `v3()`、`v5()`、`v6()` 接收外部输出 buffer 时缺少边界检查，可能形成静默的部分写入；不是所有 UUID 生成方式都有同一触发条件。官方 `11.1.1` 是该问题的修复回补版。来源：[维护者安全公告](https://github.com/uuidjs/uuid/security/advisories/GHSA-w5hq-g745-h8pq)、[11.1.1 发布记录](https://github.com/uuidjs/uuid/releases/tag/v11.1.1)。

检查当前 ExcelJS 源码，生产目录中的 UUID 调用位于 `lib/xlsx/xform/sheet/cf-ext/cf-rule-ext-xform.js`，导入 `v4` 并无参数调用；未发现其调用公告涉及的 `v3/v5/v6` 或传入输出 buffer。该发现降低当前调用路径触发本公告的可能性，仍选择消除旧依赖。

根代理采用的范围：

```json
{
  "overrides": {
    "exceljs": {
      "uuid": "11.1.1"
    }
  }
}
```

选择精确 `11.1.1`，因为 npm 元数据明确保留 CommonJS `require` 导出，与 ExcelJS 的导入方式一致；没有盲目跳到其他大版本。本轮在临时目录下载官方 npm 发布包，隔离替换该导入进行兼容测试，结果：

- CommonJS `v4()` 生成值可通过 `validate()`。
- ExcelJS 写入带条件格式 data bar 的工作簿，实际执行新版 `v4()` 一次。
- 生成工作簿可重新读取，测试单元格值保持为 2。
- 临时目录已清理，没有在该验证中更改应用依赖文件。

安装到正式本地依赖后，还须以根代理的完整测试及新一次审计结果确认锁文件和解析功能。不能把隔离兼容测试等同于最终安装验证。

## sprintf-js：保留告警记录，不通过不兼容升级换取清零

官方公告的触发条件是**攻击者能够控制格式字符串中的浮点精度说明**，导致调用底层数值格式化函数时抛出未处理的 RangeError。npm 查询确认目前最新发布仍为 `1.1.3`，公告覆盖该版本；维护者 issue 仍显示 open，尚无可直接覆盖的官方修复发布。来源：[GitHub 公告](https://github.com/advisories/GHSA-hp3w-g68c-fv3c)、[维护者 issue #237](https://github.com/alexei/sprintf.js/issues/237)。

针对当前应用，已核实以下边界：

1. `mammoth/bin/mammoth` 第 3 行通过 `require('argparse')` 设置 CLI 参数；其调用使用 `addArgument`、`addMutuallyExclusiveGroup`、`parseArgs` 等 v1 API。
2. 当前应用在解析子进程中调用 `mammoth.extractRawText({path:file})`，没有启动 Mammoth CLI，也不把文档内容拼成 CLI 参数或格式字符串。
3. 本轮实际载入 Mammoth 核心入口并检查 Node `require.cache`，`extractRawText` 存在，argparse 与 sprintf-js 均未加载。静态搜索也未发现核心提取路径依赖它们。

因此，本次识别的 **Mammoth CLI → argparse → sprintf-js 公告调用链在当前已核实的文本提取路径中不可达**。这不等于依赖包安全，也不代表未来改用 CLI、增加文件转换功能、依赖版本变化后仍然不可达。没有把告警静默忽略或声称“无风险”。

不建议仅为清零将 argparse 强制覆盖到最新 3.x：维护者说明 3.0 删除了 v1 兼容 API，会与 Mammoth CLI 的现有调用不匹配。argparse 2.0.1 没有 sprintf-js 生产依赖，保留旧兼容入口，但仍是越过 Mammoth 声明范围的主版本替换；本轮没有执行完整 CLI 兼容验证，因此没有采用。来源：[argparse 变更记录](https://github.com/nodeca/argparse/blob/master/CHANGELOG.md)、[2.0.1 包定义](https://github.com/nodeca/argparse/blob/2.0.1/package.json)。

补充核对：argparse 新公告 GHSA-gh4w-rw27-p87x 的影响范围为 `>=3.0.0,<3.0.3`，不能误报成影响 2.0.1。本次仍不据此推荐越级覆盖；此处只是准确记录公告范围。来源：[维护者 argparse 安全公告](https://github.com/nodeca/argparse/security/advisories/GHSA-gh4w-rw27-p87x)。

## 当前处理与后续复核条件

- 先对 uuid 应用已验证的限定覆盖；保留剩余 sprintf-js 传递链的审计条目与本页触发条件。
- 不执行 `npm audit fix --force`，不将现有 DOCX/XLSX 解析库回退为多年以前的版本。
- 文档解析继续在受资源限制的子进程中执行，保留超时、失败状态及原件；该措施减少单次解析失败的影响，不替代修补和权限隔离。
- **公开访问或多用户部署前必须重新复核**：最新官方修复、传递依赖树、实际调用链、Mammoth 入口、解析进程权限、资源限制和对抗样本。当前结论只支持这次本机单用户版本的有记录判断。
- 如果未来启用 Mammoth CLI、把不可信数据送入 argparse、更新解析依赖或新增转换路径，应立即重新审查，而非沿用“不可达”的旧结论。

最终告警数量应以根代理安装覆盖后的 `npm audit` 输出为准。本页初始 5 条结果、官方公告核验、模块加载检查与 UUID 隔离兼容结果均为本轮实际证据；没有声称全面安全认证或零风险。
