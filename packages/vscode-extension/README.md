# mp-clangd

在官方 clangd 扩展之上提供 **profile** 和 **编译单元（unit）** 级选择。

外部工具在 workspace 根目录写 `mp-clangd.manifest.json`，本扩展读取它、物化 `.mp-clangd/compile_commands.json`，并由官方 clangd 扩展提供 IntelliSense。

## 快速开始

1. 安装并启用官方 clangd 扩展。
2. 在 workspace 根目录准备 `mp-clangd.manifest.json`：

```json
{
  "profiles": [
    {
      "id": "ascend910b/AIC",
      "compile_commands": ["build/ascend910b/aic/compile_commands.json"]
    },
    {
      "id": "ascend910b/AIV",
      "compile_commands": ["build/ascend910b/aiv/compile_commands.json"],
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

3. 打开命令面板，运行 `mp-clangd: Refresh`。
4. 在状态栏选择 profile；当前文件有多个 unit 时，右侧状态栏可选择 unit。

扩展会监听 manifest 变化，自动重新物化并触发 clangd 重载。

## 命令

| 命令 | 作用 |
|---|---|
| `mp-clangd: Refresh` | 重新读取 manifest，物化当前 profile。 |
| `mp-clangd: Select Profile` | 选择 profile。 |
| `mp-clangd: Select Compile Unit` | 选择当前文件的编译单元。 |
| `mp-clangd: Show Header Paths` | 显示头文件的根 TU 与 include 链。 |
| `mp-clangd: Select Header Root` | 选择头文件的根 TU。 |
| `mp-clangd: Doctor` | 检查 manifest、物化 CDB 与 clangd 参数。 |

## 限制

- 扩展不包含 clangd 客户端；依赖官方 clangd 扩展。
- M1 不解析 AscendC 的 `<<<>>>` 与 `[aicore]` 语法；这些留给定制的 clangd 前端。
- 外部工具负责生成 manifest；扩展不自动发现 `compile_commands.json`。
