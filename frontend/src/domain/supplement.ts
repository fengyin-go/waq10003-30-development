import type { EntryRow } from '@/data/types'

/**
 * 全站仪读数现场复测补订 + 数据交付补订办理的领域逻辑。
 *
 * 核心规则：
 * 1. 同一读数登记号（如 RD-S30）下的 V1/V2 是同一测次的不同版次；
 *    V2 记录必须注明补订的读数登记号与版次（补订登记号 / 补订版次）。
 * 2. 新版次待确认时，旧版次保持「现行」；新版次正式确认后，旧版次转为「历史」，
 *    现行资格只由最高的已确认版次接替。
 * 3. 历史版次不能通过普通「确认记录」回到现行。
 * 4. 数据交付的原报告号（如 DP-S30）仍是补订办理的唯一入口；
 *    办理结果落到 datapack 台账：勘误件沿用原号但有独立凭据，
 *    替代报告有自己的报告号并把原单转为「已替代」。
 * 5. 同一补订重复确认幂等：只生成一份现行交件。
 */

export type CorrectionPath = 'errata' | 'replace'

export type Qualification = '现行' | '历史' | '待确认' | '普通'

export interface VersionInfo {
  row: EntryRow
  /** 规范化版次标签，如 V1、V2；无法解析时为空串 */
  label: string
  /** 版次序号，无法解析时为 0 */
  no: number
  /** 该版次所属的读数登记号（去掉版次后缀后的主登记号） */
  baseNo: string
  /** 该版次声明补订的目标版次标签（V2 指向 V1） */
  targetLabel: string
  targetNo: number
  status: string
  qualification: Qualification
}

export interface ReadingCase {
  baseNo: string
  session: string
  versions: VersionInfo[]
  /** 当前现行版次（最高的已确认版次） */
  current?: VersionInfo
  /** 被补订的原版次（V2 声明的目标，或紧邻的前一版次） */
  original?: VersionInfo
  /** 最新登记的版次（不论状态） */
  latest?: VersionInfo
  /** 是否存在已确认的补订新版次 */
  hasConfirmedSupplement: boolean
}

export interface ArtifactInfo {
  kind: CorrectionPath
  /** 台账中的交件行（勘误件 / 替代报告） */
  row: EntryRow
  /** 凭据编号：勘误号或替代报告号 */
  credentialNo: string
  /** 报告号（与凭据编号一致，替代路径下就是新报告号） */
  reportNo: string
  title: string
  filename: string
  adoptedLabel: string
  adoptedDistance: string
  beforeDistance: string
}

export interface ReportModel {
  ref: string
  kind: 'original' | 'errata' | 'replacement' | 'plain'
  title: string
  reportNo: string
  issuedAt: string
  receiver: string
  owner: string
  packRow: EntryRow | null
  readingCase: ReadingCase | null
  primaryVersion: VersionInfo | null
  secondaryVersion?: VersionInfo | null
  corrections: { field: string; before: string; after: string }[]
  declarations: string[]
  credentialNo?: string
  inheritance?: string
  filename: string
  bodyHtml: string
}

export interface SupplementCase {
  packRow: EntryRow
  packId: number
  originalReportNo: string
  receiver: string
  owner: string
  linkKind: 'explicit' | 'token' | 'prefix' | 'suffix' | 'none'
  reading: ReadingCase | null
  /** 是否具备办理补订交付的条件（关联到多版次且存在已确认新版） */
  supplementable: boolean
  /** 不能办理时的原因 */
  blocker: string
  state: 'pending' | 'done'
  path?: CorrectionPath
  errata?: ArtifactInfo
  replacement?: ArtifactInfo
  /** 原报告（V1 原文）模型 */
  originalReport: ReportModel
  /** 本次采用的 V2 交件模型（已办后为勘误件或替代报告） */
  currentReport?: ReportModel
}

/* ------------------------------------------------------------------ */
/* 字段名候选（兼容验收存档里可能使用的不同键名）                        */
/* ------------------------------------------------------------------ */

const VERSION_KEYS = ['版次', '版本', '生效版本']
const SUPPLEMENT_BASE_KEYS = [
  '补订登记号',
  '补订读数登记号',
  '补订原件登记号',
  '原读数登记号',
  '被补订登记号',
  '原件登记号',
]
const SUPPLEMENT_VERSION_KEYS = ['补订版次', '补订版本', '被补订版次', '被补订版本', '原版本', '原版次', '补订前版次']
const PACK_LINK_KEYS = ['关联读数登记号', '读数登记号', '关联读数', '源读数登记号', '关联原读数', '补订登记号']
const SESSION_KEYS = ['测次编号', '测次号', '同测次', '观测测次']
const DISTANCE_KEYS = ['斜距']
const CONFIRM_TIME_KEYS = ['确认时间', '确认日期', '复核日期', '复测日期']

