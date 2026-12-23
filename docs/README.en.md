<div align="center">
  <a href="https://github.com/yuanzhibx/LandAtlas/releases/tag/v3.6.0" title="LandAtlas v3.6.0 release notes">
    <img src="readme/cover.png" width="100%" alt="LandAtlas home screen with the analysis and user guide buttons">
  </a>
  <p>Explore land use change across years, trace transitions, and export maps and statistics.</p>
  <p>
    <a href="https://yuanzhibx.github.io/atlas/">Web demo v2.4.0</a> ·
    <a href="https://github.com/yuanzhibx/LandAtlas/releases/download/v3.6.0/LandAtlas-v3.6.0.zip">Download v3.6.0</a> ·
    <a href="../README.md">简体中文</a>
  </p>
</div>

## Try the local app

LandAtlas v3.6.0 runs on your computer and opens in a browser. It adds a six-chart dashboard and a single action to train and test classifiers across years. The interface is in Chinese. The older web demo has a smaller feature set.

1. Install Python 3.12 and extract the [prebuilt ZIP](https://github.com/yuanzhibx/LandAtlas/releases/download/v3.6.0/LandAtlas-v3.6.0.zip). The first launch needs an internet connection to install dependencies.
2. On macOS, double-click `start-landatlas.command`. For Windows or Linux, use the [terminal commands](GEE使用说明.md#手动启动发布包).
3. Keep the terminal open, visit [the local app](http://127.0.0.1:6657/) and select **体验模拟示例** (try the simulated example). Press Control+C in the original terminal to stop the service.

Click LandAtlas in the top left to return to the [home screen](http://127.0.0.1:6657/#home). Select **进入系统** to resume the same project, years and region in that tab.

**Upgrading from v3.5.0** — Export projects or samples from the old app on port `8765` before switching. Import them on port `6657`. Your browser keeps drafts for these ports separate.

## Explore the sample

These screenshots show the v3.6.0 local app. Select **体验模拟示例** to open a synthetic teaching dataset with six observation years.

![The new import screen with local and cloud classification options](readme/start.png)

Choose **转移图谱** (transition map) and compare 2000 with 2025. Click a transition in the right panel to highlight it on the map.

![Land cover transitions in the simulated study area](readme/transfer.png)

Open **图表总览** (charts). The Sankey diagram, heat map and chord diagram show flows between classes. The bottom row compares land use shares, gains and losses, and area over time.

![Six charts showing transitions, composition, gains and losses, and the cropland area series](readme/charts.png)

With three or more dates, **面积时序** (area over time) compares up to four classes using pixels valid in every selected year. The two-date calculations use pixels valid at both endpoints.

<details>
<summary>View the six largest transitions</summary>

Select **转移排名** (transition ranking) and click the bottom-right chart to enlarge it. With only two dates, the ranking appears automatically. In this example the six largest transitions account for 68.60% of all changed area.

![Ranked transitions with individual and cumulative shares of changed area](readme/ranking.png)

</details>

Click a chart to enlarge it and click again to return. Use **导出成果 → 当前图表** to export PNG or SVG. Select **一键导出科研成果包** for maps, charts, tables, GeoTIFFs and analysis settings.

## Bring your own data

- **Classified rasters** — Import at least two single-band integer GeoTIFFs on the same projected grid. Check the dates, class definitions and NoData values. Local analysis requires no Google account.
- **Multiband images** — Align and preprocess your images, label training and validation samples for each year, then check classification accuracy before comparing years.
- **Google Earth Engine** — Use your own enabled project for cloud classification. Annual class maps return to the local app for change analysis.

The public package excludes research imagery, private labels and credentials. Project archives may contain original data and are unencrypted. Review them before sharing.

## Further reading

[Build from source](../README.md#开发与构建) · [Analysis reference in Chinese](分析手册.md) · [Release notes](https://github.com/yuanzhibx/LandAtlas/releases/tag/v3.6.0) · [Report an issue](https://github.com/yuanzhibx/LandAtlas/issues)

The repository currently specifies no project license.
