# Photography Assistant（摄影助手）

一款基于 [Wails v2](https://wails.io)（Go + WebView 前端）的本地照片后期工作流辅助工具，面向摄影后期的拷卡、筛选、重命名、修图与导出全流程。

## 功能

- **拷卡**：从相机存储卡导入 RAW / JPG / 视频，自动合并同名 RAW+JPG，支持手动选择盘符、点选与全选。
- **筛选**：LR 风格的照片浏览与筛选界面，连拍分组、大图预览、AI 辅助筛选。
- **重命名**：批量自动编号重命名，支持 Shift 选中与 AI 重命名。
- **修图调色**：关联 Photoshop / Lightroom 等外部软件，Shift 单击打开对应工作目录。
- **导出发布**：整理工作区并导出最终成果。
- **进度记忆**：拷卡与筛选的点选状态、浏览位置持久化到工作区 JSON，重启后自动恢复。
- **AI 助手**：通过 DeepSeek API 用自然语言驱动程序操作（Key 由用户自行填入）。

## 技术栈

- 后端：Go 1.26+
- 前端：原生 JavaScript + CSS + Vite
- 桌面框架：Wails v2
- 打包：NSIS（Windows 安装包）

## 开发与构建

```bash
# 开发模式（热重载）
wails dev

# 构建可执行文件
wails build

# 构建 Windows NSIS 安装包（用户级安装，无需管理员权限）
wails build -nsis -installscope user
```

## 配置说明

程序首次运行后会在 **exe 同目录** 生成 `apps.json`，用于保存：

- `ps` / `lr`：Photoshop、Lightroom 可执行文件路径
- `workspace`：工作区目录
- `rawFormat`：需要识别的 RAW 格式
- `deepSeekKey`：DeepSeek API Key
- `customApps`：用户自定义关联程序

> 该文件包含本机私有路径与密钥，已通过 `.gitignore` 排除，**请勿提交到版本库**。

工作区目录由程序自动创建，包含 `拷卡`、`筛选`、`导出` 三个子目录及进度 JSON。

## 许可

本项目仅供个人学习与使用。
