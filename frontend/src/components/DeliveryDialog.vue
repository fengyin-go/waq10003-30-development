<template>
  <div class="modal-backdrop supplement-backdrop" data-testid="supplement-modal" @click.self="close">
    <div class="modal supplement-modal" role="dialog" aria-modal="true" :aria-label="mode === 'report' ? '报告查阅与下载' : '补订交付确认记录'">
      <header class="dlg-head">
        <div class="dlg-title-wrap">
          <h3>{{ mode === 'report' ? '报告查阅 · 下载交件' : '现场复测补订 · 确认记录' }}</h3>
          <p v-if="handlingCase" class="dlg-sub" data-testid="case-report-no">
            数据交付原单点：<b>{{ handlingCase.originalReportNo }}</b>
            <span class="dlg-linkkind">（关联方式：{{ linkKindText(handlingCase.linkKind) }}）</span>
          </p>
          <p v-else-if="reportModel" class="dlg-sub" data-testid="case-report-no">报告号：<b>{{ reportModel.reportNo }}</b></p>
        </div>
        <button class="btn ghost dlg-close" type="button" data-testid="supplement-close" @click="close">关闭</button>
      </header>

      <!-- 报告查阅模式：任意交付台账行 -->
      <div v-if="mode === 'report' && reportModel" class="dlg-body">
        <ReportDocument :model="reportModel" />
        <p v-if="message" class="result-message" :class="messageOk ? 'ok' : 'err'" data-testid="supplement-message">{{ message }}</p>
        <footer class="dlg-foot">
          <button class="btn" type="button" @click="close">关闭</button>
          <button class="btn primary" type="button" data-testid="download-report" @click="downloadRef(rowId)">下载交件</button>
        </footer>
      </div>

      <!-- 补订办理模式：DP-S30 原单 -->
      <div v-else-if="handlingCase" class="dlg-body">
        <div class="case-banner" :class="handlingCase.state === 'done' ? 'done' : 'pending'" data-testid="case-state">
          <span class="banner-state">{{ handlingCase.state === 'done' ? '✓ 补订交付已办完' : '● 待办理补订交付' }}</span>
          <span v-if="handlingCase.path" class="banner-path">
            本次方式：{{ handlingCase.path === 'errata' ? '原号勘误件' : '替代报告' }}
          </span>
          <span v-if="handlingCase.reading" class="banner-session">同一测次：{{ handlingCase.reading.session || handlingCase.reading.baseNo }}</span>
        </div>

        <!-- ① V1 原报告原文 -->
        <section class="case-section" data-testid="section-original">
          <h4>① 原报告 {{ handlingCase.originalReportNo }} 与 V1 原文核对</h4>
          <VersionTable :case-data="handlingCase.reading" :focus-id="handlingCase.reading?.original?.row.id" />
          <div class="case-actions">
            <button class="btn" type="button" data-testid="download-original" @click="downloadPack('original')">
              下载原报告（V1 原文，{{ originalDistance }} m）
            </button>
            <span class="hint">已发出的 V1 原报告按原文保留，旧确认不能冒充 V2 已交。</span>
          </div>
        </section>

        <!-- ② V2 复测补订 -->
        <section class="case-section" data-testid="section-v2">
          <h4>② 同一测次现场复测补订（补订记录须注明登记号与版次）</h4>
          <p class="annotation" data-testid="supplement-annotation">
            复测记录注明：补订的读数登记号为
            <b data-testid="annotation-base">{{ handlingCase.reading?.baseNo ?? '—' }}</b>，
            补订版次为
            <b data-testid="annotation-target">{{ supplementTargetLabel }}</b>
            （斜距 {{ originalDistance }} m）；
            复测登记为
            <b data-testid="annotation-v2">{{ latestLabel }}</b>
            ，复测斜距
            <b class="mono" data-testid="v2-distance">{{ latestDistance }}</b> m
            ，当前状态
            <b data-testid="v2-status">{{ latestStatus }}</b>；
            本次正式采用
            <b data-testid="annotation-adopted">{{ adoptedLabel }}</b>
            （斜距 <b class="mono">{{ adoptedDistance }}</b> m）。
          </p>
          <VersionTable :case-data="handlingCase.reading" />
          <div v-if="handlingCase.blocker" class="blocker" data-testid="supplement-blocker">⚠ {{ handlingCase.blocker }}</div>
        </section>

        <!-- ③ 两种更正方式 -->
        <section class="case-section" data-testid="section-path">
          <h4>③ 接收方允许的两种更正方式（本次确认中办完，当前交件均为 V2）</h4>
          <div class="path-cards" role="radiogroup" aria-label="更正方式">
            <label class="path-card" :class="{ active: path === 'errata', locked: isDone }" :data-testid="'path-card-errata'">
              <input
                v-model="path"
                type="radio"
                name="correction-path"
                value="errata"
                data-testid="path-errata"
                :disabled="isDone"
              />
              <span class="path-body">
                <strong>方式一：原报告号下签发勘误件</strong>
                <span class="path-desc">
                  常用报告号仍为 <code>{{ handlingCase.originalReportNo }}</code>，勘误有独立凭据
                  <code data-testid="suggested-errata-no">{{ errataNo }}</code>；
                  走勘误时原号仍可作现行验件，接收方在原号核对当前勘误件。
                </span>
              </span>
            </label>
            <label class="path-card" :class="{ active: path === 'replace', locked: isDone }" data-testid="path-card-replace">
              <input
                v-model="path"
                type="radio"
                name="correction-path"
                value="replace"
                data-testid="path-replace"
                :disabled="isDone"
              />
              <span class="path-body">
                <strong>方式二：签发有自己报告号的替代报告</strong>
                <span class="path-desc">
                  替代报告号 <code data-testid="suggested-replace-no">{{ replaceNo }}</code>；
                  将 <code>{{ handlingCase.originalReportNo }}</code> 的现行交付状态转为「已替代」，
                  接收方只凭替代报告号办理现行验件；用原号只能核旧报告和继承关系。
                </span>
              </span>
            </label>
          </div>
        </section>

        <!-- 已办凭据与当前交件 -->
        <section v-if="isDone" class="case-section done-panel" data-testid="done-credentials">
          <h4>④ 本次确认已办完的交件凭据</h4>
          <dl class="credential-list">
            <template v-if="handlingCase.errata">
              <dt>勘误凭据号（独立凭据）</dt><dd data-testid="done-errata-no">{{ handlingCase.errata.credentialNo }}</dd>
              <dt>核对入口</dt><dd>原报告号 {{ handlingCase.originalReportNo }} 下核对当前勘误件</dd>
            </template>
            <template v-if="handlingCase.replacement">
              <dt>替代报告号（自有报告号）</dt><dd data-testid="done-replace-no">{{ handlingCase.replacement.credentialNo }}</dd>
              <dt>原单状态</dt><dd data-testid="done-original-status">DP 原单已转为「已替代」，仅可核旧报告与继承关系</dd>
            </template>
            <dt>当前交给接收方</dt>
            <dd data-testid="done-current-value">{{ handlingCase.reading?.current?.label }} · 斜距 {{ doneDistance }} m（{{ handlingCase.reading?.baseNo }}）</dd>
          </dl>
          <div class="case-actions">
            <button class="btn primary" type="button" data-testid="download-current" @click="downloadPack('current')">
              下载当前 V2 交件（{{ currentArtifactName }}）
            </button>
            <button class="btn" type="button" data-testid="download-original-done" @click="downloadPack('original')">
              重开核对原报告 V1
            </button>
          </div>
          <ReportDocument v-if="handlingCase.currentReport" :model="handlingCase.currentReport" />
        </section>

        <p v-if="message" class="result-message" :class="messageOk ? 'ok' : 'err'" data-testid="supplement-message">{{ message }}</p>

        <footer class="dlg-foot">
          <button class="btn" type="button" data-testid="supplement-cancel" @click="close">关闭</button>
          <button
            class="btn primary"
            type="button"
            data-testid="supplement-confirm"
            :disabled="busy || !canConfirm"
            @click="confirm"
          >
            {{ busy ? '正在办理…' : isDone ? '再次确认同一补订（幂等，不重复签发）' : '确认记录并办理补订交付' }}
          </button>
        </footer>
      </div>

      <div v-else class="dlg-body">
        <p class="error-text">没有找到该交付记录，请关闭后从数据交付列表重新打开。</p>
        <footer class="dlg-foot"><button class="btn primary" type="button" @click="close">关闭</button></footer>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'