function text(value: unknown): string {
  return value === null || value === undefined ? '' : String(value).trim()
}

function firstKey(row: EntryRow, keys: string[]): string {
  for (const key of keys) {
    const v = text(row[key])
    if (v) return v
  }
  return ''
}

/** 严格解析版次标签：V1 / v2 / 3 这类纯版次写法；“样例1”不会被误判。 */
export function parseVersion(raw: unknown): { label: string; no: number } | null {
  const value = text(raw)
  const m = value.match(/^[Vv]?0*(\d+)(?:\.(\d+))?$/)
  if (!m) return null
  const no = Number(m[1]) + (m[2] ? Number(`0.${m[2]}`) : 0)
  if (!Number.isFinite(no) || no <= 0) return null
  const intPart = Number(m[1])
  return { label: `V${intPart}`, no: m[2] ? no : intPart }
}

/** 从登记编号中去掉末尾版次后缀：RD-S30-V2 / RD-S30V2 / RD-S30_v2 -> RD-S30。 */
export function baseRegistrationNo(registrationNo: string): string {
  const value = text(registrationNo)
  if (!value) return ''
  // 仅剥离明确的 V 版次后缀；RD-S30 这类“字母+序号”的主登记号保持原样。
  const base = value.replace(/[-_·.\s]*[Vv]\d+(?:\.\d+)?$/, '')
  return base || value
}

export function normalizePath(value: unknown): CorrectionPath | '' {
  const v = text(value)
  if (v.includes('勘误') || v.toLowerCase().includes('errata') || v.toUpperCase().includes('EC')) return 'errata'
  if (v.includes('替代') || v.includes('替换') || v.toLowerCase().includes('replace')) return 'replace'
  return ''
}

/* ------------------------------------------------------------------ */
/* 读数版次分组与资格推导                                                */
/* ------------------------------------------------------------------ */

export function rowVersionInfo(row: EntryRow): VersionInfo {
  const regNo = text(row['登记编号'])
  const explicitBase = firstKey(row, SUPPLEMENT_BASE_KEYS)
  const ownBase = baseRegistrationNo(regNo)
  const baseNo = explicitBase ? baseRegistrationNo(explicitBase) : ownBase

  let parsed: { label: string; no: number } | null = null
  for (const key of VERSION_KEYS) {
    parsed = parseVersion(row[key])
    if (parsed) break
  }
  const targetRaw = firstKey(row, SUPPLEMENT_VERSION_KEYS)
  const targetParsed = parseVersion(targetRaw)

  const status = text(row.status) || '草稿'
  let qualification: Qualification = '普通'
  if (status === '历史') qualification = '历史'
  else if (status === '已确认') qualification = '现行' // 分组后再修正为历史
  else if (status === '待确认' || status === '草稿') qualification = '待确认'

  return {
    row,
    label: parsed?.label ?? (targetRaw && /^[Vv]/.test(targetRaw) ? targetRaw.toUpperCase() : ''),
    no: parsed?.no ?? 0,
    baseNo,
    targetLabel: targetParsed?.label ?? targetRaw,
    targetNo: targetParsed?.no ?? 0,
    status,
    qualification,
  }
}

export function groupReadingCases(readingRows: EntryRow[]): Map<string, ReadingCase> {
  const groups = new Map<string, VersionInfo[]>()
  for (const row of readingRows) {
    const info = rowVersionInfo(row)
    if (!info.baseNo) continue
    const list = groups.get(info.baseNo) ?? []
    list.push(info)
    groups.set(info.baseNo, list)
  }

  const cases = new Map<string, ReadingCase>()
  for (const [baseNo, versions] of groups) {
    versions.sort((a, b) => a.no - b.no || Number(a.row.id) - Number(b.row.id))
    const confirmed = versions.filter((v) => v.status === '已确认' || v.status === '历史')
    const current = confirmed.length
      ? confirmed.reduce((best, v) => (v.no > best.no ? v : best), confirmed[0])
      : undefined
    const latest = versions[versions.length - 1]

    // 资格按版次高低推导：最高已确认版次为现行，其余已确认旧版为历史。
    for (const v of versions) {
      if (v.status === '历史') {
        v.qualification = '历史'
      } else if (current && v.row.id === current.row.id && (v.status === '已确认')) {
        v.qualification = '现行'
      } else if (v.status === '已确认') {
        v.qualification = '历史'
      } else if (v.status === '待确认' || v.status === '草稿') {
        v.qualification = '待确认'
      } else {
        v.qualification = '普通'
      }
    }

    const adopted = current && current.no > 0 ? current : current
    let original: VersionInfo | undefined
    if (adopted?.targetNo) {
      original = versions.find((v) => v.no === adopted.targetNo) ?? versions.find((v) => v.label === adopted!.targetLabel)
    }
    if (!original && adopted) {
      original = [...versions].reverse().find((v) => v.row.id !== adopted.row.id && v.no <= adopted.no)
    }
    if (!original && versions.length >= 2) original = versions[versions.length - 2]

    const session = versions.map((v) => firstKey(v.row, SESSION_KEYS)).find((value) => !!value) ?? ''
    cases.set(baseNo, {
      baseNo,
      session,
      versions,
      current,
      original,
      latest,
      hasConfirmedSupplement: !!current && !!original && current.row.id !== original.row.id && (current.no > original.no || current.targetNo > 0),
    })
  }
  return cases
}

