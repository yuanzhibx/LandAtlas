// 将发布版打包为可直接打开的单个 HTML，离线版不读取本地研究样区。
import { build } from 'vite'
import { mkdir, readFile, writeFile } from 'node:fs/promises'

const { version } = JSON.parse(await readFile('package.json', 'utf8'))
const { output } = await build({
  mode: 'offline',
  build: {
    write: false,
    assetsInlineLimit: 8192,
    rollupOptions: {
      input: 'src/main.js',
      output: { inlineDynamicImports: true },
    },
  },
})
const js = output.find((item) => item.type === 'chunk' && item.isEntry)
const css = output.find((item) => item.fileName.endsWith('.css'))
if (!js || !css || output.length !== 2 || js.imports.length || js.dynamicImports.length) {
  throw Error('离线构建包含意外的外部资源，请检查打包清单。')
}

const template = await readFile('index.html', 'utf8')
const icon = await readFile('src/land/atlas.svg', 'base64')
const html = template
  .replace('/src/land/atlas.svg', 'data:image/svg+xml;base64,' + icon)
  .replace('</head>', () => '<style>' + css.source + '</style></head>')
  .replace(
    '<script type="module" src="/src/main.js"></script>',
    () => '<script type="module">' + js.code.replace(/<\/script/gi, '<\\/script') + '</script>',
  )
if (
  html.includes('src="/src/') ||
  html.includes('GLC_FCS30D_') ||
  /CLCD_\d{4}\.tif|data:image\/tiff;base64/i.test(html)
) {
  throw Error('请检查离线入口与示例数据隔离。')
}
const file = 'dist/LandAtlas-v' + version + '.html'
await mkdir('dist', { recursive: true })
await writeFile(file, html)
console.log('已生成 ' + file)
