# SalinityAtlas · V2.0 Alpha 1

本次预发布新增土地利用变化图谱，保留山东省耕地盐渍化地图与数据管理功能。Git 标签为 `v2.0.0-alpha.1`，前后端项目版本均为 `2.0.0-alpha.1`。

## 快速体验土地利用变化图谱

使用 Node.js 20.19+（20.x）或 22.12+，在项目根目录执行以下命令。

```bash
cd frontend
npm ci
node --test tests/land.test.js
npm run dev
```

打开 [本地土地图谱](http://127.0.0.1:5173/#land)。此模块在浏览器内计算，可以单独运行。GitHub 源码不包含本地研究样区、标注样本或论文。首次使用时请选择自己的数据。

1. **导入分类成果**。选择两期及以上的单波段整数 GeoTIFF，设置各期年份、类别名称、编码、颜色及栅格原值。相同地类的多个原值可合并。
2. **影像监督分类**。也可导入已预处理且波段一致的多期影像，分别选取训练点与验证点，按最小距离分类。训练点不计入验证精度。
3. **制图与分析**。切换地类现状、转移、涨势、落势，或选择三个年份识别变化模式。点击矩阵单元格定位地块，可导出 PNG 地图与 CSV 统计表。

各期需使用网格对齐、北向上、坐标单位为米的投影栅格。建议使用等面积投影。面积按像元在投影平面上的面积计算。两期转移仅计共同有效像元，行转移概率包含保持，转移贡献率仅以发生变化的面积为分母。三期模式要求三个时点均有效。刷新页面前请导出所需成果，当前版本不持久保存导入项目。

## 山东省耕地土壤盐渍化时空变化可视化系统

《软件开发与应用》课程项目。系统以山东省为范围，展示 2015–2024 年耕地盐渍化分布和年际变化。本地版以 2024 年春季 Landsat 8 真彩色影像为底图，提供山东省年度 ECe 分级、春季 NDVI 对照和东营 30 米级光谱盐分指数试点。默认打开 2024 年。 [本地全栈版](http://127.0.0.1:5173/) · [公开查询版](https://yuanzhibx.github.io/soil/)

## 输入

| 内容 | 数据与处理 |
| --- | --- |
| 山东省界 | 使用 Cheng、Xiao、Wang 和 Hu 的 CTAmap v2.0 省级数据，提取 2021 年 1 月 1 日的山东省（代码 `370000`，WGS84）。`data/shandong/shandong.geojson` 保留原始岸线细节和 31 个多边形组成部分，用于绘制、图层裁切和统计。 [数据集](https://doi.org/10.5281/zenodo.22179207) · [版本说明](https://www.shengshixian.com/pages/d35ae5/) · [许可](https://creativecommons.org/licenses/by/4.0/) |
| 山东 16 市边界 | 从 Cheng、Xiao、Wang 和 Hu 的 CTAmap v2.0 提取 2021 年 1 月 1 日的山东地级市边界（WGS84），保存为 `data/shandong/prefectures-2021.geojson`。十个年份共用这套边界。提取、显示简化及派生面积按 CC BY 4.0 署名。 [数据集](https://doi.org/10.5281/zenodo.22179207) · [版本说明](https://www.shengshixian.com/pages/d35ae5/) · [许可](https://creativecommons.org/licenses/by/4.0/) |
| Landsat 8 多光谱影像 | 使用 USGS Landsat 8 Collection 2 Level-2 Tier 1 地表反射率及像元质量、辐射饱和标记。山东省底图用 2024 年春季红、绿、蓝波段拼接。东营试点使用 2015–2024 年同季红、绿、蓝和近红外波段，生成同期真彩色并计算光谱盐分指数。 [产品说明](https://developers.google.com/earth-engine/datasets/catalog/LANDSAT_LC08_C02_T1_L2) |
| 耕地面积 | 使用基于 Sentinel-1/2 的 ESA WorldCover 2021 v200。取原产品 8 倍降采样层级（2.4 弧秒，山东约 60–74 m）的类别 40 作为耕地，同时用作备用地表底图。 [数据集](https://doi.org/10.5281/zenodo.7254221) · [产品文档](https://esa-worldcover.org/en/data-access) |
| 年度盐渍化 | 使用 Wang 等的全球土壤盐渍化年度产品 v2.0，取 2015–2024 年、原始 30 弧秒（标称约 1 km）的 ECe 栅格。ECe 是饱和土浆浸出液电导率，这里采用公开产品中基于遥感等变量得到的估计值。 [数据集](https://doi.org/10.5281/zenodo.16430116) · [产品论文](https://www.sciencedirect.com/science/article/pii/S0034425725003955) |
| 春季卫星观测 | 使用 NASA Terra/MODIS MOD09A1.061 地表反射率产品的红光、近红外、地表状态和波段质量数据，原始分辨率标称 500 m，用于计算 NDVI。 [NASA 产品与引用](https://doi.org/10.5067/MODIS/MOD09A1.061) · [数据服务](https://planetarycomputer.microsoft.com/dataset/modis-09A1-061) |

Wang 等和 ESA WorldCover 数据为 CC BY 4.0。© ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium.

## 输出

| 输出 | 内容 |
| --- | --- |
| 山东真彩色底图 | 2024 年春季 Landsat 8 影像，按山东省界裁切，可单独查看，也可作为各年度专题图的背景。 |
| 年度盐渍化图与年际变化图 | 10 年 ECe 等级图、任意两年等级变化、指定等级转移筛选和单网格十年 ECe 曲线。切年时保留上一帧，新图层加载后渐变，年份和统计随后同步更新。 |
| 春季 NDVI | 10 年 Terra/MODIS 植被绿度图，支持按年份和观测日期对照。 |
| 东营光谱盐分试点 | 2015–2024 年同期 Landsat 8 真彩色影像与 30 米级光谱盐分指数（SI）。可点选像元查看指数并查看所用影像日期。 |
| 面积查询、趋势与导出 | 支持全省、16 个地市及当前地图视野的耕地面积统计。可查看指定地市的十年等级面积占比，或将当前统计连同年份、范围和分母说明导出为 CSV。 |
| 记录维护与数据产物 | 本地全栈版支持按年份及网格编号查询、人工维护、隐藏和恢复记录，地图和管理页可相互定位。数据产物包括数据库初始化文件、NDVI GeoTIFF、Landsat 浏览影像、SI 像元值及静态查询快照。 |

## 技术

| 层级 | 技术与版本 | 用途 |
| --- | --- | --- |
| 前端 | Vue **3.5.45**、OpenLayers **10.11.0**、Vite **7.3.8**、Canvas | Vue 管理年份、图层与面板状态。OpenLayers 叠加 Landsat 影像、行政边界和专题层，Canvas 绘制局部专题并实现年份渐变。 |
| 地图服务 | GeoServer **3.0.2**、WMS | 本地发布山东省界、备用地表覆盖底图、年度 ECe 和 NDVI 图层。前端通过静态资源加载 Landsat 真彩色与东营 SI 试点。 |
| 后端与数据库 | Java **17**、Spring Boot **4.0.6**、Maven **3.9.12**、MySQL **8.3.0**（本机） | 提供年度查询、年际对比和人工记录维护。数据库要求 MySQL **8.0.16** 或以上。 |
| 遥感处理 | Python **3.14.3**、GDAL **3.12.2**、NumPy **2.4.2**（本机数据处理环境） | 通过 Planetary Computer 获取 Landsat 波段和质量标记，进行质量筛选、反射率换算与拼接，计算 SI、NDVI 和耕地面积并生成图层。 |
| 在线发布 | GitHub Actions、GitHub Pages | 构建并部署 `/soil/`，浏览器读取随站点发布的静态图层和快照。 |

## 模块

| 模块 | 实现位置 | 处理内容 |
| --- | --- | --- |
| 边界、耕地与 ECe 预处理 | `scripts/prepare_boundaries.py`、`scripts/prepare_remote_data.py`、`scripts/prepare_cities.py` | 统一省市边界，提取基准耕地，生成地市面积权重和年度 ECe 入库数据。 |
| Landsat 真彩色与东营试点 | `scripts/prepare_landsat.py`、`frontend/src/landsat.js` | 下载原始波段和 QA 标记，生成省域真彩色、东营逐年真彩色与 SI、像元读数及影像清单，在浏览器按年份读取。 |
| MODIS 春季观测 | `scripts/download_modis.py`、`scripts/prepare_modis.py` | 下载地表反射率和质量波段，计算春季 NDVI，并汇总到 ECe 网格。 |
| WMS 图层发布 | `scripts/publish_geoserver.py` | 将省界、备用地表覆盖底图、10 个 ECe 图层及 10 个 NDVI 图层发布到 GeoServer。 |
| 地图、年份切换与空间统计 | `frontend/src/ParcelMap.vue`、`frontend/src/thematicLayers.js`、`frontend/src/viewportStats.js` | 叠加影像及专题，管理切年渐变，并按视野或地市计算耕地面积。 |
| 查询、单网格历史与人工维护 | `backend/`、`database/`、`frontend/src/CellHistory.vue` | 提供年度查询、年际对比、历史读数和人工维护接口。 |
| 静态快照导出 | `scripts/export_pages.py` | 导出 10 份年度快照、100 份两年对比快照和 35 份网格历史。静态构建同时打包项目附带的 Landsat 影像和 SI 文件。 |

## 规则

1. **盐渍化分级**。将 ECe 栅格原始值乘以 0.001 换算为 dS/m。按阈值划分为无盐渍化（< 2）、微度（[2, 4)）、轻度（[4, 8)）、中度（[8, 16)）和重度（≥ 16）。例如原值 3200 换算为 3.2 dS/m，归为微度。源栅格的 NoData 显示为「暂无数据」。 [USDA NRCS Soil Survey Manual 表 3-17](https://www.nrcs.usda.gov/sites/default/files/2022-09/SSM-ch3.pdf)
2. **耕地面积分母**。各年份统一使用山东省界内的 2021 年固定耕地范围。等级占比等于视野内该等级的耕地面积除以视野内的耕地总面积，分母包含缺测的耕地。完整网格使用入库面积，视野切过的网格按其中落入视野的 WorldCover 耕地像元中心和等面积权重累计。视野内没有耕地时显示空状态。非零占比四舍五入后小于 0.1% 时显示「<0.1%」。
3. **局部地图显示**。放大后，浏览器按约 60–74 米的 WorldCover 耕地像元绘制当前视野内的专题边界。每个耕地像元按其中心归入约 1 千米的网格，再按当前图层的盐渍化等级、年际变化或 NDVI 分档着色。地图绘制与视野统计共用同一份耕地掩膜。
4. **年际对比**。在相同网格比较所选两年的等级，给出上升、下降或持平，任一年缺测则标为「无法比较」。专题颜色只叠加到耕地覆盖范围。
5. **春季 NDVI**。每年选取年积日 113–120 的 8 天合成数据，在通过质量筛选的原始像元上计算 `(近红外 − 红光) / (近红外 + 红光)`，再汇总到 ECe 网格。含耕地的网格须至少有 50% 面积具备合格观测才采用结果。NDVI 用来对照该时段的植被绿度，盐渍化分级采用 ECe。
6. **人工维护**。人工等级和隐藏状态独立保存。恢复原值时重新采用产品记录，原始缺测也可以恢复为缺测。
7. **网格十年曲线**。点击位置按 WorldCover 耕地像元中心映射到所属 ECe 网格。曲线单位为 dS/m，缺测或隐藏年份留空并断线。人工调整可改变显示等级，有原始读数时仍展示产品 ECe，仅补录等级的年份保留空读数。
8. **具体等级变化**。按基准年和当前年的有效等级筛选，两年均有等级才参与匹配。地图高亮所选组合，右侧同时列出匹配面积、其他可比较面积和无法比较面积，占比分母包含三者。全省 2015 → 2024 年「微度 → 无盐渍化」为 **3,903,991.43 公顷**。
9. **地市面积**。将全省基准耕地的每个 WorldCover 像元按中心落入的地市归属，用等面积权重累计至网格。选市后，分母锁定为省界和该市边界共同覆盖的基准耕地面积。省市界使用同一时期的 CTAmap 边界，16 市合计 **9,275,674.27 公顷**，与全省基准耕地面积一致。市界统计使用原始轮廓，地市描边为网页浏览做了简化。

### Landsat 影像与东营试点

「图层与范围」中的「Landsat 底图」显示山东全省的 2024 年真彩色影像。「东营 30 米试点」跳到东营示例区，使用当前年份的原始反射率波段，在同一网格上显示同期真彩色与光谱盐分指数。点选像元查看 SI，右侧可展开实际使用的场景日期。年度 ECe、分级和面积查询仍按原有产品口径运行。

- 山东概览使用 42 景 Landsat 8 影像，质量筛选后覆盖省界内约 99.37% 的浏览网格。试点范围为东经 118.49°–118.75°、北纬 37.30°–37.52°。Web Mercator 网格间距 38 米，在试点地面约为 30 米。耕地范围沿用 WorldCover 2021。
- 对 Collection 2 数字量化值应用 `DN × 0.0000275 − 0.2`。掩膜填充值、云、卷云、云影、雪和辐射饱和，并按季节窗口内的场景顺序逐像元填补。试点另外排除水面，限制 NDVI 在 −0.05 至 0.28，以减少植被覆盖影响。盐分指示 `SI = √(蓝光反射率 × 红光反射率)`，由未做真彩色显示拉伸的反射率计算。四档颜色表示固定指数区间。 [比例系数](https://developers.google.com/earth-engine/landsat_c1_to_c2#value_scaling) · [SI 公式](https://www.mdpi.com/2071-1050/13/2/822)
- 将试点 SI 按原 ECe 网格求均值，筛选至少有 40 个有效 SI 像元且 ECe 有值的网格。2024 年纳入 421 格，SI 与约 1 千米 ECe 产品的 Pearson 相关系数约 −0.14。该对照未支持将 SI 直接转换成盐分等级。指标的空间细节来自 30 米级反射率。评估地块尺度的盐分估算精度需要同期、同土层的地面 ECe 样点。

重新生成底图与指数需要 GDAL Python 绑定、NumPy 和可访问的 Planetary Computer。`frontend/public/landsat/` 内的 JSON 记录各年场景、坐标范围和有效像元数。缓存保留未经显示拉伸的原始波段和质量标记，仅用于数据处理。

```bash
landsat_cache="$(mktemp -d)"
python3 scripts/prepare_landsat.py province --cache "$landsat_cache"
python3 scripts/prepare_landsat.py pilot --cache "$landsat_cache"
```

## 当前进展

`shandong-30as-v2` 统计范围覆盖 **215,848 个含耕地网格**。2015–2024 年共有 **1,964,665 条有效 ECe 记录**和 **193,815 个缺测的网格－年份组合**。Landsat 省域底图使用 42 景影像，东营 SI 试点已生成 10 年数据，2024 年有 **90,901 个**符合质量与低植被条件的耕地像元。

| 版本 | 当前状态 |
| --- | --- |
| 本地全栈版 | 已实现 CTAmap 省界、深蓝主题、切年渐变、Landsat 真彩色底图和东营 SI 试点。年度 ECe、春季 NDVI 和记录维护继续使用原有数据及接口。 |
| 最新静态预览 | 已构建并验证 Landsat 底图、东营试点和跨年查询。浏览器从静态资源读取影像、指数和 ECe 快照。 |
| GitHub Pages 公开查询版 | `/soil/` 仍为此前部署的静态版。公开站点与源码版本分开发布。 [公开查询入口](https://yuanzhibx.github.io/soil/) |

### 本地运行环境

- Java JDK 17 或以上，使用随项目提供的 Maven Wrapper。
- Node.js 20.19 及以上的 20.x 版本，或 22.12 及以上。
- MySQL 8.0.16 或以上，含 `mysql` 命令行客户端。
- GeoServer 3.0.2，地图服务默认本机端口 8081。首次生成和发布图层需要 Python、NumPy 和 GDAL Python 绑定。
- 首次安装依赖需要联网。日常演示使用项目附带的影像及快照。重新下载 Landsat 或 MODIS 波段需要联网。

macOS 使用 Homebrew JDK 17 时，可在后端终端设置以下环境变量。UTF-8 区域设置便于 Maven 在中文路径下启动。

```bash
export JAVA_HOME="$(brew --prefix openjdk@17)/libexec/openjdk.jdk/Contents/Home"
export PATH="$JAVA_HOME/bin:$PATH"
export LC_ALL=en_US.UTF-8
```

### 1. 初始化 MySQL

从项目根目录执行。两个导入命令只用于初始化新版数据库。已有旧版 `salinity_shandong` 的本机仍可保存旧数据，运行新版时设置 `DB_NAME=salinity_shandong_v2`。旧库如有人工修订，可按保留的网格编号和年份迁入 `record_override`，并单独检查省界调整后已不属于山东基准耕地的网格。

```bash
mysql -u root -p < database/01-schema.sql
gzip -dc database/02-seed.sql.gz | mysql -u root -p
```

Windows 可先用 7-Zip 解压 `02-seed.sql.gz`，再从项目根目录进入 `mysql -u root -p`，依次执行 `source database/01-schema.sql` 和 `source database/02-seed.sql`。真实数据保存在 `salinity_shandong_v2`。

以下 SQL 创建专用账号并授权。已有该账号时，只执行授权语句。

```sql
CREATE USER 'salinity_app'@'127.0.0.1' IDENTIFIED BY 'replace-with-your-password';
GRANT SELECT ON salinity_shandong_v2.* TO 'salinity_app'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON salinity_shandong_v2.record_override TO 'salinity_app'@'127.0.0.1';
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
| `DB_NAME` | `salinity_shandong_v2` | 数据库 |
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

脚本向 `salinity_v2` 工作区生成并发布 22 个图层，包括 1 个省界、1 个地表底图、10 个年度盐渍化图和 10 个 NDVI 图。可以用 [WMS 图层列表](http://127.0.0.1:8081/geoserver/salinity_v2/wms?service=WMS&request=GetCapabilities) 核对。

### 4. 启动前端

```bash
cd frontend
npm ci
npm run dev
```

打开 [本地系统](http://127.0.0.1:5173/)。Vite 默认将 `/api` 转发到 8080，将 `/geoserver/salinity_v2/wms` 转发到 8081。可用 `API_TARGET` 和 `GEOSERVER_TARGET` 配置两个服务地址。构建命令是后端目录中的 `./mvnw package` 和前端目录中的 `npm run build`。独立部署前端时，可使用同路径反向代理，或在构建时用 `VITE_WMS_URL` 指定 WMS 地址。

### 演示步骤

1. 在「盐渍化叠加」中选 2024 年并切换时间轴，地图和统计使用同一年度响应。选择「Landsat 底图」可单独查看真彩色影像、省界和地名。
2. 在「年际变化」中选择任意基准年，滑块是当前年。蓝绿表示等级下降，红色表示上升，浅色表示不变，灰色表示无法比较。
3. 切换「卫星观测」查看当前年份 4 月下旬的植被绿度。保持同一年份和视野，点「盐渍化叠加」即可对照同位置的年度 ECe 分级。滚轮、加减按钮及拖动地图都会更新右侧面积占比。
4. 进入「数据管理」，使用网格编号前缀查找，或利用页码浏览。地图与管理页分别在地址中保存年份，选中的年份可在刷新或浏览器后退时恢复。
5. 选一条遥感记录，修改等级后保存，来源变为「人工维护」，原始 ECe 保留。选择「隐藏该年等级」后，地图显示「暂无数据」。使用「恢复原值」可重新采用遥感等级和 ECe。
6. 对原始缺测的位置可新增一个人工等级。恢复原值会回到原始空缺状态。
7. 点「定位东营示例」，展开「十年盐分曲线与逐年读数」。示例网格中心在东经 118.6042°、北纬 37.4042°，网格编号为 `S0631135832`。2023 年 ECe 为 **2.010 dS/m（微度）**，2024 年为 **1.985 dS/m（无盐渍化）**。点击表中年份可同步切换地图。也可以直接点选其他耕地，或让地图获得键盘焦点后按回车查询中心位置。
8. 点「重置地图视野」，在「年际变化」中选 2015 → 2024 和「微度 → 无盐渍化」。再依次在「统计范围」选择东营市、滨州市，两市符合条件的面积分别为 **125,692.46** 和 **298,349.45 公顷**。切回「随地图视野」可恢复平移和缩放联动。
9. 在「图层与范围」中点「东营 30 米试点」，可点选指数像元、核对场景日期，并用时间轴对照不同年份。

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

省界输入来自 CTAmap v2.0 的 `T2021_province.gpkg`，发布方给出的 MD5 为 `ad44a165377eb303d742ac9e23fc17a2`。`prepare_boundaries.py` 从中提取山东省界，并替换区域底图中的河北、河南、安徽、江苏边界。 [原始省级文件](https://zenodo.org/api/records/22179207/files/T2021_province.gpkg/content)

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

curl -fL 'https://zenodo.org/api/records/22179207/files/T2021_province.gpkg/content' \
  -o "$sd_input/T2021_province.gpkg"
python3 scripts/prepare_boundaries.py "$sd_input/T2021_province.gpkg"
python3 scripts/prepare_remote_data.py "$sd_input/ece" "$sd_input/cover" data/shandong/shandong.geojson
python3 scripts/prepare_cities.py
python3 scripts/download_modis.py
python3 scripts/prepare_modis.py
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
