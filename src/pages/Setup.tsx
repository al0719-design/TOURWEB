import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { enablePush, pushBlocker } from '../lib/push'

const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent)
const isStandalone =
  window.matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone === true

type Step = { key: string; title: string; why: string; ask?: () => Promise<unknown> }

const steps: Step[] = [
  {
    key: 'home',
    title: '加入主畫面',
    why: isIos
      ? 'iPhone 要從主畫面打開才收得到提醒：按 Safari 下方「分享」→「加入主畫面」，之後從主畫面圖示開啟。'
      : '按瀏覽器選單中的「加到主畫面」或「安裝應用程式」，用起來會像 App。',
  },
  {
    key: 'notify', title: '通知',
    why: !('Notification' in window)
      ? (isIos ? 'iPhone 只有從主畫面圖示開啟時才能開通知。請先加入主畫面，再從圖示開啟後到「設定 → 通知提醒」開啟。' : '這個瀏覽器不支援通知。')
      : '提醒填入境申報、預辦登機、退稅、班機起飛、訂位時間。',
    ask: pushBlocker() ? undefined : () => enablePush().catch((e) => alert(e.message)),
  },
  {
    key: 'geo', title: '定位', why: '打卡、附近推薦、導航從目前位置出發。',
    ask: () => new Promise((res) => navigator.geolocation.getCurrentPosition(res, res)),
  },
  {
    key: 'camera', title: '相機', why: '拍菜單翻譯、拍收據、拍票券。',
    ask: () => navigator.mediaDevices.getUserMedia({ video: true }).then((s) => s.getTracks().forEach((t) => t.stop())),
  },
  {
    key: 'mic', title: '麥克風', why: '語音翻譯（按住說話，錄音不存檔）。',
    ask: () => navigator.mediaDevices.getUserMedia({ audio: true }).then((s) => s.getTracks().forEach((t) => t.stop())),
  },
]

/** 權限設定引導：一張卡一個權限，可略過 */
export default function Setup() {
  const { tripId } = useParams()
  const nav = useNavigate()
  const [i, setI] = useState(isStandalone ? 1 : 0)
  const step = steps[i]
  const next = () => (i + 1 < steps.length ? setI(i + 1) : nav(`/trip/${tripId}`, { replace: true }))

  return (
    <div className="page center">
      <div className="dots">{steps.map((s, n) => <span key={s.key} className={n === i ? 'on' : ''} />)}</div>
      <div className="card setup">
        <h2>{step.title}</h2>
        <p>{step.why}</p>
        {step.ask && (
          <button className="btn primary big" onClick={async () => { try { await step.ask!() } catch { /* 使用者拒絕也繼續 */ } next() }}>
            允許
          </button>
        )}
        <button className="btn ghost" onClick={next}>{step.ask ? '略過' : '下一步'}</button>
      </div>
    </div>
  )
}
