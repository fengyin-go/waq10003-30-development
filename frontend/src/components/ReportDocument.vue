<template>
  <article class="report-doc" :data-testid="`report-doc-${model.ref}`">
    <header class="report-doc-head">
      <h4>{{ model.title }}</h4>
      <div class="report-meta">
        <span>报告号：<b data-testid="report-no">{{ model.reportNo }}</b></span>
        <span>凭据号：<b v-if="model.credentialNo" data-testid="credential-no">{{ model.credentialNo }}</b><span v-else>—</span></span>
        <span>出具日期：{{ model.issuedAt }}</span>
        <span>接收单位：{{ model.receiver || '—' }}</span>
        <span>负责人：{{ model.owner || '—' }}</span>
      </div>
      <p v-if="model.inheritance" class="report-inheritance" data-testid="report-inheritance">{{ model.inheritance }}</p>
    </header>

    <section v-if="model.readingCase" class="report-section">
      <h5>同测次读数版次核对</h5>
      <table class="case-table">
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
            v-for="v in model.readingCase.versions"
            :key="String(v.row.id)"
            :class="{
              'row-adopted': model.primaryVersion && v.row.id === model.primaryVersion.row.id,
              'row-original': model.secondaryVersion && v.row.id === model.secondaryVersion.row.id,
            }"
            :data-testid="`report-version-${v.label || v.row.id}`"
          >
            <td>{{ v.baseNo }} {{ v.label || '版次未知' }}</td>
            <td class="mono">{{ distance(v) }} m</td>
            <td>{{ angles(v) }}</td>
            <td>{{ v.status }} / {{ v.qualification }}</td>
            <td>{{ v.targetLabel ? `补订 ${v.baseNo} ${v.targetLabel}` : '原始版次' }}</td>
          </tr>
        </tbody>
      </table>
    </section>

    <section v-if="model.corrections.length" class="report-section">
      <h5>更正内容</h5>
      <table class="case-table">
        <thead><tr><th>更正项</th><th>更正前</th><th>更正后（本次采用）</th></tr></thead>
        <tbody>
          <tr v-for="c in model.corrections" :key="c.field" data-testid="report-correction">
            <td>{{ c.field }}</td>
            <td class="mono before">{{ c.before }}</td>
            <td class="mono after">{{ c.after }}</td>
          </tr>
        </tbody>
      </table>
    </section>

    <section v-if="model.declarations.length" class="report-section">
      <h5>交付声明</h5>
      <p v-for="(d, i) in model.declarations" :key="i" class="report-decl" data-testid="report-declaration">{{ d }}</p>
    </section>
  </article>
</template>

<script setup lang="ts">
import type { ReportModel, VersionInfo } from '@/domain/supplement'

defineProps<{ model: ReportModel }>()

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
