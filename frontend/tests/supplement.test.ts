import { describe, it, expect, beforeEach } from 'vitest'
import { allRows, saveStore } from '@/data/local-store'
import type { EntryRow } from '@/data/types'
import {
  buildSupplementCase,
  groupReadingCases,
  guardReadingConfirm,
  linkPackToReading,
  parseVersion,
} from '@/domain/supplement'
import { completeSupplementDelivery, getSupplementCase } from '@/api/supplement-service'

function readingRow(id: number, over: Partial<EntryRow>): EntryRow {
  return {
    id,
    status: '已确认',
    pending: false,
    abnormal: false,
    水平角: '120°00′00″',
    垂直角: '89°59′00″',
    斜距: '100.000',
    登记编号: 'RD-S30',
    负责人: '观测员甲',
    生效版本: 'V1',
    附注: '原测次读数',
    ...over,
  }
}

function packRow(id: number, over: Partial<EntryRow> = {}): EntryRow {
  return {
    id,
    status: '已确认',
    pending: false,
    abnormal: false,
    交付内容: 'RD-S30 全站仪读数报告',
    接收单位: '市测绘院接收室',
    交付日期: '2026-11-20',
    登记编号: 'DP-S30',
    负责人: '资料员林岚',
    生效版本: 'V1',
    附注: '原报告已交付',
    ...over,
  }
}

function fixtureStore(): Record<string, EntryRow[]> {
  const tsreading: EntryRow[] = [
    readingRow(1, {}),
    readingRow(2, {
      斜距: '100.014',
      生效版本: 'V2',
      版次: 'V2',
      补订登记号: 'RD-S30',
      补订版次: 'V1',
      附注: '同一测次现场复测',
    }),
    readingRow(3, {
      登记编号: 'RD-OTHER',
      生效版本: 'V1',
      斜距: '999.999',
      附注: '不相干的已确认读数',
    }),
  ]
  const datapack: EntryRow[] = [
    packRow(10),
    packRow(11, { 登记编号: 'DP-OTHER', 交付内容: 'RD-OTHER 报告' }),
  ]
  return { tsreading, datapack }
}

beforeEach(() => {
  saveStore(fixtureStore())
})

describe('读数版本状态流转', () => {
  it('解析版次标签且不误判样例文本', () => {
    expect(parseVersion('V2')).toEqual({ label: 'V2', no: 2 })
    expect(parseVersion('v1')).toEqual({ label: 'V1', no: 1 })
    expect(parseVersion('全站仪读数样例1')).toBeNull()
  })

  it('V2 待确认时 V1 保持现行，V2 不得交付', () => {
    const rows = [
      readingRow(1, {}),
      readingRow(2, {
        status: '待确认', pending: true, abnormal: true, 斜距: '100.014',
        生效版本: 'V2', 补订登记号: 'RD-S30', 补订版次: 'V1',
      }),
    ]
    const cases = groupReadingCases(rows)
    const c = cases.get('RD-S30')!
    expect(c.current?.label).toBe('V1')
    expect(c.versions.find((v) => v.label === 'V1')?.qualification).toBe('现行')
    expect(c.versions.find((v) => v.label === 'V2')?.qualification).toBe('待确认')

    saveStore({ tsreading: rows, datapack: [packRow(10)] })
    const view = getSupplementCase(10)!
    expect(view.supplementable).toBe(false)
    expect(view.blocker).toContain('尚待确认')
    const result = completeSupplementDelivery(10, 'errata')
    expect(result.ok).toBe(false)
  })

  it('V2 确认后推导 V2 现行、V1 历史，历史不能经普通确认回现行', () => {
    const rows = fixtureStore().tsreading
    const cases = groupReadingCases(rows)
    const c = cases.get('RD-S30')!
    expect(c.current?.label).toBe('V2')
    expect(c.original?.label).toBe('V1')
    expect(c.versions.find((v) => v.label === 'V1')?.qualification).toBe('历史')
    const gate = guardReadingConfirm(rows, 1)
    expect(gate.ok).toBe(false)
    expect(gate.message).toContain('历史')
  })

  it('只关联同一登记号；不相干已确认读数不能补订本原件', () => {
    const store = fixtureStore()
    expect(linkPackToReading(store.datapack[0], store.tsreading)?.baseNo).toBe('RD-S30')
    expect(linkPackToReading(store.datapack[1], store.tsreading)?.baseNo).toBe('RD-OTHER')
  })
})

