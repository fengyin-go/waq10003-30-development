<template>
  <section class="page" :data-module="meta.key">
    <header class="page-head">
      <div>
        <h2>{{ meta.name }}</h2>
        <p class="page-desc">{{ meta.desc }}</p>
      </div>
      <div class="page-actions">
        <button class="btn primary" data-testid="open-create" type="button" @click="openCreate">
          登记{{ meta.entity }}
        </button>
        <button class="btn" data-testid="export" type="button" @click="exportRows">
          导出{{ meta.name }}清单
        </button>
      </div>
    </header>

    <div class="stat-row">
      <article v-for="item in stats" :key="item.label" class="stat-card">
        <span class="stat-label">{{ item.label }}</span>
        <strong class="stat-value">{{ item.value }}</strong>
      </article>
    </div>

    <p class="status-legend">
      <span v-for="item in statusSummary" :key="item.status" class="legend-item">
        {{ item.status }}：{{ item.count }}
      </span>
    </p>

    <form class="filter-bar" @submit.prevent="reload">
      <label v-for="field in filterFields" :key="field" class="filter-item">
        <span>{{ field }}</span>
        <input v-model="filters[field]" :data-testid="`filter-${field}`" :placeholder="`按${field}检索`" />
      </label>
      <button class="btn" data-testid="query" type="submit">查询</button>
      <button class="btn ghost" data-testid="reset" type="button" @click="resetFilters">重置条件</button>
    </form>

    <div class="table-scroll"><table class="data-table">
      <thead>
        <tr>
          <th v-for="column in meta.fields" :key="column">{{ column }}</th>
          <th v-if="meta.key === 'tsreading'">版本与补订</th>
          <th v-if="meta.key === 'datapack'">补订交付凭据</th>
          <th>当前状态</th>
          <th>可执行动作</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="String(row.id)" :data-testid="`row-${row.id}`" :data-status="String(row.status)">
          <td v-for="column in meta.fields" :key="column">{{ row[column] ?? '—' }}</td>
          <td v-if="meta.key === 'tsreading'" class="lineage-cell">
            <span class="lineage-text" :data-qual="lineageFor(row).qualification" :data-testid="`lineage-${row.id}`">{{ lineageFor(row).text }}</span>
          </td>
          <td v-if="meta.key === 'datapack'" class="credential-cell" :data-testid="`credential-${row.id}`">{{ credentialFor(row) }}</td>
          <td>
            <span class="status-pill" :class="`status-${row.status}`">{{ row.status }}</span>
          </td>
          <td class="row-actions">
            <button
              v-if="meta.key === 'datapack'"
              class="link report-link"
              type="button"
              :data-testid="`view-report-${row.id}`"
              @click="openReport(row)"
            >
              查阅报告
            </button>
            <button
              v-for="action in meta.actions"
              :key="action"
              class="link"
              type="button"
              :data-testid="`action-${row.id}-${action}`"
              @click="onRowAction(action, row)"
            >
              {{ action }}
            </button>
          </td>
        </tr>
        <tr v-if="!rows.length">
          <td :colspan="meta.fields.length + 2 + extraColumnCount" class="empty-state">
            暂无{{ meta.name }}数据，可先登记{{ meta.entity }}
          </td>
        </tr>
      </tbody>
    </table></div>

    <DeliveryDialog
      v-if="dialogRequest"
      :key="`${dialogRequest.rowId}-${dialogRequest.mode}`"
      :row-id="dialogRequest.rowId"
      :mode="dialogRequest.mode"
      @close="dialogRequest = null"
      @changed="reload"
    />

    <div v-if="showCreate" class="modal-backdrop" data-testid="create-modal">
      <form class="modal" @submit.prevent="submitCreate">
        <h3>登记{{ meta.entity }}</h3>
        <label v-for="field in meta.fields" :key="field" class="create-field">
          <span>{{ field }}</span>
          <input v-model="createValues[field]" :data-testid="`create-${field}`" :required="meta.fields.slice(0, 3).includes(field)" />
        </label>
        <div class="page-actions">
          <button class="btn" type="button" @click="showCreate = false">取消</button>
          <button class="btn primary" data-testid="submit-create" type="submit" :disabled="creating">
            {{ creating ? '提交中…' : '确认登记' }}
          </button>
        </div>
      </form>
    </div>

    <footer class="page-foot">
      <span>共 {{ total }} 条{{ meta.name }}记录</span>
      <span v-if="errorMessage" class="error-text" data-testid="action-error">{{ errorMessage }}</span>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'

