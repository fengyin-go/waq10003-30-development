import { allRows, saveStore } from '@/data/local-store'
import type { EntryRow } from '@/data/types'
import {
  buildReportByRef,
  buildSupplementCase,
  groupReadingCases,
  isSupplementDonePack,
  nextCredentialNo,
  reconcileReadingRows,
  todayText,
  type CorrectionPath,
  type ReportModel,
  type SupplementCase,
} from '@/domain/supplement'

export interface CompleteSupplementResult {
  ok: boolean
  message: string
  idempotent: boolean
  caseView?: SupplementCase
  artifactReport?: ReportModel
}

/** 读取某张数据交付单的补订案卷（同步读本地缓存，不做重活）。 */
export function getSupplementCase(packId: number): SupplementCase | null {
  const pack = (allRows()['datapack'] ?? []).find((row) => Number(row.id) === Number(packId))
  if (!pack) return null
  return buildSupplementCase(pack, allRows())
}

/** 按行 id 或报告/凭据号取报告模型。 */
export function getDeliveryReport(ref: string | number): ReportModel | null {
  return buildReportByRef(ref, allRows())
}

function maxId(rows: EntryRow[]): number {
  return Math.max(0, ...rows.map((row) => Number(row.id) || 0))
}

/**
 * 在 DP-S30 原单的「确认记录」里实际办理补订交付。
 * 两种更正方式二选一；同一补订重复调用只生效一次（幂等），不会产生第二份现行交件。
 */
export function completeSupplementDelivery(packId: number, path: CorrectionPath): CompleteSupplementResult {
  const store = allRows()
  const packRows = [...(store['datapack'] ?? [])]
  const packIndex = packRows.findIndex((row) => Number(row.id) === Number(packId))
  if (packIndex < 0) {
    return { ok: false, message: `没有找到编号为 ${packId} 的数据交付单`, idempotent: false }
  }
  const pack = packRows[packIndex]
  const originalReportNo = String(pack['登记编号'] ?? `DP-${packId}`)

  // 幂等：已办过的补订直接回返既有交件，绝不重复签发。
  if (isSupplementDonePack(pack)) {
    const caseView = buildSupplementCase(pack, store)
    const chosen: CorrectionPath = caseView.path ?? (pack['补订方式'] === '替代' ? 'replace' : 'errata')
    const info = chosen === 'replace' ? caseView.replacement : caseView.errata
    const report = caseView.currentReport
    return {
      ok: true,
      idempotent: true,
      message: `该补订已按「${chosen === 'replace' ? '替代报告' : '勘误件'}」办理完成（凭据 ${info?.credentialNo ?? '—'}），重复确认不重复签发；当前交件为 ${caseView.reading?.current?.label ?? 'V2'} 的 ${info?.adoptedDistance ?? caseView.reading?.current?.row['斜距'] ?? ''} m。`,
      caseView,
      artifactReport: report,
    }
  }

  const caseView = buildSupplementCase(pack, store)
  if (!caseView.reading || caseView.linkKind === 'none') {
    return { ok: false, idempotent: false, message: '该交付单没有关联到任何全站仪读数登记，不能办理读数补订交付。' }
  }
  const reading = caseView.reading
  const adopted = reading?.current
  const original = reading?.original

  // V2 还在待确认时，V1 保持现行资格，但不能提前交付 V2。
  const pendingNewer =
    !!reading?.latest && !!reading.current &&
    Number(reading.latest.row.id) !== Number(reading.current.row.id) &&
    reading.latest.status !== '已确认'
  if (pendingNewer) {
    return {
      ok: false,
      idempotent: false,
      message: `${reading.baseNo} ${reading.latest?.label ?? 'V2'} 尚待确认，${reading.current?.label ?? 'V1'} 仍为现行版次，不能提前交付待确认的补订版。`,
    }
  }

  if (!adopted || adopted.status !== '已确认') {
    return {
      ok: false,
      idempotent: false,
      message: `补订采用的 ${reading.baseNo} 新版次尚未确认：${original?.label ?? 'V1'} 仍保持现行资格，不能提前交付 ${adopted?.label ?? 'V2'}。`,
    }
  }
  if (!original || Number(original.row.id) === Number(adopted.row.id)) {
    return { ok: false, idempotent: false, message: '缺少被补订的原版次记录，无法注明补订的读数登记号和版次。' }
  }
  // 不相干读数防护：采用版次必须与原单关联到同一登记号案卷。
  if (adopted.baseNo !== reading.baseNo || original.baseNo !== reading.baseNo) {
    return { ok: false, idempotent: false, message: '只能补订本交付单关联的读数登记号，已确认的不相干读数不能用来补订这个原件。' }
  }

  const issuedAt = todayText()
  const credentialNo = nextCredentialNo(originalReportNo, path, packRows)
  const adoptedDistance = String(adopted.row['斜距'] ?? '—')
  const beforeDistance = String(original.row['斜距'] ?? '—')
  const receiver = String(pack['接收单位'] ?? '')
  const owner = String(pack['负责人'] ?? '')

  // 1) 读数台账：V2 接现任行，V1 转历史（原文内容不动，仅资格/状态落正）。
  const reconciledTs = reconcileReadingRows(store['tsreading'] ?? [], reading.baseNo, adopted, original)

  // 2) 数据交付台账：追加独立凭据行 + 更新原报告单状态。
  const artifactId = maxId(packRows) + 1
  const annotation = `补订读数登记号 ${reading.baseNo}；补订版次 ${original.label || 'V1'}；采用版次 ${adopted.label || 'V2'}；斜距 ${beforeDistance} m 更正为 ${adoptedDistance} m；同一测次复测`
  const artifact: EntryRow = {
    id: artifactId,
    status: '已确认',
    pending: false,
    abnormal: false,
    交付内容:
      path === 'errata'
        ? `${originalReportNo} 勘误件：${reading.baseNo} ${original.label || 'V1'}→${adopted.label || 'V2'} 斜距 ${beforeDistance}→${adoptedDistance} m`
        : `${credentialNo} 替代报告：替代 ${originalReportNo}，采用 ${reading.baseNo} ${adopted.label || 'V2'} 斜距 ${adoptedDistance} m`,
    接收单位: receiver,
    交付日期: issuedAt,
    登记编号: credentialNo,
    关联读数登记号: reading.baseNo,
    负责人: owner,
    生效版本: adopted.label || 'V2',
    附注: annotation,
    // 补订交付的结构化凭据字段
    交件类型: path === 'errata' ? '勘误件' : '替代报告',
    补订方式: path === 'errata' ? '勘误' : '替代',
    原报告号: originalReportNo,
    勘误编号: path === 'errata' ? credentialNo : '',
    替代报告号: path === 'replace' ? credentialNo : '',
    关联原报告号: originalReportNo,
    采用读数登记号: reading.baseNo,
    采用版次: adopted.label || 'V2',
    补订前版次: original.label || 'V1',
    补订前斜距: beforeDistance,
    采用斜距: adoptedDistance,
    补订办理状态: '已办',
    办理日期: issuedAt,
  }

  const updatedPack: EntryRow =
    path === 'errata'
      ? {
          ...pack,
          status: '已确认',
          pending: false,
          abnormal: false,
          补订办理状态: '已办',
          补订方式: '勘误',
          勘误件号: credentialNo,
          勘误编号: credentialNo,
          现行交付状态: `原号 ${originalReportNo} 现行有效，含勘误件 ${credentialNo}`,
          采用读数登记号: reading.baseNo,
          采用版次: adopted.label || 'V2',
          采用斜距: adoptedDistance,
          办理日期: issuedAt,
        }
      : {
          ...pack,
          status: '已替代',
          pending: false,
          abnormal: false,
          补订办理状态: '已办',
          补订方式: '替代',
          替代报告号: credentialNo,
          现行交付状态: `已替代：现行凭替代报告号 ${credentialNo} 验件`,
          采用读数登记号: reading.baseNo,
          采用版次: adopted.label || 'V2',
          采用斜距: adoptedDistance,
          办理日期: issuedAt,
        }

  const nextPackRows = [...packRows]
  nextPackRows[packIndex] = updatedPack
  nextPackRows.push(artifact)

  saveStore({ ...store, tsreading: reconciledTs, datapack: nextPackRows })

  const refreshed = buildSupplementCase(updatedPack, allRows())
  const artifactReport = refreshed.currentReport
  const message =
    path === 'errata'
      ? `补订交付已办完：在原报告号 ${originalReportNo} 下签发勘误件 ${credentialNo}（独立凭据），当前交件为 ${reading.baseNo} ${adopted.label} 的 ${adoptedDistance} m；${original.label} 已转历史，原报告原文仍可核对。`
      : `补订交付已办完：签发替代报告 ${credentialNo}（自有报告号），${originalReportNo} 已转为「已替代」；当前交件为 ${reading.baseNo} ${adopted.label} 的 ${adoptedDistance} m，接收方凭 ${credentialNo} 办理现行验件。`

  return { ok: true, idempotent: false, message, caseView: refreshed, artifactReport }
}

