<script setup>
import { computed, ref } from 'vue'
import { number, percent } from './analysis.js'

const props = defineProps(['grid', 'years', 'region', 'mode', 'unit', 'area', 'total', 'changed',
  'selected', 'firstRow', 'startClass', 'clcd', 'formatArea'])
const dialog = ref()
const annual = computed(() => props.mode === 'annual')
const pattern = computed(() => props.mode === 'pattern')
const example = computed(() => props.selected || props.firstRow)
const scale = computed(() => props.unit === '公顷' ? 10000 : 1000000)
const single = computed(() => Number(props.area.toPrecision(12)))
const validLabel = computed(() => annual.value ? '当年有效' : pattern.value ? '三期共同有效' : '两期共同有效')
const changeLabel = computed(() => pattern.value ? '三期中发生过变化' : '首末地类不同')
defineExpose({ open: () => dialog.value.showModal() })
</script>
<template>
  <dialog ref="dialog" class="land-dialog calculation" aria-label="计算说明">
    <div class="split">
      <h2>计算说明</h2>
      <button class="outline" @click="dialog.close()">关闭</button>
    </div>
    <p>{{ region }} · {{ years.join(' → ') }} 年<span v-if="startClass"> · 初期仅限{{ startClass }}</span></p>
    <section>
      <strong>每个像元的面积</strong>
      <div>{{ grid.dx }} 米 × {{ Math.abs(grid.dy) }} 米 ÷ {{ number(scale) }} = {{ single }} {{ unit }}</div>
    </section>
    <section>
      <strong>{{ validLabel }}面积</strong>
      <div>{{ number(total) }} 个像元 × {{ single }} = {{ formatArea(total) }} {{ unit }}</div>
      <p v-if="!annual">{{ changeLabel }} {{ number(changed) }} 个，保持不变 {{ number(total - changed) }} 个。</p>
    </section>
    <section v-if="!annual">
      <strong>变化面积与占比</strong>
      <div>{{ number(changed) }} × {{ single }} = {{ formatArea(changed) }} {{ unit }}</div>
      <div v-if="total">{{ number(changed) }} ÷ {{ number(total) }} × 100% = {{ percent(changed, total) }}</div>
      <p v-else>当前筛选下没有有效像元，无法计算比例。</p>
    </section>
    <section v-if="example" class="example-calc">
      <strong>{{ selected ? '已选条目' : '示例' }} · {{ example.name }}</strong>
      <div>{{ number(example.count) }} 个像元 × {{ single }} = {{ formatArea(example.count) }} {{ unit }}</div>
      <div v-if="mode === 'transfer' && changed && example.i !== undefined">
        占变化面积 {{ number(example.count) }} ÷ {{ number(changed) }} × 100% = {{ percent(example.count, changed) }}
      </div>
    </section>
    <p>{{ clcd ? 'CLCD 的 0 表示无数据。' : '' }}{{ annual ? '只统计当年有效像元。' : '任一期缺测的像元均不参与本次比较。' }}
      {{ pattern ? '三期中任意相邻两期不同即计入变化，反复变化只计一次。' : '' }}
      按投影平面面积计算，显示结果保留两位小数。
    </p>
  </dialog>
</template>
<style scoped>
.calculation { width: min(580px, 95vw); overflow-wrap: anywhere; }
section { border-top: 1px solid var(--line); padding: 12px 0; line-height: 1.7; }
section strong { color: var(--blue-text); }
section div { font-size: clamp(14px, 2vw, 17px); }
section p { margin: 0; }
.example-calc { background: var(--tint); border: none; padding: 12px 16px; border-radius: 10px; }
</style>
