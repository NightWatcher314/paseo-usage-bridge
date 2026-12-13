<p align="center">
  <img src="assets/icon.png" alt="Usage Bridge icon" width="96" height="96" />
</p>

<h1 align="center">Usage Bridge for Paseo</h1>

<p align="center">
  <strong>放一个可执行脚本进文件夹，即可把任意中转站、多账号池或自建 API 额度接入 Paseo 原生用量面板。</strong>
</p>

<p align="center">
  <a href="README.md">English</a> · 简体中文
</p>

---

## 为什么做 Usage Bridge？

Paseo 原生的「使用情况（Usage）」面板已经做好了进度条、重置倒计时、耗尽预测、余额卡片、侧边栏固定（pin）以及 `paseo usage ls --json` —— 但每换一个私人中转站、团队网关或小众模型平台，就专门写一个 Paseo 插件成本太高。

**Usage Bridge** 把任意本地可执行脚本（Bash、Python、Node.js、Go/Rust 二进制，只要 `chmod +x`）桥接到 Paseo 原生用量体系。脚本只需往 `stdout` 打印一小段约定 JSON，Paseo 就会像原生数据源一样渲染它。

### 核心特性

- **自定义卡片标题与图标**：在脚本头部写 `# @name:`、`# @icon:` 或多来源 `# @source:` 注释，即可为每个平台设置独立大标题和图标；内置 10 套矢量图标预设，也支持直接放入任意自定义 `.svg` 文件。
- **即放即用**：把脚本丢进 `~/.config/paseo-usage-scripts/` 即可经由兜底源立刻显示；执行一次 `paseo plugin reload usage-bridge` 即可升级为独立大标题与图标。
- **单账号 & 多账号池通吃**：一个脚本既可以只返回单个账号，也可以返回 `accounts[]` 数组，一次 HTTP 请求同时渲染多张账号卡片。
- **零重复请求**：内置短时批次缓存，多账号与多来源卡片共享同一次脚本执行，不重复打上游接口。
- **上游波动容错**：可选在上游偶发 500/超时时保留上次成功快照，并附带过期警告标签。
- **原生设置与实时测试面板**：在 **设置 → 插件 → Usage Bridge** 里直接修改目录、超时、缓存时长，并一键点击 **Test scripts** 检查自动刷新脚本耗时、输出摘要与报错。
- **安全与隐私优先**：凭据由脚本自行读取环境变量或 `0600` 隐藏文件（扫描器自动跳过 `.` 开头文件）；账号 `key` 自动脱敏清洗，不暴露邮箱和密钥。

---

## 安装方式

### 从 Paseo 官方插件市场安装

```bash
paseo plugin add nightwatcher314/usage-bridge
```

### 从 GitHub 直接安装

```bash
paseo plugin add git:NightWatcher314/paseo-usage-bridge
```

### 在 Paseo 客户端界面安装

打开 **设置 → 插件 → 插件来源**，输入 `nightwatcher314/usage-bridge`（或 `https://github.com/NightWatcher314/paseo-usage-bridge`），点击 **安装插件**。

> **前置条件**：需要 Paseo **0.19.0+**，并在目标 Host 开启 **使用情况（Usage）**（**设置 → 你的 Host → Usage**）。

---

## 2 分钟快速上手

### 1. 创建脚本目录并放入脚本

```bash
mkdir -p ~/.config/paseo-usage-scripts
cat > ~/.config/paseo-usage-scripts/my-relay.sh <<'EOF'
#!/usr/bin/env bash
# @name: My Relay
# @icon: cloud
set -euo pipefail

cat <<'JSON'
{
  "key": "my-relay-main",
  "label": "主力账号",
  "planLabel": "Pro",
  "windows": [
    {
      "id": "five-hour",
      "label": "5-hour",
      "shortLabel": "5h",
      "usedPct": 24,
      "durationSeconds": 18000,
      "summary": true
    },
    {
      "id": "seven-day",
      "label": "7-day",
      "shortLabel": "7d",
      "usedPct": 41,
      "durationSeconds": 604800,
      "summary": true
    }
  ],
  "balances": [
    {
      "id": "credits",
      "label": "余额",
      "remaining": 48.5,
      "unit": "usd"
    }
  ],
  "details": [
    { "id": "status", "label": "Status", "value": "online", "tone": "ok" }
  ]
}
JSON
EOF
chmod +x ~/.config/paseo-usage-scripts/my-relay.sh
```

### 2. 重载插件注册独立标题与图标

