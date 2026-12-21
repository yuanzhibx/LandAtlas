# LandAtlas V3.2.0 使用说明

## 启动与选择路线

从 [GitHub Releases](https://github.com/yuanzhibx/LandAtlas/releases/tag/v3.2.0) 下载 **LandAtlas-v3.2.0.zip**，解压至可写目录，安装 Python 3.12。首次需联网安装依赖。若下载 Source code 或克隆仓库，还需用 Node.js 和 npm 构建前端，详见 [README](../README.md#开发与构建)。

macOS 用户进入解压后的文件夹，双击 **启动LandAtlas.command**，打开 [LandAtlas](http://127.0.0.1:8765/)。服务只监听本机，保留启动窗口。按 Control+C 停止。若端口已占用，请先确认是否已有 LandAtlas 在运行。

如本机已配置鲁北滨海平原样区，打开页面后会直接显示转移图谱。点击右上角「导入数据」可选择以下路线。公开安装包不含研究影像和县界，首次打开会显示导入页。

更新时可将原来完整的 `frontend/src/land/sample.local/` 目录复制到新版的相同位置，保留 `region.json`、`boundary.geojson` 和各期 `CLCD_年份.tif`。重启本机服务后刷新页面即可。该目录仅供本机使用，无需重新构建前端。

* **导入分类成果** 可直接选通用 GeoTIFF，或勾选 CLCD 原生切片。点「打开项目」读取既有 .atlas。此路线与 Google 登录无关。
* **GEE 在线分类** 在同一个窗口中选择影像、标注、训练与验证。完成后直接进入图谱。
* **影像监督分类（本地兼容）** 保留旧的多波段本地训练、样本编辑与精度报告。

点击「体验模拟示例」可先熟悉图谱。演示数据为合成数据，仅用于功能验证。

### 手动启动发布包

在解压后的目录（能看到 backend 和 frontend）打开终端。以下命令用于包含 `frontend/dist-v3/index.html` 的发布包。前两条仅首次安装时需要。

macOS 或 Linux

```bash
python3.12 -m venv .venv
.venv/bin/python -m pip install -r backend/requirements.txt
.venv/bin/python -m backend.app
```

Windows PowerShell

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend/requirements.txt
.\.venv\Scripts\python.exe -m backend.app
```

看到启动提示后访问 [本机页面](http://127.0.0.1:8765/)。本版在 macOS 完成测试，Windows 和 Linux 的手动启动步骤未做实机验证。

当前交付为本机版。V2.1.0 线上站点和原有单文件版保持原状。

## Google 授权

1. 打开 GEE 工作区，填写有使用权限的 Google Cloud 项目 ID。请使用自己的已注册项目或已获授权的项目。项目需启用 Earth Engine API 并完成[用途注册](https://developers.google.com/earth-engine/guides/access)。
2. 按「Google 授权并连接」。在 Google 页面选择账号，同意官方 Earth Engine 认证器访问 Earth Engine 数据。授权页显示成功后回到软件，以「已连接」为准。已有本机凭据时点「连接测试」。程序会实际发起一个小计算验证权限。
3. 「切换账号」重新授权。「退出」清除当前 LandAtlas 的本机授权文件，不删除项目、任务、浏览器草稿或 Google 资产。如需撤销 Google 侧授权，请在 [Google 账号连接](https://myaccount.google.com/connections) 中管理。
4. 本地私有目录 `~/.landatlas/google` 用于授权，任务和分块保存在 `~/.landatlas/jobs`。勿分享这些目录。本机服务只适用于受信任的单用户电脑，不要转发端口。若遇授权过期，用切换账号重新登录。权限错误先查项目 ID 和资产共享权限，未启用时检查用途注册，网络异常或配额限制可稍后仅重试失败年份。

## 从无棣县小样区开始

1. 在「范围与影像」保留初始研究区，或绘制面、导入 WGS 84 经纬度面状 GeoJSON、填写有权访问的边界表资产。空白网格仅用于定位；预览后在影像上细化范围。输入米制投影 EPSG 和像元尺寸，核对四至、投影面积、列行数和估计传输量。本例使用 WGS 84 / UTM 50N，EPSG 32650，30 米。
2. 点击地图下方年份，分别设定日期（含首末日）、传感器、景级云量、合成方式和特征。演示取 2020-04-22 的 Landsat 8 和 2025-04-28 的 Landsat 9，单日，云量上限 100%，中位数合成。确认提交范围后，点「查询未完成年份」。每期可展开景号和日期。切换真彩色、近红外假彩色、有效观测次数、缺测分布检查云、覆盖及观测一致性。覆盖率是 GEE 掩膜的面积加权估计，与最终按像元中心计数存在差异。
3. 按年配置地类字典后，在地图点选或勾画样本。每个标注含年份、地类、用途、来源和地块编号。同一地块用同一编号，不可拆到不同集合。选中后可改属性、重新绘制或删除。跨年复制后逐项选中，对照该年影像确认，点「保存并复核」。点「导出样本」保存所有年份的 JSON。也可导入 FeatureCollection，每条 Point 或 Polygon 要素的 properties 含 year、code、role（train、valid 或 test）、parcel、source。须使用与字典匹配的编码，并逐个复核。
4. 「训练与检验」按年选随机森林、CART 或线性支持向量机。先运行训练和验证。矩阵行是真实参考标签，列是预测标签。逐类检查训练和参考像元数、生产者精度 PA、用户精度 UA，以及总体精度、Kappa。依据研究目标人工判断，有混淆时返回调整影像、特征或样本，仅重跑受影响年份。
5. 确认模型后再点「验证通过，运行独立测试」。训练、验证、测试均需要各类别有有效标注。没有测试样本时只出验证报告，不能完成正式交接。已使用测试集后再调参，必须更换测试地块。本机记录只能帮助识别已登记的重复地块，不能证明样本具备独立性与代表性。
6. 所有年份测试完成后，核对年份、编码和范围，点「确认分类结果并生成图谱」。程序按网格分块接收分类值，在本机封装并复核年度单波段 GeoTIFF，随后复用通用入口分析。状态列可取消或重试，正在处理的远端请求可能在返回后才停止。服务中断后重新启动并连接，恢复进度，重试失败年份。
7. 在「研究工具 → 项目」下载完整项目和参数，导出验证、测试精度表。分类图、字典、样本几何、来源、算法参数与报告包含在 .atlas 中，项目未加密，请审慎分享。断开互联网后，保留本机服务并用「打开项目」重开。备份草稿 JSON 可用于继续编辑；它不含分类栅格。可在原浏览器恢复最近的任务，也可导入草稿重新查询、训练。若已打开含云端记录的项目，进入「导入数据 → GEE 在线分类 → 载入当前项目参数与样本」，确认后可继续编辑。此操作不会自动向 GEE 提交项目。

## 用 GeoServer 查看分类成果

GEE 工作区使用 OpenLayers 做影像预览和样本标注，预览仍从 Earth Engine 按需请求。年度分类成果通过校验并生成图谱后，在「导出成果 → 分类成果地图」切换年份。第一次查看某年时，LandAtlas 将该年 TIFF 发布到本机 GeoServer 的 `landatlas` 工作区，用分类字典着色，并通过 WMS 显示。原始 GeoTIFF 仍用于面积、转移矩阵和其他统计。GeoServer 停止时，原图谱和离线导入仍可使用；移到其他电脑的 `.atlas` 也可直接做离线分析。

先启动本机 GeoServer，再配置下列环境变量。双击 macOS 启动脚本时可将这些配置放在 `~/.landatlas/geoserver.env`，或放在另行设置的 `LANDATLAS_HOME` 下。手动运行 Python 服务时，在同一终端设好环境变量。使用有图层发布权限的本机账号，并限制配置文件读取权限。

```bash
export LANDATLAS_GEOSERVER_URL=http://127.0.0.1:8081/geoserver
export LANDATLAS_GEOSERVER_USER='你的本机发布账号'
export LANDATLAS_GEOSERVER_PASSWORD='你的本机发布密码'
```

若本机 LandAtlas 的 8765 端口已有服务，可以设置 `LANDATLAS_PORT=8766` 后重新启动。

## 可选资产操作

- 已有 GEE 影像资产需已去云、已转换为地表反射率，波段名为 blue、green、red、nir、swir1、swir2。使用自有掩膜。没有采集时间时需要手工核对年份。
- 样本资产使用当前项目下的新路径，例如 `projects/自己的项目ID/assets/样本名称`（资产名建议只用英文和数字）。保存前确认全部年份样本、来源、用途和字典。刷新同步状态，完成后从同一路径读取。不会自动创建公开共享权限。
- 可选影像上传需要额外授权并使用已有、强制禁止公开且启用统一权限的私有 GCS 桶。不创建存储桶、不启用结算。已有存储服务可能产生费用。仅支持不超过 512 MiB、按上述顺序排列的六波段普通 GeoTIFF。确认后完整文件会先进入所选桶，再导入为 GEE 资产。暂存对象保留在显示的 URI，按自己的保留策略管理。不使用此功能也能完成公开影像流程。

## 技术口径

- [Landsat 5](https://developers.google.com/earth-engine/datasets/catalog/LANDSAT_LT05_C02_T1_L2) 和 [7](https://developers.google.com/earth-engine/datasets/catalog/LANDSAT_LE07_C02_T1_L2) 使用 SR_B1/2/3/4/5/7，[8](https://developers.google.com/earth-engine/datasets/catalog/LANDSAT_LC08_C02_T1_L2) 和 [9](https://developers.google.com/earth-engine/datasets/catalog/LANDSAT_LC09_C02_T1_L2) 使用 SR_B2/3/4/5/6/7。乘 0.0000275 后减 0.2，剔除 QA_PIXEL 位 0–5 标记及 QA_RADSAT 非零像元。
- [Sentinel-2 SR Harmonized](https://developers.google.com/earth-engine/datasets/catalog/COPERNICUS_S2_SR_HARMONIZED) 使用 B2/3/4/8/11/12，乘 0.0001，保留 SCL 4–7。SCL 7 为未分类，仍需检查残云。统一波段名不消除传感器间光谱、空间和物候差异。分辨率变化不增加原始细节。
- 以统一目标网格训练、分类及回传，像元原点按投影坐标整倍数对齐。有效编码 1–65535，模型内部 0 起编号显式映射到字典，输出 uint16，0 为缺测。裁剪时只保留中心位于研究区内的有效像元。单边不超过 10000、每期不超过 1600 万、多期不超过 9000 万像元。按 1024 × 1024 分块，单块最多 2 MiB 分类值。GEE [computePixels](https://developers.google.com/earth-engine/reference/rest/v1/projects.image/computePixels) 的单请求限制与本地解码限制独立。
- 本机工作区限制为 2–100 期、2–256 类、最多 4000 条样本记录、每期最多 1000 景候选。按年度串行执行，受 GEE 配额、交互计算时限和本机内存约束。大面、多顶点或重复训练成本较高，先在小范围验证。任务缓存会占用磁盘。
- 实现参考 [授权](https://developers.google.com/earth-engine/guides/auth)、[分类](https://developers.google.com/earth-engine/guides/classification)、[投影网格与导出](https://developers.google.com/earth-engine/guides/exporting_images) 和 [配额](https://developers.google.com/earth-engine/guides/usage)。
