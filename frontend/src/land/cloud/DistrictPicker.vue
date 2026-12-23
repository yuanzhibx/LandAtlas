<script setup>
import { computed, ref } from 'vue'
import { districtName, selectedRegion } from './reference.js'

const props = defineProps({ catalog: Object, selected: Array })
const emit = defineEmits(['choose'])
const districts = computed(() => props.catalog.counties)
const province = computed(() => districts.value[0].province)
const cities = computed(() => [...new Set(districts.value.map((v) => v.city))])
const region = computed(() => selectedRegion(districts.value, props.selected))
const city = computed(() => region.value?.city || '')
const cityValue = computed(() => region.value?.county === 'combination' && !city.value ? 'cross' : city.value)
const options = computed(() => districts.value.filter((v) => v.city === city.value))
const multiple = ref(false), selection = ref([]), filterCity = ref('')
const choices = computed(() => districts.value.filter((v) => v.city === filterCity.value))
const names = computed(() => districts.value.filter((v) => selection.value.includes(v.code)).map(v => v.name))

function choose(codes) {
  multiple.value = false
  emit('choose', { codes: [...codes], name: districtName(props.catalog, codes) })
}
function selectCity(el) {
  // 等待新边界校验成功才替换当前显示，取消操作时保持原值。
  const next = el.value
  el.value = region.value ? cityValue.value : 'custom'
  choose(districts.value.filter(c => !next || c.city === next).map(c => c.code))
}
function selectCounty(el) {
  const next = el.value
  el.value = region.value?.county || ''
  if (next === 'multi') {
    filterCity.value = city.value || cities.value[0]
    selection.value = region.value?.county ? [...props.selected] : []
    multiple.value = true
    return
  }
  choose(next ? [next] : options.value.map(c => c.code))
}
</script>

<template>
  <div class="district-picker">
    <label>省<select aria-label="省" :value="region ? province : ''"
      @change="($event.target.value = '', choose(districts.map(c => c.code)))">
      <option v-if="!region" disabled value="">请选择</option>
      <option>{{ province }}</option>
    </select></label>
    <label>市<select aria-label="市" :value="region ? cityValue : 'custom'" @change="selectCity($event.target)">
      <option v-if="!region" disabled value="custom">请选择</option>
      <option v-if="cityValue === 'cross'" disabled value="cross">跨市</option>
      <option value="">全部</option>
      <option v-for="c in cities" :key="c">{{ c }}</option>
    </select></label>
    <label>区 / 县<select aria-label="区县" :value="region?.county || ''" @change="selectCounty($event.target)">
      <option value="" :disabled="!city">{{ city || region ? '全部' : '请选择' }}</option>
      <option v-if="region?.county === 'combination'" value="combination" disabled>已选 {{ selected.length }} 区县</option>
      <option v-for="c in options" :key="c.code" :value="c.code">{{ c.name }}</option>
      <option value="multi">多选区县…</option>
    </select></label>
  </div>
  <div v-if="multiple" class="county-select">
    <select aria-label="多选所在市" v-model="filterCity">
      <option v-for="c in cities" :key="c">{{ c }}</option>
    </select>
    <div class="county-list">
      <label v-for="c in choices" :key="c.code" class="check">
        <input type="checkbox" :value="c.code" v-model="selection" />{{ c.name }}
      </label>
    </div>
    <p v-if="names.length">{{ names.join('、') }}</p>
    <div class="cloud-actions">
      <button class="primary" :disabled="!selection.length" @click="choose(selection)">应用所选区县</button>
      <button @click="multiple = false">取消</button>
    </div>
  </div>
</template>