```bash
paseo plugin reload usage-bridge
```

*（提示：不重载也能通过兜底源立即看到数据；重载后卡片顶栏会升级为自定义标题 `My Relay` 和 `cloud` 图标。）*

### 3. 验证

打开 Paseo 的「使用情况」面板（或 **设置 → 插件 → Usage Bridge → Test scripts**），也可以用 CLI 实测：

```bash
paseo usage ls --refresh
```

---

## 自定义卡片标题与图标

Paseo 用量卡片的排版对应关系为：
- **顶部大标题 & 图标**：由脚本头部注释（或文件名）决定
- **标题旁小胶囊**：由 JSON 里的 `planLabel` 决定
- **卡片左下角**：由 JSON 里的 `label` 决定

Usage Bridge 会自动读取每个脚本前 40 行的注释指令（同时支持 `#` 和 `//`）：

### 单标题脚本

```python
#!/usr/bin/env python3
# @name: RoamAI
# @icon: claude
```

如果不写 `@name:`，会自动美化文件名（例如 `01-my-relay.sh` → `My Relay`）。

### 多标题脚本（一个脚本输出多个不同顶栏标题）

如果一个接口同时返回多种模型/平台的额度，希望渲染成不同大标题和图标的卡片：

```python
#!/usr/bin/env python3
# @source: claude | My Gateway · Claude | claude
# @source: chatgpt | My Gateway · ChatGPT | openai
```

然后在 `accounts[]` 里为对应条目加上 `"source": "claude"` 或 `"source": "chatgpt"`。得益于共享批次缓存，每次刷新脚本依然只执行 **1 次**。

### 图标自定义方式

`@icon:`（以及 `@source:` 的第 3 段）支持**内置预设**和**任意本地 `.svg` 文件**：

| 预设名 | 别名 | 样式 |
| --- | --- | --- |
| `bridge` *（默认）* | — | 翡翠绿到天蓝仪表桥拱 + `>_` |
| `claude` | `anthropic` | 标准 Claude 星芒标志（暖橙红） |
| `openai` | `chatgpt`、`codex` | 标准 OpenAI 六瓣花结标志（翠绿） |
| `gemini` | `google` | 标准 Gemini 四色星标 |
| `deepseek` | — | 标准 DeepSeek 鲸鱼标志（品牌蓝） |
| `server` | `pool` | Lucide 服务器图标（青色） |
| `cloud` | `relay` | Lucide 云朵图标（天蓝） |
| `coins` | `balance` | Lucide 硬币余额图标（琥珀） |
| `bolt` | `zap` | Lucide 闪电图标（橙色） |
| `terminal` | `script` | Lucide 终端图标（翠绿） |

**自定义本地 `.svg` 图标：**
- **显式路径**：写 `# @icon: ./logo.svg`（相对脚本目录）、`# @icon: ~/icons/logo.svg` 或绝对路径；
- **同名自动匹配**：不写 `@icon:` 时，在脚本旁边放一个同名 `<脚本名>.svg`（如 `my-relay.svg` 对应 `my-relay.sh`）即自动使用；
- **安全校验**：自定义 SVG 须符合 Paseo 校验规则（单个 `<svg>`、≤ 64 KiB、不含 `<script>`/`<style>`/`<foreignObject>`/`on*=`/`javascript:`/外部 `href`），校验通过后会自动安全暂存到插件内 `.custom-icons/`，不合规时自动回退默认图标。

### 刷新策略

在脚本开头 40 行、4096 字节内任选一条指令，修改后运行 `paseo plugin reload usage-bridge`。同一脚本生成的卡片共用策略。Paseo 0.21 起按下表缓存成功的查询，实际请求时间由宿主调度。

| 脚本头部 | 适用场景 | 缓存时间 |
| --- | --- | --- |
| `# @refresh: local` | 本地 Token 统计 | 1 分钟 |
| `# @refresh: api` 或省略 | 普通额度 API | 5 分钟 |
| `# @refresh: limited` | 容易限流的接口 | 15 分钟 |
| `# @refresh: manual` | 按次收费的接口 | 只在用量面板或 CLI 主动刷新时查询 |

JavaScript 可用 `//` 注释。未知值按手动处理。短期批次缓存仍在多张卡片间复用查询结果。Paseo 0.19–0.20 的自动缓存时长由宿主决定。

手动来源按文件名在主机用量页显示，发现账号、打开设置和 **Test scripts** 都跳过执行。每张卡片返回一个账号。多个账号可放在启动目录并按账号声明 `@source` 后重新加载。全局刷新用量也会触发手动查询。

