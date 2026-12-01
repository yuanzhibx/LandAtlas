#!/usr/bin/env python3
"""从山东省界、年度 ECe 和 WorldCover 生成离线地图及压缩数据库脚本。"""

import argparse
import gzip
import io
import json
import math
from pathlib import Path

import numpy as np
from osgeo import gdal, ogr, osr


YEARS = range(2015, 2025)
BOUNDS = (114.5, 34.1, 123.0, 38.65)
STEP = 1 / 120
COLS = round((BOUNDS[2] - BOUNDS[0]) / STEP)
ROWS = round((BOUNDS[3] - BOUNDS[1]) / STEP)
GRID_KEY = "shandong-30as-v1"
THRESHOLDS = (2000, 4000, 8000, 16000)
COVER_TILES = ("N33E114", "N33E117", "N33E120", "N36E114", "N36E117", "N36E120")
VISUAL_SUBCELLS = 4
LAND_COVER_PALETTE = {
    10: (168, 192, 162), 20: (194, 205, 175), 30: (210, 223, 184),
    40: (237, 233, 204), 50: (203, 185, 169), 60: (225, 217, 196),
    70: (249, 248, 243), 80: (165, 205, 226), 90: (179, 214, 196),
    95: (180, 205, 186), 100: (201, 211, 184),
}


def geographic_grid(dataset):
    crs = dataset.GetSpatialRef()
    gt = dataset.GetGeoTransform()
    if not crs or crs.GetAuthorityCode(None) != "4326" or gt[1] <= 0 or gt[5] >= 0 or gt[2] or gt[4]:
        raise ValueError("输入栅格须为 EPSG:4326 北向规则网格")
    return gt


def raster_like(dataset, data_type=gdal.GDT_Byte):
    raster = gdal.GetDriverByName("MEM").Create("", dataset.RasterXSize, dataset.RasterYSize, 1, data_type)
    raster.SetGeoTransform(dataset.GetGeoTransform())
    raster.SetProjection(dataset.GetProjection())
    return raster


