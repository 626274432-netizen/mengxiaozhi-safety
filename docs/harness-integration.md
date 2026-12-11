# 模型与 DeepSeek Harness 接入边界

核对日期：2026-10-19。此文记录已核实的本机状态、官方接口方式及本次实现，不能把检测到网页服务等同于蒙小智已经接入 Harness。

## 本机只读核对结果

- `dsh` 入口：`~/.local/bin/dsh`，指向用户的全局 npm 安装。
- `dsh --version`：`0.1.0-rc.6`。
- `127.0.0.1:3080` 当时有 Node 进程监听，根页面返回 HTTP 200。
- `~/Desktop/Harness` 是已有工作资料目录，不应作为蒙小智专用执行沙箱。
- `~/.dsh` 目录存在；本轮没有读取、复制或输出其中凭据、设置或会话。

以上是核对时快照；应用启动不会为检测状态而自动运行 CLI、读取进程参数、打开用户配置或复用浏览器登录。已有 [Harness 网页](http://127.0.0.1:3080/) 可由用户继续使用，其可用性与蒙小智独立。

## 官方方式和采用决定

官方仓库将 Harness 标为 developer preview。Web UI 使用独立的 `web` profile；官方 Python SDK 启动独立运行进程，需要明确的 workspace 和 Harness home。官方文档明确 Web 应用不能直接作为 Python SDK 服务。故不把 `3080` 猜成 OpenAI API，也不通过抓取网页登录态或调用未核实的内部端点接入。来源：[官方 README](https://github.com/deepseek-ai/deepseek-harness)、[Python SDK 指南](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/guide/python-sdk.md)。

官方 SDK 的 minimal profile 仍默认带执行与图片读取工具，不是“只抽文字”的无工具服务；文档还列出会话日志贡献插件。因此本次没有安装/启动 SDK，没有执行配置转储，也没有改变用户已有 profile。未来需要独立 home/profile，移除模型侧 shell、文件、浏览器及其他执行能力，关闭会话日志附带上传，并用合成对抗样本验证后，才能启用 `harness` 模式。最小权限配置不能替代外部进程/文件系统隔离。来源：[SDK 指南](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/guide/python-sdk.md)、[安全说明](https://github.com/deepseek-ai/deepseek-harness/blob/master/SAFETY.md)。

Web UI 保存的模型凭据由 Harness 自己管理；官方说明其页面回传脱敏描述而非明文密钥。本应用不读取 `.credentials.yaml`，不复制用户已有账户或第三方网关凭据。官方最新 `master` 的 SDK 文档和本机 `0.1.0-rc.6` 不可直接视为同一能力版本。来源：[模型配置指南](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/guide/providers.md)。

## 本次实现

`server/harness.mjs` 提供两个函数：

```js
getAIStatus({ env = process.env } = {})
analyzeDocument(document, { env = process.env, fetchImpl = fetch, timeoutMs = 30000 } = {})
```

- 默认 `unconfigured`；设置 `MXZ_AI_MODE=harness` 也保持未接入，不生成预设分析答案。
- 可显式配置独立的 `direct_api` 模式。这是 OpenAI Chat Completions 兼容协议的纯文本候选提取器，**不是 Harness 集成**。
- 仅读取本应用专用环境变量；不兜底读取 `DEEPSEEK_API_KEY`、`OPENAI_API_KEY` 或其他程序凭据。
- `getAIStatus` 不发网络请求，不返回密钥或完整端点；已提供配置标为 `configured_unverified`，不谎称连接通过。
- 每次分析只发送当前文档的类型及已解析文本片段；不发送文件系统路径、企业 ID、整个项目、历史会话或其他资料。
- 请求无工具定义，不执行模型返回的工具调用。只接受完整结束的 JSON 内容。
- 每个候选都要带 `locator` 和连续原文 `quote`。本地验证其位置与引用，未知位置或虚构引用使结果失败。此校验只保证出处存在，不保证语义和真实性，因此候选必须人工确认。
- 输入上限为 32000 字符、200 个片段；超过则明确报错，不静默截断。模型响应有大小限制与超时；服务端错误不原样回显供应商返回内容。
- 抽取结果不会直接改变已确认事实、任务完成状态或合规判断。

JSON Output 的请求方式依据 [DeepSeek 官方 JSON Output 文档](https://api-docs.deepseek.com/guides/json_mode/)；兼容供应商还必须支持 `response_format: json_object` 和 Chat Completions 响应格式。未连接服务不能仅凭配置判断兼容。

## 独立 API 配置

仅在用户决定为蒙小智启用该独立选项时，在本机启动进程的专用环境中设置：

| 变量 | 含义 |
|---|---|
| `MXZ_AI_MODE` | `direct_api` |
| `MXZ_AI_BASE_URL` | 专用 Chat Completions API 基础地址，例如官方 `https://api.deepseek.com`；内部兼容网关依其真实文档填写 |
| `MXZ_AI_MODEL` | 该服务真实支持的模型 ID，不预设账号可用模型 |
| `MXZ_AI_API_KEY` | 用户专门为本应用配置的密钥；不要写进源码、浏览器或 Git |

基础地址必须为 HTTPS，只有明确的本机地址可使用 HTTP；禁止在 URL 中携带用户名、密码、查询凭据或片段。应用在基础路径后附加 `/chat/completions`，因此不要把完整 completion 路径当作基础地址。

“本地运行”指网页、业务数据与应用服务在本机。若启用远程 `direct_api`，点击分析会向明确配置的模型端点发送这份资料的解析文本；不会把远程调用描述成本地模型。未配置时上传、原件保存、人工核实和确定性规则仍可工作，智能分析返回明确的未配置状态。

## 本轮验证

运行：`node --test tests/harness.test.mjs tests/legacy.test.mjs`（在 homepage 中）。13 项通过。Harness 测试使用合成文本和 mock HTTP 响应，验证默认不外发、无工具、来源校验、拒绝截断/工具调用、超时、错误脱敏及输入限制。没有调用真实模型，也未对外发企业资料。

模拟报送回归覆盖补充字段进入预览/导出同一快照、变化后旧预览失效、回执保留不可变副本、跳过缺项及不重复模拟。同名同大小的文件在选择队列保留，真实内容去重由服务端原件指纹处理。既有评审证据文件保持原样。
