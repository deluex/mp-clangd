# mp-clangd 使用说明

产品是 VSCode 扩展。外部工具在 workspace 根目录写 `mp-clangd.manifest.json`，扩展读取它、物化 `.mp-clangd/compile_commands.json`，由官方 clangd 扩展提供 IntelliSense。

## 1. 快速参考

```text
workspace/
├── mp-clangd.manifest.json     # 外部 producer 生成
├── .mp-clangd/
│   ├── profiles.json           # 扩展解析后的缓存
│   ├── compile_commands.json   # 当前 profile 的物化 CDB
│   └── state.json              # 选择状态与头文件历史
└── .vscode/settings.json       # clangd.arguments 包含 --compile-commands-dir=.mp-clangd
```

扩展命令：

| 命令 | 作用 |
|---|---|
| `mp-clangd: Refresh` | 重新读取 manifest，物化当前 profile。 |
| `mp-clangd: Select Profile` | 选择 profile。 |
| `mp-clangd: Select Compile Unit` | 选择当前文件的 unit。 |
| `mp-clangd: Show Header Paths` | 显示头文件的根 TU 与 include 链。 |
| `mp-clangd: Select Header Root` | 选择头文件的根 TU。 |
| `mp-clangd: Doctor` | 检查 manifest、物化 CDB、clangd 参数。 |

manifest 变化时扩展会自动 debounce 重载；不需要手动执行 `Refresh`。

## 2. manifest schema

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
          "arguments": ["bisheng", "-x", "c++", "-c", "src/kernel.cpp"],
          "unverified": false
        }
      ]
    }
  ]
}
```

字段：

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `profiles` | 数组 | 是 | profile 列表；id 在同一 manifest 内唯一。 |
| `profiles[].id` | string | 是 | 非空；显示在状态栏/profile 选择器。 |
| `profiles[].compile_commands` | string \| string[] | 否 | 标准 CDB 路径；相对路径按 manifest 目录解析。 |
| `profiles[].entries` | entry[] | 否 | 内联 entry；相对 `directory` 按 manifest 目录解析。 |

一个 profile 至少要有 `compile_commands` 或 `entries` 之一；两者可以同时出现，扩展会把 CDB entries 与 inline entries 合并。

### 2.1 entry 字段

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `directory` | string | 是 | 编译工作目录；最终解析为绝对路径。 |
| `file` | string | 是 | 源文件；相对路径按 `directory` 解析。 |
| `arguments` | string[] | 是 | 非空；第一项是编译器/驱动。 |
| `unverified` | boolean | 否 | 诊断标记；producer 只能给出启发式参数时置为 `true`。扩展原样保留。 |

### 2.2 相对路径

- `compile_commands`：相对 manifest 所在目录。
- `entries[].directory`：相对 manifest 所在目录。
- `entries[].file`：相对 `directory`。

## 3. ProfileSet 与 unit

扩展内部把 manifest 解析成 ProfileSet：

```json
{
  "profiles": [
    {
      "id": "build/debug",
      "entries": [
        {
          "directory": "/abs/build/debug",
          "file": "/abs/src/kernel.cpp",
          "arguments": ["clang++", "-std=c++17", "-c", "/abs/src/kernel.cpp", "-o", "kernel.o"]
        }
      ]
    }
  ]
}
```

- 同一 profile 内同一 `file` 的多条不同 entry = 多个 unit。
- 完全相同的命令会去重。
- unit 标签：
  1. 取该 entry 中其他 entry 没有的 `-D` 宏（去掉 `-D`）；
  2. 否则取 `-o` 输出文件的 basename；
  3. 否则 `unit <序号>`；
  4. 冲突时追加 ` #2`、` #3`。
- 物化时每个文件保留一条 entry：当前选中的 unit，未选择时按 label 排序后的第一条。
- 头文件 entry 使用所选根 TU 的命令；根 TU 的 unit 变化时，以它为根的 header entry 会一起更新。

## 4. Ascend producer（示例）

`examples/ascend-provider` 是一个外部 producer，输出可直接作为 manifest 的 ProfileSet JSON。

```bash
node examples/ascend-provider/dist/main.js \
  --workspace /path/to/ops-transformer \
  --preset examples/ascend-provider/preset.yaml \
  --cdb /path/to/build/compile_commands.json \
  --build-log /path/to/bisheng.log \
  > /path/to/workspace/mp-clangd.manifest.json
```

- `--cdb`：可重复；每个 CDB 生成一个基础 profile（id 取相对 workspace 的目录）。
- `--build-log`：从 bisheng 构建日志采集 kernel entry，生成 `harvested` profile。
- 匹配 preset 的 entry 会被 probe 展开成 `harvested/AIC`、`harvested/AIV`。
- probe 结果缓存到 `<workspace>/.mp-clangd/cache/probe/<hash>.json`；临时对象在 probe 结束后删除。
- 需要可执行的 `bisheng`/`ccec`，并在构建环境中运行（`ASCEND_HOME_PATH`、include 路径等）。

## 5. 状态与缓存

```text
.mp-clangd/
├── profiles.json           # manifest 解析后的 ProfileSet 缓存
├── compile_commands.json   # clangd 实际读取的物化 CDB
├── state.json              # 当前 profile、每文件 unit、头文件选择与历史
└── cache/                  # include 图 / probe 等缓存
```

- `state.json` 由扩展维护；不要手改。
- `profiles.json` 是解析缓存；manifest 是唯一输入。
- `.mp-clangd/` 建议加入 `.gitignore`。

## 6. Doctor 与常见问题

`mp-clangd: Doctor` 会报告：

- `input manifest: ok | missing | failed - ...`
- `.mp-clangd/profiles.json` 是否存在
- `.mp-clangd/compile_commands.json` 是否存在
- 当前 profile
- `.vscode/settings.json` 是否包含 `--compile-commands-dir=.mp-clangd`

常见问题：

| 现象 | 检查 |
|---|---|
| 状态栏没有 profile | manifest 是否存在且合法；运行 Doctor 看 `input manifest`。 |
| clangd 没有使用物化 CDB | `.vscode/settings.json` 是否包含 `--compile-commands-dir=.mp-clangd`；切换后是否触发 `clangd.restart`。 |
| 头文件跳转不一致 | 检查 `.mp-clangd/state.json` 或重新选择根 TU。 |
| 修改 manifest 没反应 | 确认文件名是 `mp-clangd.manifest.json`，且在 workspace 根目录。 |
