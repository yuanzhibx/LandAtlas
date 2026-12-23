<div align="center">
  <a href="https://github.com/yuanzhibx/LandAtlas/releases/tag/v3.6.0" title="查看发行说明并下载 LandAtlas v3.6.0">
    <img src="docs/readme/cover.png" width="100%" alt="LandAtlas 土地利用时空演变分析系统封面，点击查看 v3.6.0 发行说明">
  </a>

  <p><strong>LandAtlas</strong> · 由 yuanzhibx 开发的土地利用变化分析与制图工具</p>

  <p>
    <a href="https://yuanzhibx.github.io/atlas/">在线体验 v2.4.0</a> ·
    <a href="https://github.com/yuanzhibx/LandAtlas/releases/download/v3.6.0/LandAtlas-v3.6.0.zip">下载本机版 v3.6.0</a> ·
    <a href="docs/GEE使用说明.md">使用指南</a> ·
    <a href="docs/README.en.md">English</a>
  </p>

  <p>
    <a href="#许可证"><img src="docs/readme/license.svg" alt="许可证未声明"></a>
    <img src="docs/readme/python.svg" alt="Python 3.12">
    <img src="docs/readme/fastapi.svg" alt="FastAPI 0.168.3">
    <img src="docs/readme/vue.svg" alt="Vue 3.5">
    <img src="docs/readme/ol.svg" alt="OpenLayers 10.11">
  </p>
</div>

## 关于 LandAtlas

哪些耕地转成了林地？哪些地块中途改变了用途，几年后又恢复为耕地？LandAtlas 把不同年份的分类图按像元逐一对照，让你在地图上定位变化，在转移矩阵中核对面积，再沿时间轴查看中间年份。

已有两期分类图，就能在本机开始分析。手头只有遥感影像，也可以先标注样本、训练分类器，检查精度后再生成图谱。

