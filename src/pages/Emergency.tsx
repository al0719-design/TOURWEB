import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'

interface Insurance { company?: string; phone?: string; policy?: string; note?: string }

/** 錦囊：先準備好的處理步驟，簡潔條列 */
const KITS: { title: string; steps: string[] }[] = [
  {
    title: '🧳 行李沒出來（延誤或遺失）',
    steps: [
      '先別出海關，到行李轉盤旁的航空公司「Baggage Service／手荷物カウンター」。',
      '出示登機證與行李條（託運時貼在登機證或護照上的那張），填「行李事故報告書（PIR）」。',
      '拿到報告書副本與案件編號，拍照存到「票券」。',
      '留下飯店地址、電話與住宿日期，請航空公司找到後直接送到飯店。',
      '等待期間買的盥洗用品、換洗衣物都要留收據，旅平險的「行李延誤」通常可以理賠（依保單）。',
      '國際線依蒙特婁公約，延誤要在拿到行李後 21 天內書面申訴；21 天都沒找到，可以當作遺失求償。',
    ],
  },
  {
    title: '💥 行李破損',
    steps: [
      '離開提領區前先檢查外觀、輪子、拉桿。',
      '發現破損當場回到航空公司櫃台申報，不要先帶走再說。',
      '拍照：破損處、整個行李箱、行李條；內容物有損壞也一起拍。',
      '取得破損報告書（Damage Report），問清楚是現場賠償、送修還是事後申請。',
      '國際線依蒙特婁公約，破損要在收到行李後 7 天內書面申訴。',
      '旅平險的「行李損失」可能也能申請，記得保留報告書與修理估價單。',
    ],
  },
  {
    title: '⏰ 班機延誤或取消',
    steps: [
      '先看航空公司 App、簡訊或 email 的改派通知。',
      '同時排隊到櫃台和打客服電話，哪邊先通就先改票。',
      '跟航空公司要「延誤證明（遅延証明書／Delay Certificate）」，旅平險的「旅遊不便險」要用。',
      '多出來的住宿、交通、餐費都留收據；延誤幾小時起賠依保單規定。',
      '改搭別班時，確認託運行李會不會跟著改。',
    ],
  },
  {
    title: '🛂 護照遺失',
    steps: [
      '到附近派出所（交番）報案，取得「遺失届出受理番号」或報案證明。',
      '聯絡駐福岡分處，申請補發護照或「入國證明書」回台。',
      '準備：報案證明、2 吋照片 2 張、身分證或護照影本（存在「票券」的證件影本）。',
      '同時通知航空公司，確認回程能不能用入國證明書登機。',
    ],
  },
  {
    title: '💳 錢包或信用卡遺失',
    steps: [
      '先打發卡銀行的海外掛失電話停卡（卡片背面或銀行 App 有）。',
      '到派出所報案，日本的失物常會被送到警察局，報案時留下飯店聯絡方式。',
      '在 JR、地鐵、計程車上掉的，向各公司的失物中心查詢。',
    ],
  },
  {
    title: '🏥 生病或受傷',
    steps: [
      '緊急就撥 119；不知道該看哪裡，打 JNTO 旅客熱線（有中文）。',
      '就醫後拿「診斷書」與「收據明細」，健保海外自墊醫療費用核退要用，在付款後 6 個月內申請。',
      '同時保留給旅平險申請醫療理賠。',
    ],
  },
  {
    title: '🌏 地震或天災',
    steps: [
      '室內先保護頭部、遠離窗戶，搖晃停了再移動。',
      '下載觀光廳的「Safety tips」App，會用中文推播地震與海嘯警報。',
      '用手機打卡或傳訊息讓同行的人知道你在哪裡。',
    ],
  },
]