/** 浏览器端下载一份报告模型对应的 HTML 交件。 */
export function downloadReportModel(model: ReportModel): void {
  const blob = new Blob([model.bodyHtml], { type: 'text/html;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = model.filename
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  setTimeout(() => URL.revokeObjectURL(url), 4000)
}

/** 按行 id 或报告/凭据号下载报告 HTML 交件。 */
export function downloadDeliveryReport(ref: string | number): void {
  const model = getDeliveryReport(ref)
  if (!model) throw new Error('没有找到对应的报告交件')
  downloadReportModel(model)
}

/** 下载某张原交付单的指定报告：original=V1 原报告原文；current=本次补订采用的 V2 交件。 */
export function downloadPackReport(packId: number, which: 'original' | 'current'): void {
  const caseView = getSupplementCase(packId)
  if (!caseView) throw new Error('没有找到对应的交付单')
  const model = which === 'original' ? caseView.originalReport : caseView.currentReport
  if (!model) throw new Error(which === 'current' ? '补订交件尚未办理，请先确认办理' : '原报告不存在')
  downloadReportModel(model)
}

/** 供全局调试/验收脚本使用：列出全部补订案卷摘要。 */
export function listSupplementCases(): SupplementCase[] {
  const store = allRows()
  return (store['datapack'] ?? []).map((pack) => buildSupplementCase(pack, store)).filter((c) => c.linkKind !== 'none')
}

/** 启动时把已确认新版导致的版次资格落正（仅在确有变化时写一次）。 */
export function reconcileAllReadingVersions(): number {
  const store = allRows()
  const rows = store['tsreading'] ?? []
  const cases = groupReadingCases(rows)
  let next = rows
  let touched = false
  for (const c of cases.values()) {
    if (!c.current || !c.original || c.current.row.id === c.original.row.id) continue
    const reconciled = reconcileReadingRows(next, c.baseNo, c.current, c.original)
    if (reconciled !== next) {
      next = reconciled
      touched = true
    }
  }
  if (touched) saveStore({ ...store, tsreading: next })
  return touched ? next.length : 0
}
