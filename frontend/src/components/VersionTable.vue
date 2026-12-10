<template>
  <table v-if="caseData" class="case-table" data-testid="version-table">
    <thead>
      <tr>
        <th>读数登记号 / 版次</th>
        <th>斜距</th>
        <th>水平角 / 垂直角</th>
        <th>状态 / 资格</th>
        <th>补订注明</th>
      </tr>
    </thead>
    <tbody>
      <tr
        v-for="v in caseData.versions"
        :key="String(v.row.id)"
        :data-testid="`case-version-row-${v.label || v.row.id}`"
        :class="{
          'row-adopted': caseData.current && v.row.id === caseData.current.row.id,
          'row-original': caseData.original && v.row.id === caseData.original.row.id,
          'row-history': v.qualification === '历史',
        }"
      >
        <td>
          <b>{{ v.baseNo }}</b>
          <span class="version-tag" :class="`qual-${v.qualification}`">{{ v.label || '版次未标注' }}</span>
          <span v-if="focusId !== undefined && v.row.id === focusId" class="focus-flag">核对原文</span>
        </td>
        <td class="mono">{{ distance(v) }} m</td>
        <td>{{ angles(v) }}</td>
        <td>
          <span class="status-pill" :class="`status-${v.status}`">{{ v.status }}</span>
          <span class="qual-text" :class="`qual-${v.qualification}`">{{ v.qualification }}</span>
        </td>
        <td>{{ v.targetLabel ? `注明补订 ${v.baseNo} ${v.targetLabel}` : '—' }}</td>
      </tr>
    </tbody>
  </table>
  <p v-else class="hint">该交付单未关联到读数版次案卷。</p>
</template>

<script setup lang="ts">
import type { ReadingCase, VersionInfo } from '@/domain/supplement'

defineProps<{ caseData: ReadingCase | null; focusId?: number }>()

function distance(v: VersionInfo): string {
  const value = v.row['斜距']
  return value === undefined || value === '' ? '—' : String(value)
}

function angles(v: VersionInfo): string {
  const h = v.row['水平角']
  const a = v.row['垂直角']
  return [h ? `水平角 ${h}` : '', a ? `垂直角 ${a}` : ''].filter(Boolean).join('；') || '—'
}
</script>