/** 緊急資訊：電話、我的旅平險、錦囊 */
export default function Emergency() {
  const { tripId } = useParams()
  const [ins, setIns] = useState<Insurance>({})
  const [editing, setEditing] = useState(false)
  const [saved, setSaved] = useState('')

  useEffect(() => {
    ;(async () => {
      const { data: u } = await supabase.auth.getUser()
      const { data } = await supabase.from('trip_members').select('insurance').eq('trip_id', tripId).eq('user_id', u.user?.id ?? '').maybeSingle()
      const i = (data?.insurance ?? {}) as Insurance
      setIns(i); setEditing(!i.company && !i.phone)
    })()
  }, [tripId])

  async function save() {
    const { error } = await supabase.rpc('set_my_insurance', { p_trip: tripId, p_info: ins })
    if (error) return alert('儲存失敗：' + error.message)
    setEditing(false); setSaved('已儲存')
  }

  const tel = (n: string) => <a href={`tel:${n.replace(/[^\d+]/g, '')}`}>{n}</a>

  return (
    <div className="page">
      <header className="topbar"><Link to={`/trip/${tripId}/settings`} className="back">‹ 設定</Link><h1>緊急資訊</h1></header>

      <section className="card">
        <h3>緊急電話</h3>
        <ul className="plain-list">
          <li>警察：{tel('110')}</li>
          <li>救護車、消防：{tel('119')}</li>
          <li>台北駐大阪經濟文化辦事處福岡分處 急難救助（24 小時）：{tel('090-1922-9740')}
            <br /><small className="muted">僅限車禍、搶劫、危及生命等緊急情況；護照補辦等一般事項請在上班時間打總機 {tel('092-734-2810')}。福岡市中央區櫻坂 3-12-42。</small></li>
          <li>外交部旅外急難救助全球免付費專線（日本撥打）：{tel('0033-010-800-0885-0885')}
            <br /><small className="muted">也可以撥 001-010-800-0885-0885；聯絡不到駐外館處時使用。</small></li>
          <li>JNTO 旅客熱線（24 小時，有中文）：{tel('050-3816-2787')}
            <br /><small className="muted">生病、意外、天災或一般旅遊問題都可以打。</small></li>
        </ul>
        <p className="small"><a href="https://www.boca.gov.tw/sp-foof-countrycp-02-31-92761-1.html" target="_blank" rel="noreferrer">領事事務局：駐福岡分處聯絡資訊 ↗</a></p>
      </section>

      <section className="card">
        <h3>我的旅平險</h3>
        {editing ? (
          <>
            <label className="field"><span>保險公司</span><input value={ins.company ?? ''} onChange={(e) => setIns({ ...ins, company: e.target.value })} /></label>
            <label className="field"><span>海外 24 小時急難救助電話</span><input value={ins.phone ?? ''} onChange={(e) => setIns({ ...ins, phone: e.target.value })} inputMode="tel" placeholder="保單或保險公司 App 上會寫" /></label>
            <label className="field"><span>保單號碼（可空）</span><input value={ins.policy ?? ''} onChange={(e) => setIns({ ...ins, policy: e.target.value })} /></label>
            <label className="field"><span>備註（保了哪些項目）</span><textarea className="note-input" rows={2} value={ins.note ?? ''} onChange={(e) => setIns({ ...ins, note: e.target.value })} placeholder="例如：行李延誤 6 小時起賠、班機延誤 4 小時起賠" /></label>
            <button className="btn primary" onClick={save}>儲存</button>
          </>
        ) : (
          <>
            <ul className="plain-list">
              <li>{ins.company}</li>
              {ins.phone && <li>急難救助：{tel(ins.phone)}</li>}
              {ins.policy && <li className="muted small">保單號碼 {ins.policy}</li>}
              {ins.note && <li className="muted small">{ins.note}</li>}
            </ul>
            <button className="btn small" onClick={() => setEditing(true)}>修改</button> <span className="muted small">{saved}</span>
          </>
        )}
        <p className="muted small">每個人填自己的保險；同行成員也看得到，緊急時可以幫你打。保單照片可以放到「票券」的保險分類。</p>
      </section>

      <h3 className="section-title">錦囊</h3>
      {KITS.map((k) => (
        <details key={k.title} className="card kit">
          <summary>{k.title}</summary>
          <ol>{k.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
        </details>
      ))}
      <p className="muted small">錦囊是一般處理原則，實際理賠條件與時限以航空公司規定和你的保單為準。</p>
    </div>
  )
}
