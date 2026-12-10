import { createApp } from 'vue'

import App from './App.vue'
import router from './router'
import './styles/global.css'
import {
  completeSupplementDelivery,
  downloadDeliveryReport,
  getDeliveryReport,
  getSupplementCase,
  listSupplementCases,
  reconcileAllReadingVersions,
} from '@/api/supplement-service'

// 验收/调试入口：所有补订办理仍走同一本地数据层与幂等事务。
declare global {
  interface Window {
    SurveyStation?: {
      listSupplementCases: typeof listSupplementCases
      getSupplementCase: typeof getSupplementCase
      completeSupplementDelivery: typeof completeSupplementDelivery
      getDeliveryReport: typeof getDeliveryReport
      downloadDeliveryReport: typeof downloadDeliveryReport
      reconcileReadingVersions: typeof reconcileAllReadingVersions
    }
  }
}

const app = createApp(App)
app.use(router)

if (typeof window !== 'undefined') {
  window.SurveyStation = {
    listSupplementCases,
    getSupplementCase,
    completeSupplementDelivery,
    getDeliveryReport,
    downloadDeliveryReport,
    reconcileReadingVersions: reconcileAllReadingVersions,
  }
  // 存档里若已有「V2 已确认、V1 仍同时显示已确认」的旧状态，挂载前把版次资格落正一次，
  // 使首屏清单即呈现 V1 历史 / V2 现行。
  try {
    reconcileAllReadingVersions()
  } catch {
    // 本地数据异常不应阻塞工作台打开。
  }
}

app.mount('#app')
