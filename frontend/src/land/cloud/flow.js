import packageInfo from '../../../package.json' with { type: 'json' }
import { plain } from '../archive.js'
import { yearIssues, fileIssue } from '../importChecks.js'

export const version = packageInfo.version
export const stages = ['preview', 'validate', 'test', 'export']
export const stepNames = { preview: '影像预览', validate: '训练与验证', test: '独立测试', export: '分类回传' }
export const roles = { train: '训练', valid: '验证', test: '独立测试' }
export const sensors = {
  L5: [1984, 2012],
  L7: [1999, 2024],
  L8: [2013, 2099],
  L9: [2021, 2099],
  S2: [2017, 2099],
  asset: [1, 9999],
}
// 与后端 engine.INDEX 的波段顺序一致，分子为前一项减后一项。
export const formula = {
  NDVI: ['归一化植被指数', 'NIR', 'Red'],
  NDWI: ['归一化水体指数', 'Green', 'NIR'],
  NDBI: ['归一化建筑指数', 'SWIR1', 'NIR'],
}
export function period(year) {
  return {
    year,
    sensor: year >= 2022 ? 'L9' : year >= 2013 ? 'L8' : 'L5',
    start: year + '-04-01',
    end: year + '-04-30',
    cloud: 40,
    asset: '',
    composite: 'median',
    features: ['NDVI', 'NDWI'],
    algorithm: 'RF',
    trees: 100,
    seed: 42,
    leaves: 64,
    cost: 1,
  }
}
export function initial() {
  return {
    area: null,
    epsg: 32650,
    scale: 30,
    periods: [period(2020), period(2025)],
    classes: [
      { code: 1, name: '耕地', color: '#e4b746' },
      { code: 2, name: '水域', color: '#2584bd' },
    ],
    samples: [],
  }
}

export function cleanGeometry(doc) {
  if (!doc || typeof doc !== 'object') throw Error('缺少有效的边界几何，请导出面状 GeoJSON。')
  if (doc.type === 'FeatureCollection') {
    if (!Array.isArray(doc.features) || !doc.features.length) throw Error('没有可用的边界，请检查 GeoJSON 要素。')
    const all = doc.features.flatMap((f) => {
      const g = cleanGeometry(f)
      return g.type === 'Polygon' ? [g.coordinates] : g.coordinates
    })
    return { type: 'MultiPolygon', coordinates: all }
  }
  if (doc.type === 'Feature') return cleanGeometry(doc.geometry)
  if (!['Polygon', 'MultiPolygon'].includes(doc.type) || !Array.isArray(doc.coordinates))
    throw Error('请使用经纬度面状 GeoJSON。')
  return { type: doc.type, coordinates: doc.coordinates }
}

// 仅依赖当前年份的样本和参数，修改某年的训练条件时保留其他年份的结果。
export function fingerprint(plan, year, stage) {
  const { area, epsg, scale, classes } = plan
  const p = { ...plan.periods.find((o) => o.year === year) }
  if (stage === 'preview') for (const key of ['algorithm', 'trees', 'seed', 'leaves', 'cost']) delete p[key]
  const labels =
    stage === 'preview'
      ? null
      : [classes, plan.samples.filter((s) => s.year === year && (stage !== 'validate' || s.role !== 'test'))]
  // 更新交付边界规则时只让旧回传失效，保留已完成的训练、检验与影像查询。
  return JSON.stringify({ area, epsg, scale, p, labels, ...(stage === 'export' ? { clip: 'center' } : {}) })
}

export function validRun(plan, runs, year, stage) {
  const job = runs[year]?.[stage]
  if (!job || job.state !== '成功' || job.signature !== fingerprint(plan, year, stage)) return null
  const index = stages.indexOf(stage)
  // 即使参数相同，重跑上一步也会产生新任务。沿父任务编号逐级核对，防止串用旧结果。
  if (index && validRun(plan, runs, year, stages[index - 1])?.id !== job.parent) return null
  return job
}

// 逐年核对原任务，保留已通过检验的年份及其分类图。
export async function checkYears(years, current, submit, stopped, onError, onStep) {
  for (const year of years) {
    for (const stage of ['preview', 'validate', 'test']) {
      if (stopped()) return
      try {
        if (!current(stage, year)) {
          const job = await submit(stage, year)
          if (stopped() || job.state === '已取消') return
          if (!current(stage, year)) throw Error(job.detail || '结果已失效，请核对样本和模型参数。')
        }
        await onStep?.(year, stage)
      } catch (e) {
        onError(year, stage, e)
        break
      }
    }
  }
}

