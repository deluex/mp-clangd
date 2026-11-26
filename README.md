# mp-clangd

mp-clangd 是一个 **VSCode 扩展**：它在官方 clangd 扩展之上提供 **profile（构建语境）** 和 **编译单元（unit）** 级的选择能力。

外部任何工具负责把多份编译信息聚合成 workspace 根目录的 `mp-clangd.manifest.json`。扩展读取 manifest、做 profile/unit 选择、物化 `.mp-clangd/compile_commands.json`，再由官方 clangd 扩展提供 IntelliSense。扩展本身不包含 clangd 客户端，也不运行构建系统。

## 产品边界

- **输入**：`mp-clangd.manifest.json`，由外部 producer 生成。
- **扩展**：选择 profile/unit、物化 CDB、include 图、头文件视角、监听 manifest 变化、触发 clangd 重载。
- **clangd**：官方 clangd 扩展负责 LSP。
- **examples**：`examples/ascend-provider` 是一个外部 manifest producer 的参考实现，不属于扩展的运行时依赖。

## manifest 契约

```json
{
  "profiles": [
    {
      "id": "ascend910b-debug/AIC",
      "compile_commands": ["build/ascend910b/debug/aic/compile_commands.json"]
    },
    {
      "id": "ascend910b-debug/AIV",
      "compile_commands": ["build/ascend910b/debug/aiv/compile_commands.json"],
      "entries": [
        {
          "directory": ".",
          "file": "src/kernel.cpp",
          "arguments": ["bisheng", "-x", "c++", "-c", "src/kernel.cpp"]
        }
      ]
    }
  ]
}
```

- `compile_commands`：标准 `compile_commands.json` 路径，字符串或数组；相对路径按 manifest 所在目录解析。
- `entries`：内联 entry，形状同 ProfileSet；相对 `directory` 按 manifest 目录解析，`file` 按 `directory` 解析。
- 两种形式可以同时使用；扩展合并后按同文件多条 entry 识别 unit。
- 同一 profile 内同一 `file` 的多条不同 entry 即多个 unit；完全相同的命令会去重。
- `entry.directory` 最终必须是绝对路径；`entry.file` 非空；`entry.arguments` 是非空字符串数组，第一项为编译器/驱动。
- `entry.unverified`（可选，布尔）是诊断标记，核心在校验、合并与物化时原样保留。

扩展把解析结果缓存到 `.mp-clangd/profiles.json`；manifest 本身不被改写。manifest 被创建、修改或删除时，扩展会 debounce 后重新解析、物化并触发 clangd 重载。

## 架构

```mermaid
flowchart LR
  PRODUCER[外部 producer<br/>CMake / Ascend / 脚本] --> MAN[mp-clangd.manifest.json]
  MAN --> EXT[mp-clangd VSCode 扩展]
  EXT --> MAT[.mp-clangd/compile_commands.json]
  MAT --> CLANGD[官方 clangd 扩展]
  EXT --> STATE[.mp-clangd/state.json]
  EXT --> GRAPH[include 图 / 头文件视角]
```

## 目录结构

```text
mp-clangd/
├── packages/
│   ├── core/                 # ProfileSet、manifest 类型、物化、include 图、状态
│   ├── provider-cdb/         # 标准 CDB 解析 + manifest 解析
│   └── vscode-extension/     # 产品：VSCode 扩展
├── examples/
│   └── ascend-provider/      # Ascend manifest producer 的参考实现
├── docs/
│   └── usage.md              # manifest、ProfileSet 与 Ascend producer 用法
└── .github/workflows/vsix.yml
```

## 构建与打包

```bash
npm install
npm run build
npm test
npm run typecheck
```

- 扩展 bundle：`packages/vscode-extension/dist/extension.js`。
- Ascend 示例 producer：`examples/ascend-provider/dist/main.js`。
- VSIX：在 `packages/vscode-extension` 下执行 `npx @vscode/vsce package --no-dependencies --out mp-clangd.vsix`。
- GitHub Actions 只在推送 `v*` tag 或手动 `workflow_dispatch` 时运行测试/构建并上传 `mp-clangd-vsix` artifact；tag 构建会附加到 release。

## VSCode 扩展

1. 安装并启用官方 clangd 扩展。
2. 在 workspace 根目录准备 `mp-clangd.manifest.json`。
3. 安装 VSIX，或在开发模式下启动：

   ```bash
   code --extensionDevelopmentPath=/path/to/mp-clangd/packages/vscode-extension /path/to/workspace
   ```

4. 打开 workspace。扩展激活后检查 `.vscode/settings.json` 的 `clangd.arguments`，缺少 `--compile-commands-dir=.mp-clangd` 时提示写入。

功能：

- **状态栏**：左侧显示当前 profile，点击可切换；右侧只在当前文件有多个 unit 时显示 unit，点击可切换。
- **命令面板**：
  - `mp-clangd: Select Profile`
  - `mp-clangd: Select Compile Unit`
  - `mp-clangd: Refresh`
  - `mp-clangd: Doctor`
  - `mp-clangd: Show Header Paths`
  - `mp-clangd: Select Header Root`
- **Include Paths 视图**：列出当前头文件的所有根 TU 及 include 链。默认根优先级：
  1. 导航到该头文件时来源的源文件；
  2. 该头文件的历史选择；
  3. 按路径字母序第一条。
- 切换 profile/unit/头文件根后重新物化 CDB，并调用 `clangd.restart`。
- manifest 变化会自动触发重新解析与物化。

## 文件布局

```text
.mp-clangd/
├── profiles.json           # manifest 解析后的缓存
├── compile_commands.json   # 当前 profile 的物化 CDB
├── state.json              # 当前 profile、每文件 unit、头文件选择与历史
└── cache/                  # include 图等缓存
```

把 `.mp-clangd/` 加入 `.gitignore`。

## unit 标签规则

1. 取该 entry 中其他 entry 没有的 `-D` 宏（去掉 `-D`）；
2. 否则取 `-o` 输出文件的 basename；
3. 否则使用 `unit <序号>`；
4. 同 label 冲突时追加 ` #2`、` #3`。

物化 CDB 中每个文件只保留一条 entry（选中的 unit，未选择时为按 label 排序后的第一条）；头文件 entry 按需写入，使用所选根 TU 的命令。

## M1 限制

- 不 fork clangd；使用官方 clangd 扩展与物化 CDB。
- 不承诺 `.asc` 文件导航；目标工程使用 `.cpp` 加 `-xasc`。
- 不解析 `<<<>>>`、`[aicore]` 等 AscendC 语法；这些留给定制的 clangd 前端。
- 单 workspace；不支持多根 workspace、远程开发或其他编辑器 UI。
- include 图是静态近似，不使用编译器依赖输出；条件编译可能过度近似。
- 外部 producer 负责生成 manifest；扩展不自动发现 `compile_commands.json`。

## 开发与测试

```bash
npm test          # Vitest 全量测试
npm run typecheck # tsc --noEmit
npm run build     # 构建扩展与示例 producer
```

## 文档

- [docs/usage.md](docs/usage.md)：manifest、ProfileSet、unit 与 Ascend producer 用法。
- [examples/ascend-provider/README.md](examples/ascend-provider/README.md)：Ascend manifest producer 与验收记录。
- [设计文档](docs/superpowers/specs/2026-11-20-mp-clangd-multiconfig-design.md)。