import {
  createEntry,
  downloadEntries,
  listEntries,
  moduleMeta,
  runAction as applyAction,
} from '@/api/local-service'
import { allRows, listRows } from '@/data/local-store'
import type { EntryRow } from '@/data/types'
import DeliveryDialog from '@/components/DeliveryDialog.vue'
import { scheduleScheduledTask } from '@/domain/scheduler'
import {
  deliveryCredential,
  isSupplementArtifactRow,
  readingLineage,
} from '@/domain/supplement'
import { getSupplementCase } from '@/api/supplement-service'

const props = defineProps<{ moduleKey: string }>()
const meta = moduleMeta(props.moduleKey)
const rows = ref<EntryRow[]>([])
const total = ref(0)
const errorMessage = ref('')
const filters = ref<Record<string, string>>({})
const filterFields = meta.fields.slice(0, 3)
const showCreate = ref(false)
const creating = ref(false)
const createValues = ref<Record<string, string>>({})
const dialogRequest = ref<{ rowId: number; mode: 'handling' | 'report' } | null>(null)

const extraColumnCount = computed(() => (meta.key === 'tsreading' || meta.key === 'datapack' ? 1 : 0))
const stats = computed(() => [
  { label: meta.metrics[0], value: total.value },
  { label: meta.metrics[1], value: rows.value.filter((row) => row.status === meta.statuses[1]).length },
  {
    label: meta.metrics[2],
    value: rows.value.filter((row) => row.status === (meta.statuses.includes('已确认') ? '已确认' : meta.statuses[meta.statuses.length - 1])).length,
  },
])
const statusSummary = computed(() =>
  meta.statuses.map((status) => ({
    status,
    count: rows.value.filter((row) => String(row.status) === status).length,
  })),
)

function lineageFor(row: EntryRow) {
  return readingLineage(row, listRows('tsreading'))
}

function credentialFor(row: EntryRow): string {
  return deliveryCredential(row, allRows())
}

function resetFilters() {
  filters.value = {}
  void reload()
}

async function exportRows() {
  errorMessage.value = ''
  try {
    await downloadEntries(meta.key, filters.value)
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '导出失败'
  }
}

function openCreate() {
  createValues.value = Object.fromEntries(meta.fields.map((field) => [field, '']))
  errorMessage.value = ''
  showCreate.value = true
}

async function submitCreate() {
  creating.value = true
  errorMessage.value = ''
  try {
    const result = await createEntry(meta.key, createValues.value)
    if (!result.ok) throw new Error(result.message)
    showCreate.value = false
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '登记失败'
  } finally {
    creating.value = false
  }
}

async function runAction(action: string, row: EntryRow) {
  errorMessage.value = ''
  try {
    const result = await applyAction(meta.key, Number(row.id), action)
    if (!result.ok) throw new Error(result.message)
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '操作失败'
  }
}

/**
 * 数据交付模块的「确认记录」是补订交付的统一入口：
 * 原报告单 -> 补订办理弹窗；勘误/替代交件行 -> 报告查阅；
 * 普通交付单保持原来的直接确认行为。
 * 点击处理只做轻量判定，案卷装配放到第一项定时任务里执行。
 */
function onRowAction(action: string, row: EntryRow) {
  if (meta.key !== 'datapack' || action !== '确认记录') {
    void runAction(action, row)
    return
  }
  const packId = Number(row.id)
  // 勘误件 / 替代报告台账行本身：直接打开报告查阅（可按其报告号取得交件）。
  if (isSupplementArtifactRow(row)) {
    void openDialog(packId, 'report')
    return
  }
  const caseView = getSupplementCase(packId)
  // 关联到多版次读数案卷（含 V2 待确认的情形）或已办补订：统一进补订办理弹窗，
  // 由弹窗展示 V1/V2 核对与阻断原因；单版次普通交付单仍走原来的直接确认。
  const hasVersionLineage = !!caseView?.reading && caseView.reading.versions.length >= 2
  if (caseView && caseView.linkKind !== 'none' && (hasVersionLineage || caseView.state === 'done')) {
    void openDialog(packId, 'handling')
  } else {
    void runAction(action, row)
  }
}

function openReport(row: EntryRow) {
  void openDialog(Number(row.id), 'report')
}

async function openDialog(rowId: number, mode: 'handling' | 'report') {
  // 第一项定时任务：由定时器完成案卷打开，点击事件本身不扫描 3600 条大附注存档、不落盘。
  await scheduleScheduledTask('open-delivery-record', () => {
    dialogRequest.value = { rowId, mode }
  })
}

let requestNumber = 0
async function reload() {
  const current = ++requestNumber
  errorMessage.value = ''
  try {
    const payload = await listEntries(meta.key, filters.value)
    if (current !== requestNumber) return
    rows.value = payload.items
    total.value = payload.total
  } catch (error) {
    if (current === requestNumber) errorMessage.value = error instanceof Error ? error.message : '业务列表读取失败'
  }
}

onMounted(reload)
</script>
