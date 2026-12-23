<script setup>
defineProps({ name: String, size: { type: Number, default: 18 } })

const lines = {
  annual: 'M3 5l6-2 6 2 6-2v16l-6 2-6-2-6 2zM9 3v16m6-14v16',
  transfer: 'M3 7h17l-4-4m5 14H4l4 4M3 7v3m18 7v-3',
  balance: 'M3 18 9 12l4 4 8-10M15 6h6v6M3 5h6M6 2v6m10 12h6',
  charts: 'M3 3v18h18M7 17v-5m6 5V5m6 12V9',
  pattern: 'M2 6l10-4 10 4-10 4zM2 12l10 4 10-4M2 18l10 4 10-4',
  upload: 'M12 16V3M7 8l5-5 5 5M3 15v4a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-4',
  download: 'M12 3v13m-5-5 5 5 5-5M3 15v4a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-4',
  down: 'm6 9 6 6 6-6',
  close: 'm6 6 12 12M6 18 18 6',
  matrix: 'M3 3h18v18H3zM3 9h18M3 15h18M9 3v18m6-18v18',
  arrow: 'M4 12h16l-5-5m5 5-5 5',
  gain: 'M3 17 10 10l4 4 7-9m-7 0h7v7',
  loss: 'm3 6 7 7 4-4 7 9m-7 0h7v-7',
  scope: 'M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0zM15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0z',
  time: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 7v5l4 2',
  file: 'M5 2h9l5 5v15H5zM14 2v6h5M8 12h8m-8 4h8',
  image: 'M3 3h18v18H3zM3 17l5-5 4 4 4-5 5 5M11 8a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z',
  info: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 11v5m0-9v.5',
  check: 'M4 13l5 5L20 6',
}
</script>

<template>
  <svg
    :width="size"
    :height="size"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.8"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path :d="lines[name]" />
  </svg>
</template>