// 分块计数由本机服务返回。最后一块写完后还需等待文件校验通过。
export function blockFraction(job) {
  if (job?.state === '成功') return 1
  if (!['本机分类', '回传', '校验'].includes(job?.state)) return 0
  const parts = /^(\d+)\/(\d+)$/.exec(job.detail)
  return parts && +parts[2] ? Math.min(0.99, +parts[1] / +parts[2]) : 0
}

// 需要计算时，分块占 80%。打开已有成果时只统计取文件、解码、整体验收和地类映射。
export function atlasPercent(fractions, years, files, imported) {
  const weight = fractions.length ? 80 : 0
  const generation = fractions.reduce((sum, n) => sum + n, 0) / (fractions.length || 1)
  const reading = (files + imported) / (years * 3 + 1)
  return Math.floor(weight * generation + (100 - weight) * reading)
}

export async function api(path, data, binary = false) {
  const init = { headers: { 'X-LandAtlas': '3' } }
  if (data !== undefined) {
    init.method = 'POST'
    if (data instanceof FormData) init.body = data
    else {
      init.headers['Content-Type'] = 'application/json'
      init.body = JSON.stringify(data)
    }
  }
  let res
  try {
    res = await fetch('/api/' + path, init)
  } catch {
    throw Error('本机服务连接中断，请检查启动窗口。已有任务可从本机记录恢复。')
  }
  if (!res.ok || res.headers.get('Content-Type')?.includes('text/html')) {
    const detail = await res.json().catch(() => ({}))
    throw Error(detail.detail || '请运行项目中的启动脚本，使用本机服务地址打开。')
  }
  return binary ? res.blob() : res.json()
}

export async function handoff(plan, runs, name, fetchFile = api, { cache, onFile } = {}) {
  const years = plan.periods.map((p) => p.year).sort((a, b) => a - b)
  if (years.length < 2 || yearIssues(plan.periods).some(Boolean) || !name.trim())
    throw Error('请核对研究区名称和至少两个不同的年份。')
  const jobs = years.map((y) => validRun(plan, runs, y, 'export'))
  if (jobs.some((j) => !j)) throw Error('请先完成全部年份的校验。')
  const files = [],
    records = []
  for (const job of jobs) {
    const { id, year, grid, project, result } = job
    // 只复用与有效任务编号一致的本机分类图，缓存缺失时从本机任务目录读取。
    const saved = project === 'local:laiwu' && cache?.[id]
    const blob = saved instanceof Blob && !await fileIssue(saved)
      ? saved : await fetchFile('jobs/' + id + '/file', undefined, true)
    const file = new File([blob], 'LandAtlas_' + year + '.tif', { type: 'image/tiff' })
    const issue = await fileIssue(file)
    if (issue) throw Error(year + ' 年 · ' + issue)
    files.push({ year, file })
    records.push({ year, grid, project, task: id, ...result })
    onFile?.(files.length)
  }
  const local = ['local:gangcheng', 'local:laiwu'].includes(records[0].project)
  if (records.some(r => r.project !== records[0].project)) throw Error('各年分类成果来自不同项目，请检查研究区。')
  return {
    files,
    meta: {
      name: name.trim(),
      source: local ? name.trim() + ' · Sentinel-2 · 4 至 6 月中位数合成 · 10 米 · 本机监督分类' : 'Google Earth Engine · 监督分类',
      complete: true,
      raw: false,
      clcd: false,
      classes: plan.classes.map((c) => ({ ...c, mapping: String(c.code) })),
      samples: [],
      cloud: plain({ version, plan, records, noData: 0, ...(local ? { local: true } : {}) }),
    },
  }
}

export function verifyCloud(meta, frames) {
  if (!meta?.cloud) return
  const { records } = meta.cloud
  if (!Array.isArray(records) || records.length !== frames.length) throw Error('年度记录不完整。')
  for (const f of frames) {
    const r = records.find((v) => v.year === f.year)
    if (!r || ['w', 'h', 'x', 'y', 'dx', 'dy', 'epsg'].some((k) => r.grid[k] !== f.grid[k]) || f.noData !== 0)
      throw Error(f.year + ' 年回传网格或缺测值不符。')
    let count = 0
    for (const v of f.values) if (Number.isFinite(v)) count++
    if (count !== r.validPixels) throw Error(f.year + ' 年有效像元数与回传记录不符。')
  }
  if (!frames[0].values.some((_, i) => frames.every((f) => Number.isFinite(f.values[i]))))
    throw Error('各年没有共同有效像元，已保留原项目。')
}