> 新增或修改 `@name` / `@icon` / `@source` 后，执行一次 `paseo plugin reload usage-bridge` 即可更新标题与图标。

---

## 完整脚本协议说明

### 扫描与执行规则

- **脚本目录**：默认 `~/.config/paseo-usage-scripts`（支持 `~` 展开，可在插件设置中修改）。
- **扫描范围**：单层扫描目录内具备可执行权限（`chmod +x`）的普通文件或指向普通文件的软链接。
- **自动跳过**：`.` 开头的隐藏文件（如 `.roamai.env`）、`README*`，以及 `.disabled`、`.bak`、`.tmp`、`.md`、`.txt`、`.json`、`.yaml`、`.yml`、`.env`、`.svg`、`~` 后缀文件。
- **执行方式**：直接通过 `execFile` 执行（不经 shell 拼接），最多 6 个并发，单脚本默认超时 15 秒（可设 2–19 秒，低于 Paseo 20 秒硬上限）。
- **注入环境变量**：
  - `PASEO_USAGE_BRIDGE=1`
  - `PASEO_USAGE_SCOPE=global`（或 `session`）
  - `PASEO_USAGE_SCRIPTS_DIR=<解析后的绝对路径>`

### 标准输出 JSON 格式

脚本向 `stdout` 输出 UTF-8 JSON 并以退出码 `0` 结束，支持两种形态：
1. **多账号数组**：`{ "accounts": [ { ...账号对象 }, { ...账号对象 } ] }`
2. **单账号简写**：`{ ...账号对象 }`

### 核心字段速查

| 字段 | 必填 | 说明 |
| --- | :---: | --- |
| `key` | 否 | 稳定账号 ID，缺省按脚本文件名生成；自动清洗/哈希以符合 Paseo `[A-Za-z0-9._-]{1,128}` 约束，不保留明文邮箱 |
| `label` | 否 | 卡片左下角显示的账号名（如 `aws-max1`、`Claude Pool`） |
| `source` | 否 | 匹配多来源指令 `# @source: <key> \| <Title>` 的 `key` |
| `provider` | 否 | 关联 Paseo Provider ID（如 `claude`、`codex`、`pi`），设置后会同步出现在该 Provider 的单会话用量弹窗中 |
| `planLabel` | 否 | 标题旁胶囊标签（如 `Max`、`Pro`、`3/3 online`） |
| `status` | 否 | `"available"`（默认）、`"unavailable"`（配合 `problem`）或 `"error"`（配合 `error`） |
| `observedAt` | 否 | ISO-8601 采样时间 |
| `windows` | 否 | 周期配额进度条数组：`id`、`label`、`shortLabel`、`usedPct` 或 `remainingPct`（二选一自动补全另一半与状态色）、`durationSeconds`（如 5h=`18000`，7d=`604800`，用于耗尽预测）、`resetsAt`、`summary: true`（默认 pin） |
| `balances` | 否 | 余额数组：`id`、`label`、`shortLabel`（窄屏简称）、`unit`（`"usd"` / `"credits"` / `"requests"` / `"tokens"`）、`remaining`、`used`、`limit` |
| `details` | 否 | 底部明细行数组：`{ id, label, value, tone? }`（手机窄屏建议 `label` 简短，如 `Status`、`Servers`、`Latency`、`Spend`） |

---

## 凭据安全存放建议

不要在共享脚本里写死密钥，也不要把 Key 或邮箱放进 `key` 字段。推荐两种方式：

1. **脚本目录内 `0600` 隐藏文件**（扫描器会自动忽略 `.` 开头文件）：
   ```bash
   umask 077
   cat > ~/.config/paseo-usage-scripts/.roamai.env <<'EOF'
   ROAMAI_API_KEY=rak1_...
   EOF
   chmod 600 ~/.config/paseo-usage-scripts/.roamai.env
   ```
2. **专用环境变量**：优先使用平台专用变量名（如 `ROAMAI_API_KEY`），避免与 daemon/会话本身已有的 `ANTHROPIC_AUTH_TOKEN` 冲突。

---

## 读取 NewAPI 订阅套餐额度

NewAPI（以及多数 `one-api` 分支）在 `GET /api/usage/token/` 上用普通 API Key 就能拿到该 Key 所属的套餐。查订阅额度要以它为准：OpenAI 风格的 `/v1/dashboard/billing/subscription` 与 `/v1/dashboard/billing/usage` 通常只返回占位上限（`100000000`）和 0 用量，只靠它们做余额卡会一直是空的。