import ReportDocument from '@/components/ReportDocument.vue'
import VersionTable from '@/components/VersionTable.vue'
import { allRows } from '@/data/local-store'
import {
  completeSupplementDelivery,
  downloadDeliveryReport,
  downloadPackReport,
  getDeliveryReport,
  getSupplementCase,
} from '@/api/supplement-service'
import { nextCredentialNo, normalizePath, type CorrectionPath, type ReportModel, type SupplementCase } from '@/domain/supplement'

const props = defineProps<{ rowId: number; mode: 'handling' | 'report' }>()
const emit = defineEmits<{ (e: 'close'): void; (e: 'changed'): void }>()

const handlingCase = ref<SupplementCase | null>(props.mode === 'handling' ? getSupplementCase(props.rowId) : null)
const reportModel = ref<ReportModel | null>(props.mode === 'report' ? getDeliveryReport(props.rowId) : null)
const path = ref<CorrectionPath>(initialPath())
const busy = ref(false)
const message = ref('')
const messageOk = ref(true)

function initialPath(): CorrectionPath {
  if (props.mode !== 'handling') return 'errata'
  const current = getSupplementCase(props.rowId)
  if (current?.state === 'done' && current.path) return current.path
  // 兼容验收存档可能使用的方式字段名：补订方式 / 更正方式 / 办理方式 / 交付方式 等。
  const preferenceKeys = ['补订方式', '更正方式', '办理方式', '交付方式', '更正路径', '更正类型', '方式']
  for (const key of preferenceKeys) {
    const pref = normalizePath(current?.packRow[key])
    if (pref === 'errata' || pref === 'replace') return pref
  }
  return 'errata'
}