def cropland_in_province(mosaic, province, viewport_path):
    west, south, east, north = BOUNDS
    cover = gdal.Translate("", mosaic, format="VRT", projWin=(west, north, east, south))
    inside = raster_like(cover)
    gdal.RasterizeLayer(inside, [1], province.GetLayer(0), burn_values=[1])

    # 将 WorldCover 像元中心分配到 ECe 网格，按 WGS84 等面积投影换算公顷。
    wx, dx, _, wy, _, dy = geographic_grid(cover)
    nx, ny = cover.RasterXSize, cover.RasterYSize
    geographic = osr.SpatialReference()
    geographic.ImportFromEPSG(4326)
    geographic.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    equal_area = osr.SpatialReference()
    equal_area.ImportFromEPSG(6933)
    project = osr.CoordinateTransformation(geographic, equal_area)
    yy = wy + np.arange(ny + 1) * dy
    projected = np.asarray(project.TransformPoints([(wx, lat) for lat in yy]))
    distance = project.TransformPoint(wx + dx, wy)[0] - projected[0, 0]
    row_area_ha = -np.diff(projected[:, 1]) * distance / 10_000

    vw, vh = COLS * VISUAL_SUBCELLS, ROWS * VISUAL_SUBCELLS
    xs = np.floor((wx + (np.arange(nx) + .5) * dx - west) / STEP * VISUAL_SUBCELLS).astype(int)
    ys = np.floor((north - (wy + (np.arange(ny) + .5) * dy)) / STEP * VISUAL_SUBCELLS).astype(int)
    areas = np.zeros(ROWS * COLS, dtype=float)
    positives = np.zeros(vh * vw, dtype=np.uint16)
    packed = np.empty((ny, (nx + 7) // 8), dtype=np.uint8)
    for start in range(0, ny, 250):
        count = min(250, ny - start)
        classified = cover.ReadAsArray(0, start, nx, count)
        province_pixels = inside.ReadAsArray(0, start, nx, count)
        crop = (classified == 40) & (province_pixels == 1)
        packed[start:start + count] = np.packbits(crop, axis=1, bitorder="little")
        rows, cols = np.nonzero(crop)
        rows += start
        ry, cx = ys[rows], xs[cols]
        valid = (ry >= 0) & (ry < vh) & (cx >= 0) & (cx < vw)
        ry, cx, rows = ry[valid], cx[valid], rows[valid]
        grid_indexes = (ry // VISUAL_SUBCELLS) * COLS + cx // VISUAL_SUBCELLS
        areas += np.bincount(grid_indexes, weights=row_area_ha[rows], minlength=areas.size)
        np.add.at(positives, ry * vw + cx, 1)
    nominal_counts = (STEP / VISUAL_SUBCELLS / dx) * (STEP / VISUAL_SUBCELLS / abs(dy))
    coverage = np.minimum(1.0, positives.reshape(vh, vw) / nominal_counts)
    areas = np.round(areas.reshape(ROWS, COLS), 4)
    # 完整网格与数据库共用面积，视窗边缘按原耕地像元中心和等面积权重累计。
    metadata = dict(gridKey=GRID_KEY, columns=COLS, rows=ROWS, x=wx, y=wy, dx=dx, dy=dy,
                    width=nx, height=ny, rowBytes=packed.shape[1], rowHa=row_area_ha.tolist(),
                    colStarts=np.searchsorted(xs // VISUAL_SUBCELLS, np.arange(COLS + 1)).tolist(),
                    rowStarts=np.searchsorted(ys // VISUAL_SUBCELLS, np.arange(ROWS + 1)).tolist())
    header = json.dumps(metadata, separators=(",", ":")).encode()
    header += b" " * (-len(header) % 4)
    viewport_path.parent.mkdir(parents=True, exist_ok=True)
    with viewport_path.open("wb") as target, gzip.GzipFile(filename="", fileobj=target, mode="wb", mtime=0) as out:
        out.write(len(header).to_bytes(4, "little"))
        out.write(header)
        out.write(np.rint(areas * 10000).astype("<u4").tobytes())
        out.write(packed.tobytes())
    return areas, coverage


def write_map(mosaic, coverage, areas, province, assets):
    west, south, east, north = BOUNDS
    width = 3072
    mercator = lambda lat: math.log(math.tan(math.pi / 4 + math.radians(lat) / 2))
    ymax, ymin = mercator(north), mercator(south)
    height = round(width * (ymax - ymin) / math.radians(east - west))
    display = dict(format="MEM", dstSRS="EPSG:3857", outputBounds=BOUNDS,
                   outputBoundsSRS="EPSG:4326", width=width, height=height)

    land = gdal.Warp("", mosaic, resampleAlg="mode", **display).ReadAsArray()
    # 底图仍保留省外的空间背景，盐渍化只在省界内的耕地着色。
    palette = np.full((256, 3), LAND_COVER_PALETTE[80], dtype=np.uint8)
    for code, color in LAND_COVER_PALETTE.items():
        palette[code] = color
    rgb = gdal.GetDriverByName("MEM").Create("", width, height, 3, gdal.GDT_Byte)
    for index in range(3):
        rgb.GetRasterBand(index + 1).WriteArray(palette[land, index])

    coverage_layer = gdal.GetDriverByName("MEM").Create("", coverage.shape[1], coverage.shape[0], 1, gdal.GDT_Float32)
    coverage_layer.SetGeoTransform((west, STEP / VISUAL_SUBCELLS, 0, north, 0, -STEP / VISUAL_SUBCELLS))
    coverage_layer.SetProjection("EPSG:4326")
    coverage_layer.GetRasterBand(1).WriteArray(coverage)
    visual = gdal.Warp("", coverage_layer, resampleAlg="max", **display).ReadAsArray()
    alpha = np.where(visual > 0, 44 + 211 * visual, 0).astype(np.uint8)
    # 使用与网页一致的网格边缘取整，保留缩略图下小斑块的最低可见性。
    xedges = np.floor(np.arange(COLS + 1) * width / COLS + .5).astype(int)
    yedges = np.array([math.floor((ymax - mercator(north - r * STEP)) / (ymax - ymin) * height + .5)
                       for r in range(ROWS + 1)])
    adjusted = 0
    for row, col in zip(*np.nonzero(areas)):
        cell = alpha[yedges[row]:yedges[row + 1], xedges[col]:xedges[col + 1]]
        if not cell.any():
            block = coverage[row*VISUAL_SUBCELLS:(row+1)*VISUAL_SUBCELLS,
                             col*VISUAL_SUBCELLS:(col+1)*VISUAL_SUBCELLS]
            sy, sx = np.unravel_index(int(np.argmax(block)), block.shape)
            cy = min(cell.shape[0] - 1, int((sy + .5) * cell.shape[0] / VISUAL_SUBCELLS))
            cx = min(cell.shape[1] - 1, int((sx + .5) * cell.shape[1] / VISUAL_SUBCELLS))
            cell[cy, cx] = 70
            adjusted += 1
    mask = gdal.GetDriverByName("MEM").Create("", width, height, 2, gdal.GDT_Byte)
    mask.GetRasterBand(1).Fill(255)
    mask.GetRasterBand(2).SetColorInterpretation(gdal.GCI_AlphaBand)
    mask.GetRasterBand(2).WriteArray(alpha)
    png = gdal.GetDriverByName("PNG")
    png.CreateCopy(str(assets / "shandong-cover.png"), rgb)
    png.CreateCopy(str(assets / "shandong-cropland-mask.png"), mask)
    descriptor = {"gridKey": GRID_KEY, "bounds": BOUNDS, "columns": COLS, "rows": ROWS, "border": province}
    (assets / "shandong-grid.json").write_text(json.dumps(descriptor, ensure_ascii=False, separators=(",", ":")),
                                               encoding="utf-8")
    print(f"地图显示层 {width}×{height}，保留小斑块补点 {adjusted} 个", flush=True)


def write_rows(stream, columns, rows):
    for start in range(0, len(rows), 1000):
        stream.write(f"INSERT INTO {columns} VALUES\n")
        stream.write(",\n".join(rows[start:start + 1000]) + ";\n\n")


def write_database(areas, rasters, path):
    west, south, east, north = BOUNDS
    row_origin = round((90 - north) / STEP)
    col_origin = round((west + 180) / STEP)
    units = [(f"S{row_origin + row:05d}{col_origin + col:05d}", row, col)
             for row, col in zip(*np.nonzero(areas))]
    if not units:
        raise ValueError("山东省界内未识别到耕地")

    with path.open("wb") as target, gzip.GzipFile(filename="", fileobj=target, mode="wb", compresslevel=6, mtime=0) as zip_stream:
        with io.TextIOWrapper(zip_stream, encoding="utf-8") as sql:
            sql.write("-- 山东全省 2015–2024 年真实遥感派生数据。首次初始化时导入。\n"
                      "USE salinity_shandong;\nSTART TRANSACTION;\n")
            sql.write(f"INSERT INTO region_grid VALUES (1, '{GRID_KEY}', {COLS}, {ROWS});\n\n")
            write_rows(sql, "spatial_unit (unit_id, grid_index, area_ha)", [
                f"('{unit_id}', {row * COLS + col}, {areas[row, col]:.4f})" for unit_id, row, col in units
            ])

            for year, data in rasters.items():
                raw = data.ReadAsArray()
                nodata = data.GetRasterBand(1).GetNoDataValue()
                grades = np.searchsorted(THRESHOLDS, raw, side="right") + 1
                records = []
                for unit_id, row, col in units:
                    value = int(raw[row, col])
                    if value != nodata:
                        records.append(f"('{unit_id}', {year}, {grades[row, col]}, {value / 1000:.3f})")
                write_rows(sql, "remote_record (unit_id, record_year, grade, ece_dsm)", records)
                print(f"{year} 有效 ECe 网格 {len(records)} / {len(units)}", flush=True)
            sql.write("COMMIT;\n")
    print(f"全省耕地网格 {len(units)}，基准耕地面积 {areas.sum():,.4f} 公顷", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("ece_dir", type=Path, help="年度 ECe GeoTIFF，至少覆盖 BOUNDS")
    parser.add_argument("cover_dir", type=Path, help="六个 WorldCover 瓦片目录，用瓦片编码命名")
    parser.add_argument("province", type=Path, help="山东省 GeoJSON")
    parser.add_argument("--output", type=Path, default=Path(__file__).resolve().parents[1], help="项目输出根目录")
    parser.add_argument("--map-only", action="store_true", help="仅生成底图及耕地覆盖层")
    args = parser.parse_args()
    gdal.UseExceptions()
    projwin = (BOUNDS[0], BOUNDS[3], BOUNDS[2], BOUNDS[1])

    rasters = {}
    if not args.map_only:
        expected = (BOUNDS[0], STEP, 0, BOUNDS[3], 0, -STEP)
        for year in YEARS:
            source = gdal.Open(str(args.ece_dir / f"ECe_{year}.tif"))
            raster = gdal.Translate("", source, format="VRT", projWin=projwin)
            if ((raster.RasterXSize, raster.RasterYSize) != (COLS, ROWS)
                    or not np.allclose(geographic_grid(raster), expected, rtol=0, atol=1e-8)
                    or raster.GetRasterBand(1).GetNoDataValue() != 4294967295):
                raise ValueError(f"{year} 年栅格与山东网格范围或源产品编码不一致")
            rasters[year] = raster

    files = [str(args.cover_dir / f"{tile}.tif") for tile in COVER_TILES]
    source_resolutions = [geographic_grid(gdal.Open(path))[1] for path in files]
    if not np.allclose(source_resolutions, source_resolutions[0], rtol=0, atol=1e-12):
        raise ValueError("各 WorldCover 瓦片须使用相同层级")
    print(f"WorldCover 采样间隔 {source_resolutions[0] * 3600:.3f} 弧秒", flush=True)
    mosaic = gdal.BuildVRT("", files, strict=True)
    province = ogr.Open(str(args.province))
    shape = json.loads(args.province.read_text(encoding="utf-8"))
    layer = province.GetLayer(0)
    if layer.GetFeatureCount() != 1:
        raise ValueError("省界须为单个山东省要素")
    minx, maxx, miny, maxy = layer.GetExtent()
    if not (BOUNDS[0] < minx < maxx < BOUNDS[2] and BOUNDS[1] < miny < maxy < BOUNDS[3]):
        raise ValueError("山东省界超出数据范围")

    assets = args.output / "frontend/src/assets"
    database = args.output / "database"
    assets.mkdir(parents=True, exist_ok=True)
    database.mkdir(parents=True, exist_ok=True)
    areas, coverage = cropland_in_province(mosaic, province, args.output / "frontend/public/spatial/cropland.bin.gz")
    print(f"识别到正面积耕地网格 {np.count_nonzero(areas)}", flush=True)
    write_map(mosaic, coverage, areas, shape, assets)
    if not args.map_only:
        write_database(areas, rasters, database / "02-seed.sql.gz")


if __name__ == "__main__":
    main()