**v3.6.0** 将图表总览扩展到六图，可以对比各地类的转入与转出，查看多年面积变化或主要转移方向排名。分类工作区支持一键训练并测试全部年份，按年查看精度和失败原因。[发行说明](https://github.com/yuanzhibx/LandAtlas/releases/tag/v3.6.0) · [更新日志](CHANGELOG.md)

## 快速开始

1. 安装 **Python 3.12**，下载并解压 [LandAtlas-v3.6.0.zip](https://github.com/yuanzhibx/LandAtlas/releases/download/v3.6.0/LandAtlas-v3.6.0.zip)。这个压缩包已包含编译好的前端。
2. **macOS** 双击 `start-landatlas.command`，**Windows 或 Linux** 请按[手动启动说明](docs/GEE使用说明.md#手动启动发布包)操作。首次启动需联网安装依赖，运行时请保持终端打开。
3. 打开[分析页](http://127.0.0.1:6657/)，点击 **体验模拟示例**。如果已进入本机样区，先点击右上角「导入数据」。使用结束后在启动终端按 `Control+C`。

**从 v3.5.0 升级**时，请先在旧版（端口 `8765`）导出项目或样本，再到新版（端口 `6657`）导入。浏览器不会跨端口自动迁移草稿。

只想在浏览器里试用，可打开 [v2.4.0 在线演示](https://yuanzhibx.github.io/atlas/) 或下载 [单文件离线版](https://github.com/yuanzhibx/LandAtlas/releases/download/v2.4.0/LandAtlas-v2.4.0.html)。

## 界面预览

以下截图来自 **v3.6.0 本机版**。点击左上角的 LandAtlas 可返回[系统封面](http://127.0.0.1:6657/#home)。在同一标签页点「进入系统」，可继续查看刚才的项目、年份、分区和图表。

### 导入数据或打开模拟示例

已有分类图时，选择「导入分类成果」，拖入至少两期 GeoTIFF。想先熟悉操作，点击「体验模拟示例」即可打开下图演示所用的「河湾平原」项目。六期数据均为教学合成数据。

![导入页，可导入分类成果、选择 GEE 在线分类或体验模拟示例](docs/readme/start.png)

### 在地图上找到发生变化的地块

选择「转移图谱」，将时间轴设为 **2000—2025 年**，统计范围选「全研究区」。右侧显示共有 **1,824.66 公顷**发生变化，占两期共同有效面积的 **25.34%**。点击「耕地 → 不透水面」即可高亮其中的 **543.24 公顷**。

![河湾平原模拟示例的转移图谱，左侧为变化分布，右侧为面积和主要转移方向](docs/readme/transfer.png)

### 用六张图查看地类流向和面积变化

点击顶部「图表总览」。上排的桑基图、热力图和弦图展示发生变化的像元从哪里转出、转到哪里。下排左图比较两年的土地利用结构，中图列出各地类的转入、转出和净变化，右图展示耕地面积随时间的变化。

![六图总览，展示转移桑基图、转移矩阵热力图、地类转移弦图、土地利用结构、地类转入与转出及耕地面积时序](docs/readme/charts.png)

所选时段包含三期及以上数据时，右下图默认显示「面积时序」，可同时对比最多四类。图中耕地面积从 **3,981.15 公顷**降至 **3,168.09 公顷**。时序使用各期共同有效的像元，横轴按实际年份间隔绘制。两期转移分析只要求首末期均有效。

<details>
<summary>查看转移排名，了解哪些方向贡献最大</summary>

点击右上角「转移排名」，再点击右下图放大。只选两期时，右下图直接显示排名。示例中面积最大的六个转移方向合计占全部变化面积的 **68.60%**，其中「耕地 → 不透水面」占 **29.77%**。

![放大的主要转移方向排名，列出前六个转移方向的贡献率和累计占比](docs/readme/ranking.png)

</details>

点击任意图表可放大，再次点击返回总览。在「导出成果」中选择「当前图表」可保存 PNG 或 SVG。选择「一键导出科研成果包」可同时保存地图、图表、Excel、CSV、GeoTIFF 和分析参数。所选时段有三期及以上数据且存在各期共同有效像元时，成果包还包含时序图、排名图和面积时序表。缩放地图或高亮地类不会改变统计范围。

## 使用自己的数据

| 已有数据 | 操作入口 | 准备工作 |
| --- | --- | --- |
| 多期土地利用分类图 | [导入分类成果](docs/分析手册.md#通用-geotiff-快速使用) | 至少两期单波段整数 GeoTIFF，统一投影、范围、分辨率、网格和地类含义。 |
| CLCD 年度土地覆盖图 | [CLCD 年度分类图](docs/分析手册.md#clcd-大范围图谱) | 准备原生 Albers 投影、30 米分辨率的同网格切片。 |
| 本机多波段遥感影像 | [影像监督分类](docs/分析手册.md#影像监督分类) | 先完成校正、配准和裁剪，逐年标注训练与验证样本。 |
| 需要在线获取的遥感影像 | [GEE 在线分类](docs/GEE使用说明.md#以无棣县为例) | 使用已开通 Google Earth Engine 的项目，选定研究区和影像，分类完成后回到本机分析。 |
| 之前保存的项目 | [打开项目](docs/分析手册.md#项目和本地数据) | 选择 `.atlas` 文件，恢复影像、分类字典和项目设置。 |

公开发行包不含研究栅格、行政区边界、真实样本或个人授权。导入已有分类成果和使用模拟示例都无需 Google 账号。鲁北滨海平原默认样区、莱芜区与钢城区课堂影像需[单独配置本机数据](docs/GEE使用说明.md#本机数据配置)。

## 分析功能

| 想了解的问题 | 使用的功能 |
| --- | --- |
| 各地类占多少面积？ | **地类现状**按年份统计面积和占比，可切换公顷与平方千米。 |
| 耕地从哪里增加，又向哪里转出？ | **转移矩阵**按行读取初期地类，按列读取末期地类。**涨落势图谱**分别标出新增和减少的位置。 |
| 首末两年地类相同，中间发生过变化吗？ | **三期模式**用 ABA 标记中途变化后恢复的像元。**连续过程**统计全部入选年份的变化次数和完整路径。 |
| 各分区的变化有何差异？ | **分区统计**支持导入 GeoJSON 边界，按分区比较面积和变化强度。 |
| 如何复核分析结果？ | **计算说明**列出年份、有效像元和面积换算。**CLCD 对照**可比较两套分类图，研究精度仍需独立样本检验。 |

[数据要求](docs/分析手册.md#通用导入的数据要求) · [计算口径](docs/分析手册.md#分析口径) · [研究工具](docs/分析手册.md#研究工具) · [栅格编码](docs/分析手册.md#geotiff-编码)

## 技术架构

<details>
<summary>查看数据处理流程与科研成果包内容</summary>

[![从数据准备、影像分类到变化分析和制图导出的流程，以及科研成果包所含文件](docs/readme/landatlas.svg)](https://github.com/yuanzhibx/LandAtlas/releases/tag/v3.6.0)

</details>

| 组件 | 技术 | 负责的工作 |
| --- | --- | --- |
| 浏览器 | Vue 3、Vite、OpenLayers | 地图交互、时间轴、影像预览和样本标注 |
| 本地栅格分析 | GeoTIFF.js、Proj4js | 读取栅格、处理坐标、统计地类转移和多期变化 |
| 本机服务 | Python 3.12、FastAPI、Rasterio、NumPy | 提供本地页面、处理空间数据、管理分类任务 |
| 可选服务 | Google Earth Engine、GeoServer | [云端影像分类](docs/GEE使用说明.md#google-授权)和[本机 WMS 地图发布](docs/GEE使用说明.md#用-geoserver-查看分类成果) |

## 开发与构建

以下步骤适用于克隆仓库或下载 Source code 的用户。准备 Python 3.12 和 Node.js 20.19+（20.x）或 22.12+，在项目根目录执行以下命令。

```bash
python3.12 -m venv .venv
.venv/bin/python -m pip install -r backend/requirements.txt -r backend/requirements-test.txt
.venv/bin/python -m pytest -q backend
(cd frontend && npm ci && npm test && npm run build)
.venv/bin/python -m backend.app
```

在浏览器中打开 [127.0.0.1:6657](http://127.0.0.1:6657/)。更改 Vue 代码后重新构建并刷新。单独运行 Vite 时仅供前端开发，不会连接 GEE 服务。构建目录为 `frontend/dist-v3/`，不修改 `frontend/dist/` 下的旧版文件。本地研究数据、研究结果、凭据和任务缓存不进入构建。V3 无需运行历史单文件构建脚本。

### macOS 本地启动入口

使用 Homebrew 安装 Node.js 22 时，可先执行 `export PATH="/opt/homebrew/opt/node@22/bin:$PATH"`。在 VS Code 中打开 `run.py`，点击右上角「运行 Python 文件」，或直接双击 `start-landatlas.command`。

通过 VS Code 启动时，页面就绪后会自动打开默认浏览器。如果本机服务已经启动，脚本会复用它。请回到最初启动服务的终端按 `Control+C` 停止。

在项目根目录运行 `python3 run.py --cover` 打开[封面](http://127.0.0.1:6657/#home)，也可以直达[分析页](http://127.0.0.1:6657/)。封面、分析页和接口共用一个本机服务，Uvicorn 固定监听 `127.0.0.1:6657`。各启动入口统一读取 [backend/port.txt](backend/port.txt)。点击左上角图标或 LandAtlas 文字返回封面，再点「进入系统」可继续当前分析。刷新页面前请先保存需要保留的项目。

## 文档与反馈

- [使用指南](docs/GEE使用说明.md)涵盖系统启动、Google 授权、本机数据配置和分类操作。
- [分析手册](docs/分析手册.md)收录各类数据要求、统计公式、导出编码和历史版本说明。
- [全部发行版](https://github.com/yuanzhibx/LandAtlas/releases)提供历史下载。遇到问题可在 [Issues](https://github.com/yuanzhibx/LandAtlas/issues) 提交版本号、操作步骤和脱敏截图。请勿附上授权凭据、私人样本或完整研究项目。

## 许可证

当前仓库尚未声明项目许可证。
