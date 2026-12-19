<script setup>
import { ref, computed } from 'vue'
import { csv, percent } from './analysis.js'
import { reportRows } from './training.js'
const p = defineProps(['reports', 'classes'])
const i = ref(0)
const r = computed(() => p.reports[i.value] || p.reports[0])
const pct = (v) => (v === null ? '—' : percent(v, 1))
</script>
<template>
  <section v-if="r" class="report">
    <div class="bar">
      <strong>分类精度</strong
      ><select v-model.number="i" aria-label="精度年份">
        <option v-for="(o, j) in reports" :value="j">{{ o.year }} 年</option>
      </select>
      <button @click="csv(reportRows(reports, classes), '逐年精度及混淆矩阵')">导出精度表</button>
    </div>
    <p>
      验证点 {{ r.n }} 个，总体精度 {{ pct(r.oa) }}　Kappa {{ r.kappa === null ? '—' : r.kappa.toFixed(4) }}
    </p>
    <p v-if="r.rows.some((v) => v < 5) || r.training.some((v) => v < 5)" class="warning">
      部分地类训练或验证不足 5 个像元，仅供调试。相邻像元不一定是独立样本，请核查代表性。
    </p>
    <div class="sheet-scroll">
      <table>
        <thead>
          <tr>
            <th>参考 ↓ 预测 →</th>
            <th v-for="c in classes">{{ c.name }}</th>
            <th>PA</th>
            <th>UA</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(row, j) in r.matrix">
            <td>{{ classes[j].name }}</td>
            <td v-for="v in row">{{ v }}</td>
            <td>{{ pct(r.pa[j]) }}</td>
            <td>{{ pct(r.ua[j]) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <small>PA 为生产者精度，UA 为用户精度。分母为零时显示「—」。</small>
  </section>
</template>
