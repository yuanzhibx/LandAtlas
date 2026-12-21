import test from 'node:test'
import assert from 'node:assert/strict'
import { fileYear, yearIssues, fileIssue, rasterError } from '../src/land/importChecks.js'
import { openClcd } from '../src/land/clcd.js'

test('缺少或混有多个年份时留空，不从长编号猜测', () => {
  for (const name of ['影像.tif', '2000至2025.tif', '1202012.tif', '123456.tif'])
    assert.equal(fileYear(name), '')
  assert.equal(fileYear('CLCD_2000.tif'), 2000)
  assert.equal(fileYear('鲁北2025年.TIFF'), 2025)
})
test('重复年份逐行标记，修改后解除限制', () => {
  const check = (...years) => yearIssues(years.map(year => ({ year })))
  assert.deepEqual(check('', 1.5, 0, 10000, 2000, 2000, 2025).map(Boolean),
    [true, true, true, true, true, true, false])
  assert.deepEqual(check(2000, 2025), ['', ''])
})
test('拦截空文件、错误格式、伪装和不完整文件，识别两种字节序', async () => {
  const check = (data, name='a.tif') => fileIssue(new File([Uint8Array.from(data)], name))
  assert.match(await check([]), /0 字节/)
  assert.match(await check([1], 'a.csv'), /格式不支持/)
  assert.match(await check([65,65,42,0]), /无法识别/)
  assert.match(await check([73,73,42,0]), /不完整/)
  for (const header of [[73,73,42,0],[77,77,0,42],[73,73,43,0],[77,77,0,43]])
    assert.equal(await check([...header,...Array(12).fill(0)]), '')
})
test('损坏的 CLCD 报出年份、文件名与中文建议，保留投影错误原因', async () => {
  const file = new File([new Uint8Array([73,73,42,0,90,0,0,0])], '损坏.tif')
  await assert.rejects(openClcd('试验', [{ file, year: 2001 }]), /2001 年.*损坏.tif.*重新导出/)
  assert.match(rasterError(file, 2001, Error('投影不符')).message, /投影不符/)
})