describe('补订交付两种方式与幂等', () => {
  it('勘误路径：原号不变、独立凭据、V1 转历史、当前交件为 100.014', () => {
    const result = completeSupplementDelivery(10, 'errata')
    expect(result.ok).toBe(true)
    expect(result.idempotent).toBe(false)
    const view = getSupplementCase(10)!
    expect(view.state).toBe('done')
    expect(view.path).toBe('errata')
    expect(view.errata?.credentialNo).toBe('DP-S30-勘误01')
    expect(view.errata?.adoptedDistance).toBe('100.014')
    expect(view.errata?.beforeDistance).toBe('100.000')

    const persisted = allRows()
    const pack = persisted.datapack.find((r) => r.id === 10)!
    expect(pack.status).toBe('已确认')
    expect(pack['勘误件号']).toBe('DP-S30-勘误01')
    const errataRow = persisted.datapack.find((r) => r['登记编号'] === 'DP-S30-勘误01')!
    expect(errataRow['交件类型']).toBe('勘误件')
    expect(String(errataRow['附注'])).toContain('补订读数登记号 RD-S30')
    expect(String(errataRow['附注'])).toContain('补订版次 V1')
    expect(String(errataRow['附注'])).toContain('100.014')

    const v1 = persisted.tsreading.find((r) => r.id === 1)!
    const v2 = persisted.tsreading.find((r) => r.id === 2)!
    expect(v1.status).toBe('历史')
    expect(v1['现行资格']).toBe('历史')
    expect(v1['斜距']).toBe('100.000')
    expect(v2.status).toBe('已确认')
    expect(v2['现行资格']).toBe('现行')

    expect(view.currentReport?.bodyHtml).toContain('100.014')
    expect(view.originalReport.bodyHtml).toContain('100.000')
  })

  it('替代路径：新报告号、原单已替代、继承关系可核', () => {
    const result = completeSupplementDelivery(10, 'replace')
    expect(result.ok).toBe(true)
    const view = getSupplementCase(10)!
    expect(view.path).toBe('replace')
    expect(view.replacement?.credentialNo).toBe('DP-S30-R01')
    expect(view.replacement?.adoptedDistance).toBe('100.014')

    const persisted = allRows()
    const pack = persisted.datapack.find((r) => r.id === 10)!
    expect(pack.status).toBe('已替代')
    expect(pack['替代报告号']).toBe('DP-S30-R01')
    const repl = persisted.datapack.find((r) => r['登记编号'] === 'DP-S30-R01')!
    expect(repl['交件类型']).toBe('替代报告')
    expect(repl['原报告号']).toBe('DP-S30')
    expect(view.currentReport?.bodyHtml).toContain('DP-S30-R01')
    expect(view.currentReport?.bodyHtml).toContain('已替代')
    expect(view.originalReport.inheritance).toContain('DP-S30-R01')
  })

  it('重复确认同一补订只生效一次，不产生第二份现行交件', () => {
    const first = completeSupplementDelivery(10, 'errata')
    expect(first.ok).toBe(true)
    const rowsBefore = allRows().datapack.length
    const second = completeSupplementDelivery(10, 'errata')
    expect(second.ok).toBe(true)
    expect(second.idempotent).toBe(true)
    expect(allRows().datapack.length).toBe(rowsBefore)
    const view = getSupplementCase(10)!
    expect(view.errata).toBeDefined()
    expect(view.replacement).toBeUndefined()

    // 已办后改选替代再确认，仍幂等，不追加交件
    const third = completeSupplementDelivery(10, 'replace')
    expect(third.idempotent).toBe(true)
    expect(allRows().datapack.length).toBe(rowsBefore)
  })

  it('无关联的普通交付单不可办理补订', () => {
    const store = fixtureStore()
    const plainPack = packRow(20, { 登记编号: 'DATA-999', 交付内容: '普通数据交付样例' })
    const view = buildSupplementCase(plainPack, { ...store, datapack: [...store.datapack, plainPack] })
    expect(view.linkKind).toBe('none')
    expect(view.supplementable).toBe(false)
  })
})