响应里每个生效套餐是一个 `subscriptions[]` 条目，`quotas[]` 按 `reset_period`（`daily` / `weekly` / `monthly`）列周期额度，`*_display` 字段已按部署自己的货币格式化：

```json
{"code": true, "data": {
  "quota_display": {"quota_per_unit": 500000, "symbol": "¥", "type": "CNY"},
  "unlimited_quota": true,
  "subscriptions": [{"plan_title": "标准套餐", "quotas": [
    {"reset_period": "weekly", "total": 50000000, "used": 6250000, "remaining": 43750000,
     "next_reset_time": 1797177600, "total_display": "¥100.00", "used_display": "¥12.50", "remaining_display": "¥87.50"}
  ]}]}}
```

[`examples/newapi-subscription.py`](examples/newapi-subscription.py) 把每个 `quotas[]` 转成一条周期进度条（百分比由 `used` / `total` 算，重置倒计时取 `next_reset_time`，月额度默认作为侧栏固定项），另外补上套餐到期日，`unlimited_quota` 为真时再附钱包累计消耗。用脚本旁的 `0600` `.newapi.env` 填 `NEWAPI_BASE_URL` 与 `NEWAPI_API_KEY` 即可，脚本里不写死端点、货币或套餐名。

---

## 内置示例脚本（`examples/`）

- [`examples/minimal-shell.sh`](examples/minimal-shell.sh)：极简 15 行 Bash 模板
- [`examples/node-fetch.mjs`](examples/node-fetch.mjs)：零依赖 Node.js `fetch()` 模板
- [`examples/multi-account-python.py`](examples/multi-account-python.py)：Python 多账号池模板
- [`examples/multi-source-python.py`](examples/multi-source-python.py)：单脚本输出两个不同标题与图标（`claude` + `openai`）的卡片模板
- [`examples/roamai-accounts.py`](examples/roamai-accounts.py)：RoamAI 生产级脚本（支持各节点 5h / 7d / Fable 独立窗口 + 工作区 USD 余额）
- [`examples/newapi-subscription.py`](examples/newapi-subscription.py)：NewAPI 订阅套餐（每个套餐一张卡，含周/月额度进度条、剩余金额、到期日与钱包累计），用普通 API Key 读 `GET /api/usage/token/`

---

## 常见问题

- **提示 `Usage is off on this host`**：在 Paseo 的 **设置 → 你的 Host → Usage** 中开启用量统计即可。
- **脚本没出现**：检查是否有执行权限（`chmod +x`）、是否有正确 shebang（如 `#!/usr/bin/env python3`）、文件名是否误以 `.` 开头或带了被忽略后缀。可在 **设置 → 插件 → Usage Bridge → Test scripts** 查看实时诊断。
- **新放的脚本标题还显示 `Usage Bridge`**：运行 `paseo plugin reload usage-bridge` 即可让新脚本的 `@name` / `@icon` / `@source` 生效。

---

## 更多 Paseo 插件

同作者的其他 Paseo 插件，可与 Usage Bridge 搭配使用：

- **[Tree Sidebar](https://github.com/NightWatcher314/paseo-tree-sidebar)** — 多代理树形侧边栏，将子代理、后台任务和跨 worktree 会话按血缘嵌套展示，支持内联搜索筛选、置顶与折叠。
- **[Custom Title](https://github.com/NightWatcher314/paseo-custom-title)** — 跨所有工作区（含非 Git 目录）自定义全局标题生成提示词，复用 Paseo 元数据生成模型。
- **[Reply Quote](https://github.com/NightWatcher314/paseo-reply-quote)** — 在桌面端/Web 端通过划词条、在 iOS/Android 通过引用弹层与对话大纲，引用任意一段 Agent 回复到输入框。
- **[Live Browser](https://github.com/NightWatcher314/paseo-live-browser)** — 宿主机共享实时 Chromium 浏览器，Agent 自动操作的同时你可以在桌面或手机实时观看并随时接管。
- **[Paseo Loader](https://github.com/NightWatcher314/paseo-loader)** — 将 Paseo 生成回复时的默认点阵替换为旋转符号、轮播状态词与脉冲三点，支持自定义词库与主题配色。

## 本地开发

```bash
npm install
npm run typecheck
npm test
paseo plugin install /absolute/path/to/paseo-usage-bridge
```

## License

MIT
