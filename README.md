# 山东省耕地土壤盐渍化时空变化可视化系统

《软件开发与应用》课程项目。系统以山东省为范围，展示 2015–2024 年的耕地盐渍化分布和年际变化，并提供春季植被绿度图层供对照。默认打开 2024 年。 [在线地图](https://yuanzhibx.github.io/soil/) · [本地全栈版](http://127.0.0.1:5173/)

## 输入

| 内容 | 数据与处理 |
| --- | --- |
| 山东省界 | 从 geoBoundaries China ADM1 的省级边界中提取 Shandong Province 要素。项目使用提交 `9469f09` 的简化几何，保存为 `data/shandong/shandong.geojson`，用于显示省界和限定统计范围。 [geoBoundaries 数据入口](https://www.geoboundaries.org/api/current/gbOpen/CHN/ADM1/) |
| 山东 16 市边界 | 从 Cheng、Xiao、Wang 和 Hu 的 CTAmap v2.0 提取 2021 年 1 月 1 日的山东地级市边界（WGS84），保存为 `data/shandong/prefectures-2021.geojson`。十个年份共用这套边界。提取、显示简化及派生面积按 CC BY 4.0 署名。 [数据集](https://doi.org/10.5281/zenodo.22179207) · [版本说明](https://www.shengshixian.com/pages/d35ae5/) · [许可](https://creativecommons.org/licenses/by/4.0/) |
| 地表底图与耕地面积 | 使用基于 Sentinel-1/2 的 ESA WorldCover 2021 v200 制作地表底图。取原产品 8 倍降采样层级（2.4 弧秒，山东约 60–74 m）的类别 40 作为耕地。 [数据集](https://doi.org/10.5281/zenodo.7254221) · [产品文档](https://esa-worldcover.org/en/data-access) |
| 年度盐渍化 | 使用 Wang 等的全球土壤盐渍化年度产品 v2.0，取 2015–2024 年、原始 30 弧秒（标称约 1 km）的 ECe 栅格。ECe 是饱和土浆浸出液电导率，这里采用公开产品中基于遥感等变量得到的估计值。 [数据集](https://doi.org/10.5281/zenodo.16430116) · [产品论文](https://www.sciencedirect.com/science/article/pii/S0034425725003955) |
| 春季卫星观测 | 使用 NASA Terra/MODIS MOD09A1.061 地表反射率产品的红光、近红外、地表状态和波段质量数据，原始分辨率标称 500 m，用于计算 NDVI。 [NASA 产品与引用](https://doi.org/10.5067/MODIS/MOD09A1.061) · [数据服务](https://planetarycomputer.microsoft.com/dataset/modis-09A1-061) |

Wang 等和 ESA WorldCover 数据为 CC BY 4.0。© ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium.

## 输出

- 可交互的地表底图、10 年盐渍化专题地图、任意两年等级变化图和 10 个春季 NDVI 图层。
- 当前地图视野内的耕地总面积、各等级面积和占比，重置视野后显示全省统计。
- 地图以随项目提供的 Natural Earth 1:10m 区域底图显示海岸和邻省，山东地表影像按研究区省界裁切。点选耕地可查看当前图层的 ECe 与等级、两年等级对照或 NDVI 分档与观测日期，也可展开十年 ECe 曲线。「定位东营示例」可直接打开一个可核对的位置。
- 「年际变化」可筛选具体等级组合，例如「微度 → 无盐渍化」。在「统计范围」中选一个地市，可查看该市的等级、变化或 NDVI 面积和占比。
- 「地图分析 → 地市趋势」按选定等级绘制全市十年耕地面积占比。「面积统计 → 导出当前统计 CSV」保存当前图层、范围、年份、分母与各类别面积。
- 本地全栈版支持从网格详情进入该年记录维护，以及从管理表定位网格；可隐藏该年等级并恢复原值。公开查询版提供交互地图和已发布的统计快照。
- 数据处理产物包括数据库初始化 SQL、NDVI GeoTIFF、地表底图、耕地覆盖和面积权重文件，以及用于网页的年度与对比快照。

## 技术

| 层级 | 技术与版本 | 用途 |
| --- | --- | --- |
| 前端 | Vue **3.5.45**、OpenLayers **10.11.0**、Vite **7.3.8**、Canvas | Vue 管理年份和图层状态。OpenLayers 负责图层显示、缩放和平移。前端用 Canvas 绘制快照专题层。 |
| 地图服务 | GeoServer **3.0.2**、WMS | 本地发布山东省界、地表底图和年度专题图层，按请求范围返回地图图像。 |
| 后端与数据库 | Java **17**、Spring Boot **4.0.6**、Maven **3.9.12**、MySQL **8.3.0**（本机） | 提供年度查询、年际对比和人工记录维护。数据库要求 MySQL **8.0.16** 或以上。 |
| 遥感处理 | Python **3.14.3**、GDAL **3.12.2**、NumPy **2.4.2**（本机数据处理环境） | 对齐栅格、提取耕地、计算面积与 NDVI、生成图层和初始数据。 |
| 在线发布 | GitHub Actions、GitHub Pages | 构建并部署 `/soil/`，浏览器读取随站点发布的静态图层和快照。 |

## 模块

| 模块 | 实现位置 | 处理内容 |
| --- | --- | --- |
| 遥感预处理 | `scripts/prepare_remote_data.py`、`scripts/prepare_modis.py` | 裁切省域数据，统一到 ECe 网格，生成盐渍化等级、耕地面积、地表底图及春季 NDVI。 |
| WMS 图层发布 | `scripts/publish_geoserver.py` | 把省界、底图、10 个 ECe 图层与 10 个 NDVI 图层发布到本地 GeoServer。 |
| 查询与人工维护 | `backend/`、`database/` | 管理空间网格、原始 ECe 记录和人工维护状态，生成年度与年际查询结果。 |
| 地图与视野统计 | `frontend/src/ParcelMap.vue`、`frontend/src/croplandDetail.js`、`frontend/src/viewportStats.js` | 显示和切换图层。放大后按 WorldCover 耕地像元绘制专题边界，并按可见耕地重新计算面积。 |
| 网格曲线与分市分析 | `frontend/src/CellHistory.vue`、`scripts/prepare_cities.py` | 点选时按需读取该网格所在行带的十年记录。按像元计算每个网格分给各市的耕地面积，支持跨界网格。 |
| 静态快照导出 | `scripts/export_pages.py` | 导出 10 份年度快照、100 份含具体等级组合的对比快照和 35 份网格历史，供 GitHub Pages 使用。 |

## 规则

1. **盐渍化分级**。将 ECe 栅格原始值乘以 0.001 换算为 dS/m。按阈值划分为无盐渍化（< 2）、微度（[2, 4)）、轻度（[4, 8)）、中度（[8, 16)）和重度（≥ 16）。例如原值 3200 换算为 3.2 dS/m，归为微度。源栅格的 NoData 显示为「暂无数据」。 [USDA NRCS Soil Survey Manual 表 3-17](https://www.nrcs.usda.gov/sites/default/files/2022-09/SSM-ch3.pdf)
2. **耕地面积分母**。各年份统一使用山东省界内的 2021 年固定耕地范围。等级占比等于视野内该等级的耕地面积除以视野内的耕地总面积，分母包含缺测的耕地。完整网格使用入库面积，视野切过的网格按其中落入视野的 WorldCover 耕地像元中心和等面积权重累计。视野内没有耕地时显示空状态。非零占比四舍五入后小于 0.1% 时显示「<0.1%」。
3. **局部地图显示**。放大后，浏览器按约 60–74 米的 WorldCover 耕地像元绘制当前视野内的专题边界。每个耕地像元按其中心归入约 1 千米的网格，再按当前图层的盐渍化等级、年际变化或 NDVI 分档着色。地图绘制与视野统计共用同一份耕地掩膜。
4. **年际对比**。在相同网格比较所选两年的等级，给出上升、下降或持平，任一年缺测则标为「无法比较」。专题颜色只叠加到耕地覆盖范围。
5. **春季 NDVI**。每年选取年积日 113–120 的 8 天合成数据，在通过质量筛选的原始像元上计算 `(近红外 − 红光) / (近红外 + 红光)`，再汇总到 ECe 网格。含耕地的网格须至少有 50% 面积具备合格观测才采用结果。NDVI 用来对照该时段的植被绿度，盐渍化分级采用 ECe。
6. **人工维护**。人工等级和隐藏状态独立保存。恢复原值时重新采用产品记录，原始缺测也可以恢复为缺测。
7. **网格十年曲线**。点击位置按 WorldCover 耕地像元中心映射到所属 ECe 网格。曲线单位为 dS/m，缺测或隐藏年份留空并断线。人工调整可改变显示等级，有原始读数时仍展示产品 ECe，仅补录等级的年份保留空读数。
8. **具体等级变化**。按基准年和当前年的有效等级筛选，两年均有等级才参与匹配。地图高亮所选组合，右侧同时列出匹配面积、其他可比较面积和无法比较面积，占比分母包含三者。全省 2015 → 2024 年「微度 → 无盐渍化」为 **3,651,701.56 公顷**。
9. **地市面积**。将全省基准耕地的每个 WorldCover 像元按中心落入的地市归属，用等面积权重累计至网格。选市后，分母锁定为省界和该市边界共同覆盖的基准耕地面积。16 市合计 **8,753,300.03 公顷**，另有 **156,526.92 公顷**位于项目省界内、CTAmap 市界外，仅计入全省。市界和省界来自两套独立边界数据。原始轮廓用于统计，网页描边做了简化。

## 当前进展

已覆盖 **206,049 个含耕地网格**。2015–2024 年共有 **1,884,788 条有效 ECe 记录**和 **175,702 个缺测的网格－年份组合**。这些数字采用本次导出的年度快照。

| 版本 | 已实现的功能和运行方式 |
| --- | --- |
| 本地全栈版 | 已接入 **OpenLayers + GeoServer WMS**，发布并验证 **22 个 WMS 图层**。概览通过 WMS 加载省界、底图和年度专题层，局部专题细节、年际变化和人工维护结果在浏览器中绘制。GeoServer 暂时不可用时显示本地备用图层。 |
| GitHub Pages 公开查询版 | 已采用 **OpenLayers**，提供十年地图、网格曲线、具体等级变化、春季 NDVI、视野及地市统计。浏览器读取发布时导出的静态图层和快照。实时 WMS 接入需要单独部署的公共 HTTPS GeoServer，记录维护在本地全栈版进行。 [在线地图](https://yuanzhibx.github.io/soil/) · [GitHub Pages 说明](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages) |

2026 年 11 月 27 日，局部耕地细节已更新至 OpenLayers 公开版。 [发布记录](https://github.com/yuanzhibx/yuanzhibx.github.io/actions/runs/46027764237)

### 本地运行环境

- Java JDK 17 或以上，使用随项目提供的 Maven Wrapper。
- Node.js 20.19 及以上的 20.x 版本，或 22.12 及以上。
- MySQL 8.0.16 或以上，含 `mysql` 命令行客户端。
- GeoServer 3.0.2，地图服务默认本机端口 8081。首次生成和发布图层需要 Python、NumPy 和 GDAL Python 绑定。
- 首次安装依赖需要联网。所需遥感数据已随项目提供，生成图层和演示均可在本机完成。

macOS 使用 Homebrew JDK 17 时，可在后端终端设置以下环境变量。UTF-8 区域设置便于 Maven 在中文路径下启动。

```bash
export JAVA_HOME="$(brew --prefix openjdk@17)/libexec/openjdk.jdk/Contents/Home"
export PATH="$JAVA_HOME/bin:$PATH"
export LC_ALL=en_US.UTF-8
```

### 1. 初始化 MySQL

从项目根目录执行。两个导入命令只用于首次安装。

```bash
mysql -u root -p < database/01-schema.sql
gzip -dc database/02-seed.sql.gz | mysql -u root -p
```

Windows 可先用 7-Zip 解压 `02-seed.sql.gz`，再从项目根目录进入 `mysql -u root -p`，依次执行 `source database/01-schema.sql` 和 `source database/02-seed.sql`。真实数据保存在 `salinity_shandong`。

以下 SQL 创建专用账号并授权。已有该账号时，只执行授权语句。

```sql
CREATE USER 'salinity_app'@'127.0.0.1' IDENTIFIED BY 'replace-with-your-password';
GRANT SELECT ON salinity_shandong.* TO 'salinity_app'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON salinity_shandong.record_override TO 'salinity_app'@'127.0.0.1';
```

### 2. 启动后端

```bash
cd backend
export DB_PASSWORD='replace-with-your-password'
./mvnw spring-boot:run
```

Windows PowerShell 可使用 `$env:DB_PASSWORD = 'replace-with-your-password'` 和 `.\mvnw.cmd spring-boot:run`。

| 环境变量 | 默认值 | 用途 |
| --- | --- | --- |
| `DB_HOST` | `127.0.0.1` | MySQL 主机 |
| `DB_PORT` | `3306` | MySQL 端口 |
| `DB_NAME` | `salinity_shandong` | 数据库 |
| `DB_USER` | `salinity_app` | 应用账号 |
| `DB_PASSWORD` | 空 | 应用账号密码 |
| `SERVER_PORT` | `8080` | 后端端口 |

当前 Mac 上的独立 MySQL 实例使用 33316 端口。后端启动环境保存在 `~/Library/Application Support/SalinityAtlas/backend.env`，可在本机后端终端执行 `source "$HOME/Library/Application Support/SalinityAtlas/backend.env"`。

### 3. 启动 GeoServer 并发布图层

下载并解压 [GeoServer 3.0.2 跨平台二进制包](https://geoserver.org/release/3.0.2/)。本机解压目录为 `~/Library/Application Support/SalinityAtlas/geoserver-3.0.2`，发布数据保存在同级的 `geoserver-data`。启动时把目录设为实际路径。

```bash
atlas_dir="$HOME/Library/Application Support/SalinityAtlas"
mkdir -p "$atlas_dir/geoserver-data"
cd "$atlas_dir/geoserver-3.0.2"
"$JAVA_HOME/bin/java" "-DGEOSERVER_DATA_DIR=$atlas_dir/geoserver-data" \
  -Dcom.sun.jndi.ldap.object.trustSerialData=false \
  -jar start.jar jetty.http.host=127.0.0.1 jetty.http.port=8081
```

首次部署或重新生成遥感数据后，在项目根目录执行发布脚本。设好 GeoServer 的 `GEOSERVER_PASSWORD` 环境变量，用户名用 `GEOSERVER_USER` 设置，默认是 `admin`。当前 Mac 的配置文件可用 `source "$HOME/Library/Application Support/SalinityAtlas/geoserver.env"` 加载，并使用已安装 GDAL 和 NumPy 的 `/opt/homebrew/bin/python3` 运行。

```bash
python3 scripts/publish_geoserver.py
```

脚本生成并发布 22 个图层，包括 1 个省界、1 个地表底图、10 个年度盐渍化图和 10 个 NDVI 图。可以用 [WMS 图层列表](http://127.0.0.1:8081/geoserver/salinity/wms?service=WMS&request=GetCapabilities) 核对。

### 4. 启动前端

```bash
cd frontend
npm ci
npm run dev
```

打开 [本地系统](http://127.0.0.1:5173/)。Vite 默认将 `/api` 转发到 8080，将 `/geoserver/salinity/wms` 转发到 8081。可用 `API_TARGET` 和 `GEOSERVER_TARGET` 配置两个服务地址。构建命令是后端目录中的 `./mvnw package` 和前端目录中的 `npm run build`。独立部署前端时，可使用同路径反向代理，或在构建时用 `VITE_WMS_URL` 指定 WMS 地址。

### 演示步骤

1. 在「盐渍化叠加」中选 2024 年并切换时间轴，地图和统计使用同一年度响应。选择「地表底图」可单独查看省界、水域和地名。
2. 在「年际变化」中选择任意基准年，滑块是当前年。蓝绿表示等级下降，红色表示上升，浅色表示不变，灰色表示无法比较。
3. 切换「卫星观测」查看当前年份 4 月下旬的植被绿度。保持同一年份和视野，点「盐渍化叠加」即可对照同位置的年度 ECe 分级。滚轮、加减按钮及拖动地图都会更新右侧面积占比。
4. 进入「数据管理」，使用网格编号前缀查找，或利用页码浏览。地图与管理页分别在地址中保存年份，选中的年份可在刷新或浏览器后退时恢复。
5. 选一条遥感记录，修改等级后保存，来源变为「人工维护」，原始 ECe 保留。选择「隐藏该年等级」后，地图显示「暂无数据」。使用「恢复原值」可重新采用遥感等级和 ECe。
6. 对原始缺测的位置可新增一个人工等级。恢复原值会回到原始空缺状态。
7. 点「定位东营示例」，展开「十年盐分曲线与逐年读数」。示例网格中心在东经 118.6042°、北纬 37.4042°，网格编号为 `S0631135832`。2023 年 ECe 为 **2.010 dS/m（微度）**，2024 年为 **1.985 dS/m（无盐渍化）**。点击表中年份可同步切换地图。也可以直接点选其他耕地，或让地图获得键盘焦点后按回车查询中心位置。
8. 点「重置地图视野」，在「年际变化」中选 2015 → 2024 和「微度 → 无盐渍化」。再依次在「统计范围」选择东营市、滨州市，两市符合条件的面积分别为 **122,323.29** 和 **297,484.99 公顷**。切回「随地图视野」可恢复平移和缩放联动。

### 数据库与接口

- `region_grid` 记录裁切范围所对应的网格尺寸和版本。每个网格用全球 ECe 的原始行列号生成唯一编号，形如 `S0623035786`。
- `spatial_unit` 保存地理网格及其估计耕地面积。`remote_record` 保存年度遥感等级和 ECe。`record_override` 保存人工等级或隐藏状态，人工维护账号仅可写这张表。
- `GET /api/years/{year}` 和 `GET /api/changes/{baseline}/{year}` 返回压缩的地图等级编码及同步生成的统计。
- 对比接口还返回同次数据库查询生成的 `transitionCodes`。按行存储，字符码减去字符 `0` 的码值即组合编号，1–25 依次代表五个基准等级与五个当前等级的组合。编号 0 表示没有可比较的组合。
- `GET /api/history/{band}` 按每 16 个网格行读取一个行带，编号为 0–34。每格连续保存 2015–2024 年的 ECe、有效等级和人工处理标记。公开版读取同一接口导出的压缩文件。
- `GET /api/records/{year}?page=1&prefix=S06` 分页读取管理记录。新增、修改、删除和恢复使用 `POST /api/records`、`PUT /api/records/{year}/{unitId}`、`DELETE /api/records/{year}/{unitId}` 和 `DELETE /api/records/{year}/{unitId}/override`。

### 复现数据处理

项目附带可离线重算的数据。`data/shandong/ece/` 保存山东外包矩形的十年盐分栅格，`cover/` 保存 6 张固定耕地底图输入，`shandong.geojson` 保存省界。`modis/` 下按年份保存红光、近红外、地表状态和波段质量 4 个原生投影窗口 GeoTIFF。`modis/sources.json` 记录每年观测起止日期、产品编号、波段下载地址及本地文件 SHA-256。`ndvi/` 保存可在 QGIS 打开的十年计算结果，每格存储 NDVI 或 NoData（−9999）。

在项目根目录运行下列命令即可校验输入或离线重建。需要 Python、NumPy 和带 Python 绑定的 GDAL（本机使用 GDAL 3.12）。

```bash
(cd data/shandong && shasum -a 256 -c SHA256SUMS)
python3 scripts/prepare_remote_data.py data/shandong/ece data/shandong/cover data/shandong/shandong.geojson
python3 scripts/prepare_cities.py
python3 scripts/prepare_modis.py
```

市界输入来自 CTAmap v2.0 文件 `T2021_prefecture.gpkg`，发布方给出的 MD5 为 `129fcf87e09163465773e0897d0fb8f8`。取 `code_1 = '370000'` 的 16 个要素，保留区划码和中文市名。项目随附提取后的文件，`prepare_cities.py` 可离线重建市界显示几何和面积权重。 [原始文件](https://zenodo.org/api/records/22179207/files/T2021_prefecture.gpkg/content)

**卫星观测的计算口径**。春季窗口固定为年积日 113–120，平年 4 月 23–30 日，闰年 4 月 22–29 日。每个 500 m 像元的具体观测日期可在窗口内不同。NDVI = (近红外 − 红光) / (近红外 + 红光)，两个波段反射率的共同缩放因子 0.0001 在比值中抵消。剔除云、云影、卷云、邻云、雪、火点、高气溶胶和质量不合格像元，并要求两个波段介于 0 与 1 且分母大于 0。计算原生像元 NDVI 的面积加权均值，网格内有效覆盖达到 50% 才采用结果。用 0.2、0.4、0.6 三个展示分界统计耕地面积。盐渍化等级继续使用年度 ECe 产品。春季 NDVI 表征这一时段的植被绿度，涉及植被、物候和管理条件，单靠它无法标定土壤含盐量。

需要重新获取卫星观测时执行 `python3 scripts/download_modis.py`。脚本读取 Microsoft Planetary Computer 目录、获取临时下载凭据，下载覆盖省界的 Terra 瓦片 h27v05 中所需像元块并保留原始网格、数值和质量位。已下载的数据可供后续离线计算。

如需从公开档案重新获取 ECe、耕地和省界，可用以下命令。

```bash
set -e
sd_input="$(mktemp -d)"
mkdir "$sd_input/ece" "$sd_input/cover"
export GDAL_DISABLE_READDIR_ON_OPEN=EMPTY_DIR
export GDAL_HTTP_TIMEOUT=45
export GDAL_HTTP_MAX_RETRY=3

for year in $(seq 2015 2024); do
  gdal_translate -projwin 114.5 38.65 123 34.1 \
    "/vsicurl/https://zenodo.org/records/16430116/files/ECe_${year}.tif?download=1" \
    "$sd_input/ece/ECe_${year}.tif"
done

for tile in N33E114 N33E117 N33E120 N36E114 N36E117 N36E120; do
  gdal_translate -ovr 2 -co COMPRESS=DEFLATE \
    "/vsicurl/https://esa-worldcover.s3.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_${tile}_Map.tif" \
    "$sd_input/cover/$tile.tif"
done

curl -fL 'https://media.githubusercontent.com/media/wmgeolab/geoBoundaries/9469f09/releaseData/gbOpen/CHN/ADM1/geoBoundaries-CHN-ADM1_simplified.geojson' \
  -o "$sd_input/provinces.geojson"
ogr2ogr -where "shapeName='Shandong Province'" -select shapeName \
  "$sd_input/shandong.geojson" "$sd_input/provinces.geojson"
python3 scripts/prepare_remote_data.py "$sd_input/ece" "$sd_input/cover" "$sd_input/shandong.geojson"
```

远程范围读取中断时，可先将相应原始 GeoTIFF 下载至本地，然后对本地文件执行同样的裁切或层级提取。图层及 SQL 从相同的输入生成，并用统一的网格版本关联。

### 更新 GitHub Pages

公开版默认使用站点内的静态图层和查询快照。若另有可从公网访问的 GeoServer HTTPS 服务，可在构建时用 `VITE_WMS_URL` 指定 WMS 地址。

需要更新公开数据时，先启动本地 MySQL 和 Spring Boot，在导出期间暂停编辑记录。使用 Node.js 22.12+ 和 Python 3，在前端目录执行以下命令。

```bash
cd frontend
npm run build:pages
```

将构建成功的 `dist-pages/` 内容同步到主站项目的 `public/soil/`，由主站的 GitHub Actions 检查并发布。后续本地修改要经过重新导出和发布才会在线上显示。