/** 落盘时把一组读数的版次资格写正：新确认版现行，旧版转历史。 */
export function reconcileReadingRows(
  readingRows: EntryRow[],
  baseNo: string,
  adopted: VersionInfo,
  original: VersionInfo | undefined,
): EntryRow[] {
  let changed = false
  const next = readingRows.map((row) => {
    const info = rowVersionInfo(row)
    if (info.baseNo !== baseNo) return row
    const isAdopted = Number(row.id) === Number(adopted.row.id)
    const isOld = original ? Number(row.id) === Number(original.row.id) : info.no < adopted.no
    if (isAdopted) {
      const patch: EntryRow = {
        ...row,
        status: '已确认',
        pending: false,
        abnormal: false,
        现行资格: '现行',
        补订登记号: baseNo,
      }
      if (original?.label && !text(row['补订版次'])) patch['补订版次'] = original.label
      if (JSON.stringify(patch) !== JSON.stringify(row)) changed = true
      return patch
    }
    if (isOld && (row.status === '已确认' || row.status === '历史')) {
      const patch: EntryRow = { ...row, status: '历史', pending: false, abnormal: false, 现行资格: '历史' }
      if (JSON.stringify(patch) !== JSON.stringify(row)) changed = true
      return patch
    }
    return row
  })
  return changed ? next : readingRows
}

/** 普通确认动作的领域守卫：历史版次（含按版次高低推导出的旧版）不得经普通确认回到现行。 */
export function guardReadingConfirm(rows: EntryRow[], id: number): ActionGate {
  const row = rows.find((r) => Number(r.id) === id)
  if (!row) return { ok: false, message: `没有找到编号为 ${id} 的全站仪读数` }
  const info = rowVersionInfo(row)
  const group = groupReadingCases(rows).get(info.baseNo)
  const version = group?.versions.find((v) => Number(v.row.id) === id)
  const qualification = version?.qualification ?? info.qualification
  if (row.status === '历史' || qualification === '历史') {
    return {
      ok: false,
      message: `${info.baseNo}${info.label ? ` ${info.label}` : ''} 已转为历史版次，原读数继续可查，但不能经普通「确认记录」恢复现行；本次补订交付请从数据交付中同一原报告号的「确认记录」办理。`,
    }
  }
  return { ok: true }
}

/** 生成读数表格里的「版本与补订」摘要与资格标签。 */
export function readingLineage(row: EntryRow, rows: EntryRow[]): { text: string; qualification: Qualification; label: string } {
  const info = rowVersionInfo(row)
  const group = groupReadingCases(rows).get(info.baseNo)
  const version = group?.versions.find((v) => Number(v.row.id) === Number(row.id))
  const qualification = version?.qualification ?? info.qualification
  const parts: string[] = []
  parts.push(info.label || '版次未标注')
  if (info.targetLabel) parts.push(`补订 ${info.baseNo} ${info.targetLabel}`)
  else if (group && group.original && version && Number(group.original.row.id) !== Number(row.id) && qualification === '历史') {
    parts.push(`被 ${group.current?.label ?? '新版'} 接替`)
  }
  if (qualification === '现行' && group?.current && Number(group.current.row.id) === Number(row.id)) {
    parts.push('现行资格')
  }
  return { text: parts.join(' · '), qualification, label: info.label }
}

/** 数据交付表格里的「补订交付凭据」摘要。 */
export function deliveryCredential(row: EntryRow, all: Record<string, EntryRow[]>): string {
  if (isSupplementArtifactRow(row)) {
    const kind = normalizePath(row['补订方式']) || (String(row['交件类型']).includes('替代') ? 'replace' : 'errata')
    return kind === 'replace'
      ? `替代报告（自有报告号）：${text(row['登记编号'])}，替代 ${text(row['原报告号']) || '原报告'}`
      : `勘误凭据：${text(row['登记编号'])}，挂原号 ${text(row['原报告号']) || '原报告'}`
  }
  const caseView = buildSupplementCase(row, all)
  if (caseView.state === 'done') {
    if (caseView.path === 'replace' && caseView.replacement) {
      return `已替代 → ${caseView.replacement.credentialNo}（V2 ${caseView.replacement.adoptedDistance} m）`
    }
    if (caseView.errata) {
      return `已办勘误 ${caseView.errata.credentialNo}（原号现行，V2 ${caseView.errata.adoptedDistance} m）`
    }
  }
  if (caseView.supplementable) {
    return `待办补订：${caseView.reading?.baseNo} ${caseView.reading?.current?.label ?? 'V2'} 已确认`
  }
  return '—'
}

