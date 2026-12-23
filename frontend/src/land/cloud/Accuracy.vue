<script setup>
import { computed } from 'vue'
import { csv } from '../analysis.js'
import { reportRows } from '../training.js'
const props = defineProps(['record', 'classes'])
const pct = (v) => (v == null ? '—' : (v * 100).toFixed(1) + '%')
const summaries = computed(() =>
  ['validate', 'test']
    .map((k) => {
      const r = props.record[k]
      if (!r) return null
      let high = 0,
        confusion = '本批样本未见混淆'
      r.matrix.forEach((row, i) =>
        row.forEach((n, j) => {
          if (i !== j && n > high) {
            high = n
            confusion =
              '主要混淆 · ' + props.classes[i].name + ' → ' + props.classes[j].name + ' ' + n + ' 个像元'
          }
        })
      )
      const title = k === 'validate' ? '验证' : r.classroom ? '课堂测试' : '独立测试'
      return { r, confusion, title }
    })
    .filter(Boolean)
)
function save(s) {
  const lines = reportRows([s.r], props.classes)
  lines[0][props.classes.length + 2] = s.title + '像元数'
  csv(lines, s.r.year + '年' + s.title + '精度')
}
</script>
<template>
  <section class="cloud-report" v-for="s in summaries">
    <h3>{{ s.r.year }} 年 · {{ s.title }}</h3>
    <p v-if="s.r.classroom">莱芜区 · GEE 预合成影像，本机分类。</p>
    <p>总体精度 {{ pct(s.r.oa) }} · Kappa {{ s.r.kappa?.toFixed(4) ?? '—' }} · {{ s.r.n }} 个像元</p>
    <div class="sheet-scroll">
      <table>
        <thead>
          <tr>
            <th>参考 ↓ 预测 →</th>
            <th v-for="c in classes">{{ c.name }}</th>
            <th>训练数</th>
            <th>参考数</th>
            <th>PA</th>
            <th>UA</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(row, i) in s.r.matrix">
            <th>{{ classes[i].name }}</th>
            <td v-for="(v, j) in row" :class="{ miss: v && i !== j }">{{ v }}</td>
            <td>{{ s.r.training[i] }}</td>
            <td>{{ s.r.rows[i] }}</td>
            <td>{{ pct(s.r.pa[i]) }}</td>
            <td>{{ pct(s.r.ua[i]) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <small>PA 为生产者精度，UA 为用户精度。计数单位为像元，同一地块内像元并不独立。</small>
    <p>{{ s.confusion }}</p>
    <button @click="save(s)">导出{{ s.title }}精度</button>
  </section>
  <p v-if="!record.test">尚无独立测试结果。</p>
</template>
