import { ref, shallowRef, watch } from 'vue'
import { fetchYear } from './api'

export function useAnnualSnapshot(query, load = fetchYear) {
  const snapshot = shallowRef(null)
  const error = ref('')
  const loading = ref(true)
  const revision = ref(0)

  watch([query, revision], async ([requested], _, onCleanup) => {
    snapshot.value = null
    error.value = ''
    loading.value = requested != null
    if (requested == null) return

    // 年份或页面变化后中止旧请求，并拦截已经返回的旧结果。
    const controller = new AbortController()
    onCleanup(() => controller.abort())

    try {
      const result = await load(requested, controller.signal)
      if (!controller.signal.aborted && query.value === requested) snapshot.value = result
    } catch (cause) {
      if (!controller.signal.aborted) error.value = cause.message
    } finally {
      if (!controller.signal.aborted) loading.value = false
    }
  }, { immediate: true, flush: 'sync' })

  return { snapshot, error, loading, reload: () => revision.value++ }
}
