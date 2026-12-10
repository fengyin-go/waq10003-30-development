/**
 * 轻量定时任务调度：补订记录的打开/装配走定时器任务，
 * 使「点击确认记录」的事件处理保持轻量，不在点击任务里扫描大存档。
 *
 * 每次调度都是一个独立的宏任务（setTimeout 0），并在 window 上留下
 * 与性能时间戳对应的运行日志，便于验收测量「点击 -> 第一项定时任务运行」。
 */

export interface ScheduledTaskRecord {
  name: string
  scheduledAt: number
  ranAt: number | null
}

declare global {
  interface Window {
    __surveyScheduledTasks?: ScheduledTaskRecord[]
  }
}

export function taskLog(): ScheduledTaskRecord[] {
  if (typeof window === 'undefined') return []
  window.__surveyScheduledTasks ??= []
  return window.__surveyScheduledTasks
}

/**
 * 调度一项定时任务。返回 Promise，任务回调执行后 resolve。
 * 回调内只允许做与当前案卷相关的 O(小数据) 工作。
 */
export function scheduleScheduledTask<T>(name: string, task: () => T | Promise<T>, delay = 0): Promise<T> {
  const records = taskLog()
  const record: ScheduledTaskRecord = { name, scheduledAt: typeof performance !== 'undefined' ? performance.now() : Date.now(), ranAt: null }
  records.push(record)
  if (records.length > 200) records.splice(0, records.length - 200)

  return new Promise<T>((resolve, reject) => {
    const run = () => {
      record.ranAt = typeof performance !== 'undefined' ? performance.now() : Date.now()
      try {
        const maybe = task()
        if (maybe && typeof (maybe as Promise<T>).then === 'function') {
          ;(maybe as Promise<T>).then(resolve, reject)
        } else {
          resolve(maybe as T)
        }
      } catch (error) {
        reject(error)
      }
    }
    if (typeof window === 'undefined' || typeof window.setTimeout !== 'function') {
      // 非浏览器环境（vitest node）直接同步执行，保证业务测试可用。
      run()
      return
    }
    window.setTimeout(run, delay)
  })
}