export interface ActionGate {
  ok: boolean
  message?: string
}

/* ------------------------------------------------------------------ */
/* 交付单 -> 读数案卷 的关联                                              */
/* ------------------------------------------------------------------ */

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function tokenInText(token: string, textValue: string): boolean {
  if (!token) return false
  const re = new RegExp(`(^|[^A-Za-z0-9-])${escapeRegExp(token)}($|[^A-Za-z0-9-])`)
  return re.test(textValue)
}

export interface PackLink {
  baseNo: string
  kind: 'explicit' | 'token' | 'prefix' | 'suffix'
}

export function linkPackToReading(pack: EntryRow, readingRows: EntryRow[]): PackLink | null {
  const cases = groupReadingCases(readingRows)
  const bases = [...cases.keys()].sort((a, b) => b.length - a.length)
  if (bases.length === 0) return null

  // 1) 交付单上的显式关联字段
  for (const key of PACK_LINK_KEYS) {
    const value = text(pack[key])
    if (!value) continue
    for (const base of bases) {
      if (value === base || tokenInText(base, value)) return { baseNo: base, kind: 'explicit' }
    }
    // 字段值可能直接是 RD-S30 V2 这类带版次写法
    const parsedBase = baseRegistrationNo(value)
    if (cases.has(parsedBase)) return { baseNo: parsedBase, kind: 'explicit' }
  }

  // 2) 任意字段文本里出现已知读数登记号
  const haystack = Object.values(pack).map((v) => text(v)).join('\n')
  for (const base of bases) {
    if (tokenInText(base, haystack)) return { baseNo: base, kind: 'token' }
  }

  // 3) 编号约定：DP-S30 -> RD-S30（DP 报告号与 RD 读数登记号同序号）
  const packNo = text(pack['登记编号'])
  if (packNo) {
    const converted = packNo.replace(/^DP([-_]?)/i, 'RD$1')
    const convBase = baseRegistrationNo(converted)
    if (cases.has(convBase)) return { baseNo: convBase, kind: 'prefix' }

    // 4) 尾段序号相同：DP-S30 / RD-S30 共享 S30
    const tail = packNo.match(/([A-Za-z]+-?\d+)$/)?.[1]
    if (tail) {
      const hit = bases.find((b) => b.endsWith(tail) || b.includes(tail))
      if (hit) return { baseNo: hit, kind: 'suffix' }
    }
  }
  return null
}

/** 该 datapack 行本身是不是补订交件（勘误件 / 替代报告）台账行。
 *  注意：已办完的「原报告单」也带补订方式字段，但它没有交件类型/原报告号，不能算交件行。 */
export function isSupplementArtifactRow(row: EntryRow): boolean {
  return !!text(row['交件类型']) || !!text(row['原报告号'])
}

/** 该原交付单是否已经办完补订。 */
export function isSupplementDonePack(row: EntryRow): boolean {
  return text(row['补订办理状态']) === '已办' || row.status === '已替代'
}

/* ------------------------------------------------------------------ */
/* 凭据编号与台账行构造                                                  */
/* ------------------------------------------------------------------ */

