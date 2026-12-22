<script setup>
import { computed, ref } from 'vue'
import { districtName } from './reference.js'

const props = defineProps({ catalog: Object, selected: Array })
const emit = defineEmits(['choose'])
const city = ref('滨州市')
const selected = ref([]),
  panel = ref()
const districts = computed(() => props.catalog.counties)
const cities = computed(() => [...new Set(districts.value.map((v) => v.city))])
const options = computed(() => districts.value.filter((v) => v.city === city.value))
const names = computed(() => districts.value.filter((v) => selected.value.includes(v.code)))
function choose(codes) {
  if (!codes.length) return
  panel.value.open = false
  emit('choose', { codes: [...codes], name: districtName(props.catalog, codes) })
}
function toggleCity() {
  const existing = new Set(selected.value)
  for (const c of options.value) existing.add(c.code)
  selected.value = [...existing]
}
function expand() {
  selected.value = [...(props.selected || [])]
  const first = names.value[0]
  if (first) city.value = first.city
}
</script>

<template>
  <div class="district-picker">
    <div class="split">
      <strong>选择研究区</strong>
      <small>山东省 · {{ cities.length }} 市 · {{ districts.length }} 县区</small>
    </div>
    <div class="cloud-actions quick-areas">
      <button
        :aria-pressed="props.selected?.length === 1 && props.selected[0] === '371623'"
        @click="choose(['371623'])"
      >
        无棣县
      </button>
      <button
        v-if="catalog.lubei.length"
        :aria-pressed="
          props.selected?.length === 16 && catalog.lubei.every((c) => props.selected.includes(c))
        "
        @click="choose(catalog.lubei)"
      >
        鲁北滨海平原 · 16 县区
      </button>
      <button
        :aria-pressed="props.selected?.length === districts.length"
        @click="choose(districts.map((c) => c.code))"
      >
        山东全省
      </button>
    </div>
    <details ref="panel" @toggle="(e) => e.target.open && expand()">
      <summary>自选市县 · 支持跨市多选</summary>
      <div class="pair">
        <label
          >省份<select aria-label="省份">
            <option>山东省</option>
          </select></label
        >
        <label
          >地级市<select aria-label="地级市" v-model="city">
            <option v-for="c in cities" :key="c">{{ c }}</option>
          </select></label
        >
      </div>
      <div class="cloud-actions">
        <button @click="choose(options.map((c) => c.code))">直接选全市</button>
        <button @click="toggleCity">加入全市</button>
        <button @click="selected = []">清空勾选</button>
      </div>
      <div class="county-list">
        <label v-for="c in options" :key="c.code" class="check">
          <input type="checkbox" :value="c.code" v-model="selected" />{{ c.name }}
        </label>
      </div>
      <p v-if="names.length" class="chosen-names">{{ names.map((c) => c.name).join('、') }}</p>
      <button class="primary" :disabled="!selected.length" @click="choose(selected)">
        应用已选 {{ selected.length }} 个县区
      </button>
    </details>
  </div>
</template>