const isDone = computed(() => handlingCase.value?.state === 'done')
const canConfirm = computed(() => !!handlingCase.value && (handlingCase.value.supplementable || isDone.value))
const originalDistance = computed(() => handlingCase.value?.reading?.original?.row['斜距'] ?? '—')
const adoptedDistance = computed(() => handlingCase.value?.reading?.current?.row['斜距'] ?? '—')
const supplementTargetLabel = computed(
  () => handlingCase.value?.reading?.latest?.targetLabel || handlingCase.value?.reading?.original?.label || 'V1',
)
const latestLabel = computed(() => handlingCase.value?.reading?.latest?.label || 'V2')
const latestDistance = computed(() => handlingCase.value?.reading?.latest?.row['斜距'] ?? '—')
const latestStatus = computed(() => handlingCase.value?.reading?.latest?.status ?? '—')
const adoptedLabel = computed(() => handlingCase.value?.reading?.current?.label || 'V2')
const doneDistance = computed(() => handlingCase.value?.errata?.adoptedDistance ?? handlingCase.value?.replacement?.adoptedDistance ?? adoptedDistance.value)
const errataNo = computed(() => {
  const c = handlingCase.value
  if (!c) return ''
  if (c.errata) return c.errata.credentialNo
  return nextCredentialNo(c.originalReportNo, 'errata', allRows()['datapack'] ?? [])
})
const replaceNo = computed(() => {
  const c = handlingCase.value
  if (!c) return ''
  if (c.replacement) return c.replacement.credentialNo
  return nextCredentialNo(c.originalReportNo, 'replace', allRows()['datapack'] ?? [])
})
const currentArtifactName = computed(() => {
  const c = handlingCase.value
  if (c?.errata) return c.errata.credentialNo
  if (c?.replacement) return c.replacement.credentialNo
  return 'V2 交件'
})

function linkKindText(kind: SupplementCase['linkKind']): string {
  return { explicit: '台账显式关联', token: '内容编号匹配', prefix: '报告号/读数号同序约定', suffix: '序号匹配', none: '未关联' }[kind]
}

function close() {
  emit('close')
}

async function confirm() {
  if (!handlingCase.value || busy.value) return
  busy.value = true
  message.value = ''
  try {
    // 让按钮状态先渲染，再执行同步的台账事务（含一次整库落盘）。
    await new Promise((resolve) => setTimeout(resolve, 0))
    const result = completeSupplementDelivery(props.rowId, path.value)
    message.value = result.message
    messageOk.value = result.ok
    if (result.ok && result.caseView) {
      handlingCase.value = result.caseView
      if (result.caseView.path) path.value = result.caseView.path
      emit('changed')
    }
  } catch (error) {
    messageOk.value = false
    message.value = error instanceof Error ? error.message : '补订交付办理失败'
  } finally {
    busy.value = false
  }
}

function downloadPack(which: 'original' | 'current') {
  message.value = ''
  try {
    downloadPackReport(props.rowId, which)
  } catch (error) {
    messageOk.value = false
    message.value = error instanceof Error ? error.message : '下载失败'
  }
}

function downloadRef(ref: string | number) {
  try {
    downloadDeliveryReport(ref)
  } catch (error) {
    messageOk.value = false
    message.value = error instanceof Error ? error.message : '下载失败'
  }
}
</script>