export function todayText(now: Date = new Date()): string {
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function nextCredentialNo(
  originalReportNo: string,
  path: CorrectionPath,
  packRows: EntryRow[],
): string {
  const prefix = path === 'errata' ? `${originalReportNo}-勘误` : `${originalReportNo}-R`
  const used = new Set<string>()
  for (const row of packRows) {
    const no = text(row['登记编号']) || text(row['凭据编号']) || text(row['勘误编号']) || text(row['替代报告号'])
    if (no.startsWith(prefix)) used.add(no)
  }
  for (let seq = 1; seq < 1000; seq += 1) {
    const candidate = path === 'errata' ? `${prefix}${String(seq).padStart(2, '0')}` : `${prefix}${String(seq).padStart(2, '0')}`
    if (!used.has(candidate)) return candidate
  }
  return `${prefix}${Date.now()}`
}

function distanceOf(v: VersionInfo | null | undefined): string {
  if (!v) return '—'
  return firstKey(v.row, DISTANCE_KEYS) || '—'
}

function anglesOf(v: VersionInfo): string {
  const h = text(v.row['水平角'])
  const vAngle = text(v.row['垂直角'])
  return [h && `水平角 ${h}`, vAngle && `垂直角 ${vAngle}`].filter(Boolean).join('；') || '—'
}

export function buildArtifactInfo(
  path: CorrectionPath,
  artifactRow: EntryRow,
  reading: ReadingCase,
  original: VersionInfo,
  adopted: VersionInfo,
): ArtifactInfo {
  const credentialNo = text(artifactRow['登记编号'])
  return {
    kind: path,
    row: artifactRow,
    credentialNo,
    reportNo: credentialNo,
    title: path === 'errata' ? `勘误件 ${credentialNo}` : `替代报告 ${credentialNo}`,
    filename: path === 'errata' ? `${credentialNo}-勘误交件.html` : `${credentialNo}-替代报告.html`,
    adoptedLabel: adopted.label || 'V2',
    adoptedDistance: distanceOf(adopted),
    beforeDistance: distanceOf(original),
  }
}

/* ------------------------------------------------------------------ */
/* 报告模型（屏幕查阅 + 下载 HTML 交件）                                 */
/* ------------------------------------------------------------------ */

function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

interface ReportShellInput {
  title: string
  reportNo: string
  issuedAt: string
  receiver: string
  owner: string
  packRow: EntryRow | null
  inheritance?: string
  body: string
}

function reportShell(model: ReportShellInput): string {
  const rows = model.packRow
    ? Object.entries(model.packRow)
        .filter(([key]) => key !== 'id')
        .map(([key, value]) => `<tr><th>${esc(key)}</th><td>${esc(value)}</td></tr>`)
        .join('')
    : ''
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>${esc(model.title)}</title>
<style>
body{font-family:"PingFang SC","Microsoft YaHei",sans-serif;color:#192e27;max-width:860px;margin:32px auto;padding:0 24px;line-height:1.8}
h1{font-size:24px;border-bottom:3px solid #175849;padding-bottom:10px}
h2{font-size:17px;color:#175849;margin-top:28px}
table{width:100%;border-collapse:collapse;margin:12px 0;font-size:14px}
th,td{border:1px solid #cfdbd5;padding:8px 10px;text-align:left;vertical-align:top}
th{background:#e6ede7;width:180px;white-space:nowrap}
.badge{display:inline-block;background:#dce9cc;color:#163e32;border-radius:999px;padding:2px 12px;font-size:13px;margin-left:8px}
.warn{background:#fdf3e3;color:#8a5a12;border:1px solid #e6c98f;border-radius:8px;padding:10px 14px}
.decl{background:#f4f7f2;border-left:4px solid #708c70;padding:10px 14px;margin:10px 0}
.muted{color:#50665e;font-size:12px}
</style></head><body>
<h1>${esc(model.title)}<span class="badge">${esc(model.reportNo)}</span></h1>
<p class="muted">出具日期：${esc(model.issuedAt)}　接收单位：${esc(model.receiver || '—')}　负责人：${esc(model.owner || '—')}</p>
${model.inheritance ? `<p class="warn">${esc(model.inheritance)}</p>` : ''}
${model.body}
<h2>台账记录原文</h2><table>${rows}</table>
<p class="muted">本交件由测绘数据台本地数据层生成，内容与数据交付台账一致。</p>
</body></html>`
}

function versionTable(reading: ReadingCase | null, focus: VersionInfo | null): string {
  if (!reading) return '<p>未关联读数版本。</p>'
  const rows = reading.versions
    .map((v) => {
      const mark = focus && v.row.id === focus.row.id ? ' <strong>（本件采用）</strong>' : ''
      return `<tr><th>${esc(v.baseNo)} ${esc(v.label || '版次未知')}${mark}</th><td>${esc(distanceOf(v))} m</td><td>${esc(anglesOf(v))}</td><td>${esc(v.status)}／${esc(v.qualification)}</td><td>${esc(v.targetLabel ? `补订 ${v.baseNo} ${esc(v.targetLabel)}` : '原始版次')}</td></tr>`
    })
    .join('')
  return `<table><thead><tr><th>读数版次</th><th>斜距</th><th>水平/垂直角</th><th>状态/资格</th><th>补订注明</th></tr></thead><tbody>${rows}</tbody></table>`
}

export function buildOriginalReport(
  pack: EntryRow,
  reading: ReadingCase | null,
  issuedAt: string,
  donePath?: CorrectionPath,
  artifact?: ArtifactInfo,
): ReportModel {
  const reportNo = text(pack['登记编号']) || 'DP-UNKNOWN'
  const focus = reading?.original ?? reading?.current ?? null
  const corrections: { field: string; before: string; after: string }[] = []
  if (reading?.original && reading?.current && reading.current.row.id !== reading.original.row.id) {
    const before = distanceOf(reading.original)
    const after = distanceOf(reading.current)
    if (before && after && before !== '—' && after !== '—') corrections.push({ field: '斜距', before: `${before} m`, after: `${after} m` })
  }
  const declarations: string[] = [
    `本报告为原报告号 ${reportNo} 的原始交付件，对应同一测次的全站仪读数 ${reading?.baseNo ?? ''} ${focus?.label ?? ''}，斜距 ${distanceOf(focus)} m。`,
    '原报告已确认交付，原文内容保留可核对；任何补订更正均以本次确认办理的勘误件或替代报告为准，旧确认不冒充新版已交。',
  ]
  if (donePath === 'errata' && artifact) {
    declarations.push(`本报告号下已签发勘误件 ${artifact.credentialNo}，当前在原号 ${reportNo} 下核对到的现行更正为：斜距 ${artifact.beforeDistance} m → ${artifact.adoptedDistance} m（采用 ${reading?.current?.label ?? 'V2'}）。`)
  }
  if (donePath === 'replace' && artifact) {
    declarations.push(`本报告 ${reportNo} 的现行交付状态已转为「已替代」，替代报告号 ${artifact.credentialNo} 为接收方现行验件依据；本件仅用于核对旧报告原文与继承关系。`)
  }
  const inheritance = donePath === 'replace' && artifact
    ? `继承关系：${reportNo}（原报告 V1，${distanceOf(reading?.original)} m）→ ${artifact.credentialNo}（替代报告，采用 ${reading?.current?.label ?? 'V2'}，${artifact.adoptedDistance} m）`
    : donePath === 'errata' && artifact
      ? `更正关系：${reportNo} 原报告 + 勘误件 ${artifact.credentialNo}（同一报告号下的独立凭据）`
      : undefined

  const body = `
<h2>一、原报告内容</h2>
${versionTable(reading, focus)}
${corrections.length ? `<h2>二、现场复测补订更正</h2><table><thead><tr><th>更正项</th><th>原 V1</th><th>复测 V2</th></tr></thead><tbody>${corrections.map((c) => `<tr><th>${esc(c.field)}</th><td>${esc(c.before)}</td><td>${esc(c.after)}</td></tr>`).join('')}</tbody></table>` : ''}
<h2>三、交付声明</h2>${declarations.map((d) => `<p class="decl">${esc(d)}</p>`).join('')}`

  const model: ReportModel = {
    ref: reportNo,
    kind: 'original',
    title: `${reportNo} 全站仪读数原报告（V1 原文）`,
    reportNo,
    issuedAt,
    receiver: text(pack['接收单位']),
    owner: text(pack['负责人']),
    packRow: pack,
    readingCase: reading,
    primaryVersion: focus,
    secondaryVersion: reading?.current ?? null,
    corrections,
    declarations,
    credentialNo: donePath ? artifact?.credentialNo : undefined,
    inheritance,
    filename: `${reportNo}-原报告-V1.html`,
    bodyHtml: reportShell({
      title: `${reportNo} 全站仪读数原报告`,
      reportNo,
      issuedAt,
      receiver: text(pack['接收单位']),
      owner: text(pack['负责人']),
      packRow: pack,
      inheritance,
      body,
    }),
  }
  return model
}

export function buildCorrectionReport(
  path: CorrectionPath,
  artifactRow: EntryRow,
  pack: EntryRow | null,
  reading: ReadingCase | null,
  issuedAt: string,
): ReportModel {
  const credentialNo = text(artifactRow['登记编号'])
  const originalReportNo = text(artifactRow['原报告号']) || text(pack?.['登记编号']) || ''
  const adopted = reading?.current
  const original = reading?.original
  const before = distanceOf(original)
  const after = distanceOf(adopted)
  const annotationBase = text(artifactRow['采用读数登记号']) || reading?.baseNo || ''
  const adoptedLabel = text(artifactRow['采用版次']) || adopted?.label || 'V2'
  const targetLabel = text(artifactRow['补订前版次']) || original?.label || 'V1'

  const isErrata = path === 'errata'
  const title = isErrata
    ? `${originalReportNo} 勘误件（${credentialNo}）`
    : `替代报告 ${credentialNo}`
  const declarations = isErrata
    ? [
        `本勘误件是原报告号 ${originalReportNo} 项下的独立更正凭据（勘误编号 ${credentialNo}），常用报告号仍为 ${originalReportNo}；接收方在原号核对当前勘误件。`,
        `本次现场复测补订注明：补订读数登记号 ${annotationBase}，补订版次 ${targetLabel}，本次采用版次 ${adoptedLabel}。`,
        `更正内容：斜距由 ${before} m 更正为 ${after} m；两版属于同一测次，当前交给接收方的读数为 ${adoptedLabel} 的 ${after} m。`,
        `原报告 ${originalReportNo} 的 V1 原文继续可按原文核对；本勘误件与原报告共同构成现行交件，不改变原报告号。`,
      ]
    : [
        `本件为有独立报告号的替代报告（替代报告号 ${credentialNo}），替代原报告 ${originalReportNo}。`,
        `本次现场复测补订注明：补订读数登记号 ${annotationBase}，补订版次 ${targetLabel}，本次采用版次 ${adoptedLabel}。`,
        `更正内容：斜距由 ${before} m 更正为 ${after} m；两版属于同一测次，当前交给接收方的读数为 ${adoptedLabel} 的 ${after} m。`,
        `自本件签发起，原报告 ${originalReportNo} 的现行交付状态转为「已替代」；接收方只凭替代报告号 ${credentialNo} 办理现行验件，${originalReportNo} 仅用于核对旧报告原文与继承关系。`,
      ]
  const inheritance = isErrata
    ? `更正关系：${originalReportNo}（原报告）+ ${credentialNo}（勘误凭据），现行值 ${after} m（${adoptedLabel}）`
    : `继承关系：${originalReportNo}（已替代，V1 ${before} m）→ ${credentialNo}（现行替代报告，${adoptedLabel} ${after} m）`

  const receiver = text(artifactRow['接收单位']) || text(pack?.['接收单位'])
  const owner = text(artifactRow['负责人']) || text(pack?.['负责人'])

  const body = `
<h2>一、补订依据</h2>
<table>
<tr><th>补订读数登记号</th><td>${esc(annotationBase)}</td></tr>
<tr><th>被补订版次</th><td>${esc(targetLabel)}（斜距 ${esc(before)} m）</td></tr>
<tr><th>采用版次</th><td>${esc(adoptedLabel)}（斜距 ${esc(after)} m，状态：已确认）</td></tr>
<tr><th>测次</th><td>${esc(reading?.session || text(artifactRow['测次编号']) || '同一测次')}</td></tr>
</table>
<h2>二、更正内容</h2>
<table><thead><tr><th>项目</th><th>原 ${esc(targetLabel)}</th><th>复测补订 ${esc(adoptedLabel)}</th><th>差值</th></tr></thead>
<tbody><tr><th>斜距</th><td>${esc(before)} m</td><td>${esc(after)} m</td><td>${esc(deltaText(before, after))}</td></tr></tbody></table>
${versionTable(reading, adopted ?? null)}
<h2>三、交付声明</h2>${declarations.map((d) => `<p class="decl">${esc(d)}</p>`).join('')}`

  const model: ReportModel = {
    ref: credentialNo,
    kind: isErrata ? 'errata' : 'replacement',
    title,
    reportNo: isErrata ? originalReportNo : credentialNo,
    issuedAt,
    receiver,
    owner,
    packRow: artifactRow,
    readingCase: reading,
    primaryVersion: adopted ?? null,
    secondaryVersion: original ?? null,
    corrections: [{ field: '斜距', before: `${before} m`, after: `${after} m` }],
    declarations,
    credentialNo,
    inheritance,
    filename: isErrata ? `${credentialNo}-勘误交件.html` : `${credentialNo}-替代报告.html`,
    bodyHtml: reportShell({
      title,
      reportNo: isErrata ? `${originalReportNo} / ${credentialNo}` : credentialNo,
      issuedAt,
      receiver,
      owner,
      packRow: artifactRow,
      inheritance,
      body,
    }),
  }
  return model
}

function deltaText(before: string, after: string): string {
  const b = Number(before)
  const a = Number(after)
  if (!Number.isFinite(b) || !Number.isFinite(a)) return '—'
  const delta = a - b
  return `${delta >= 0 ? '+' : ''}${delta.toFixed(3)} m`
}

export function buildPlainReport(row: EntryRow, issuedAt: string): ReportModel {
  const reportNo = text(row['登记编号']) || `ROW-${row.id}`
  const body = `<h2>记录内容</h2><table>${Object.entries(row)
    .filter(([key]) => key !== 'id')
    .map(([key, value]) => `<tr><th>${esc(key)}</th><td>${esc(value)}</td></tr>`)
    .join('')}</table>`
  return {
    ref: reportNo,
    kind: 'plain',
    title: `${text(row['交付内容']) || reportNo} 交付记录`,
    reportNo,
    issuedAt,
    receiver: text(row['接收单位']),
    owner: text(row['负责人']),
    packRow: row,
    readingCase: null,
    primaryVersion: null,
    corrections: [],
    declarations: [],
    filename: `${reportNo}-交付记录.html`,
    bodyHtml: reportShell({
      title: `${reportNo} 交付记录`,
      reportNo,
      issuedAt,
      receiver: text(row['接收单位']),
      owner: text(row['负责人']),
      packRow: row,
      body,
    }),
  }
}

/* ------------------------------------------------------------------ */
/* 案卷装配（供对话框 / 服务层使用）                                      */
/* ------------------------------------------------------------------ */

export function buildSupplementCase(pack: EntryRow, all: Record<string, EntryRow[]>): SupplementCase {
  const packRows = all['datapack'] ?? []
  const readingRows = all['tsreading'] ?? []
  const originalReportNo = text(pack['登记编号']) || `DP-${pack.id}`
  const link = linkPackToReading(pack, readingRows)
  const reading = link ? groupReadingCases(readingRows).get(link.baseNo) ?? null : null

  const done = isSupplementDonePack(pack)
  const path = normalizePath(pack['补订方式']) || (done ? 'errata' : '')
  let errata: ArtifactInfo | undefined
  let replacement: ArtifactInfo | undefined

  const artifactRows = packRows.filter((r) => text(r['原报告号']) === originalReportNo || text(r['关联原报告号']) === originalReportNo)
  for (const ar of artifactRows) {
    const kind = normalizePath(ar['补订方式']) || (text(ar['交件类型']).includes('替代') ? 'replace' : text(ar['交件类型']).includes('勘误') ? 'errata' : '')
    if (!kind || !reading || !reading.original || !reading.current) continue
    const info = buildArtifactInfo(kind, ar, reading, reading.original, reading.current)
    if (kind === 'errata') errata = info
    else replacement = info
  }
  // 台账单上直接记录的凭据号也能找回交件行
  if (!errata && text(pack['勘误件号'])) {
    const ar = packRows.find((r) => text(r['登记编号']) === text(pack['勘误件号']))
    if (ar && reading?.original && reading.current) errata = buildArtifactInfo('errata', ar, reading, reading.original, reading.current)
  }
  if (!replacement && text(pack['替代报告号'])) {
    const ar = packRows.find((r) => text(r['登记编号']) === text(pack['替代报告号']))
    if (ar && reading?.original && reading.current) replacement = buildArtifactInfo('replace', ar, reading, reading.original, reading.current)
  }

  const issuedAt = todayText()
  const originalReport = buildOriginalReport(pack, reading, issuedAt, done ? (path || 'errata') : undefined, errata || replacement)
  let currentReport: ReportModel | undefined
  if (errata) currentReport = buildCorrectionReport('errata', errata.row, pack, reading, issuedAt)
  else if (replacement) currentReport = buildCorrectionReport('replace', replacement.row, pack, reading, issuedAt)

  let blocker = ''
  let supplementable = false
  if (link && reading) {
    // 最新版次尚未确认（典型：V2 待确认，V1 仍现行）：不得提前交付新版。
    const pendingNewer =
      !!reading.latest && !!reading.current &&
      Number(reading.latest.row.id) !== Number(reading.current.row.id) &&
      reading.latest.status !== '已确认'
    if (pendingNewer) {
      blocker = `补订采用的 ${reading.baseNo} ${reading.latest?.label ?? '新版'} 尚待确认；${reading.current?.label ?? '旧版'} 保持现行资格，不能提前交付 ${reading.latest?.label ?? 'V2'}。`
    } else if (!reading.current || reading.current.status !== '已确认') {
      blocker = `补订采用的 ${reading.baseNo} 新版次尚待确认；旧版仍保持现行资格，不能提前交付。`
    } else if (!reading.original || Number(reading.current.row.id) === Number(reading.original.row.id)) {
      blocker = '未找到本次补订对应的原版次（复测记录需注明补订的读数登记号和版次）。'
    } else {
      supplementable = true
    }
  }

  return {
    packRow: pack,
    packId: Number(pack.id),
    originalReportNo,
    receiver: text(pack['接收单位']),
    owner: text(pack['负责人']),
    linkKind: link?.kind ?? 'none',
    reading,
    supplementable,
    blocker,
    state: done || errata || replacement ? 'done' : 'pending',
    path: errata ? 'errata' : replacement ? 'replace' : path || undefined,
    errata,
    replacement,
    originalReport,
    currentReport,
  }
}

/** 按 datapack 行 id 或报告/凭据号找到报告模型。 */
export function buildReportByRef(ref: string | number, all: Record<string, EntryRow[]>): ReportModel | null {
  const packRows = all['datapack'] ?? []
  const key = String(ref)
  const row = packRows.find((r) => Number(r.id) === Number(ref)) ?? packRows.find((r) => text(r['登记编号']) === key)
  if (!row) return null
  const issuedAt = todayText()
  if (isSupplementArtifactRow(row)) {
    const path = normalizePath(row['补订方式']) || (text(row['交件类型']).includes('替代') ? 'replace' : 'errata')
    const originalNo = text(row['原报告号'])
    const originPack = packRows.find((r) => text(r['登记编号']) === originalNo) ?? null
    const link = originPack ? linkPackToReading(originPack, all['tsreading'] ?? []) : linkPackToReading(row, all['tsreading'] ?? [])
    const reading = link ? groupReadingCases(all['tsreading'] ?? []).get(link.baseNo) ?? null : null
    return buildCorrectionReport(path, row, originPack, reading, issuedAt)
  }
  // 原报告台账行的「查阅报告」返回该原号自己的 V1 原文报告（已办时含勘误/替代继承说明）。
  return buildSupplementCase(row, all).originalReport
}
