import { useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import MenuScanner from '../components/MenuScanner'

const TAB_KEY = 'tourweb.translateTab'

/** 翻譯：菜單｜語音兩個頁籤，記住上次停留的頁籤 */
export default function Translate() {
  const { tripId } = useParams()
  const [params] = useSearchParams()
  const camera = params.get('camera') === '1'
  const [tab, setTab] = useState<'menu' | 'voice'>(camera ? 'menu' : ((localStorage.getItem(TAB_KEY) as 'menu' | 'voice') ?? 'menu'))
  const pick = (t: 'menu' | 'voice') => { setTab(t); localStorage.setItem(TAB_KEY, t) }

  return (
    <div className="page">
      <header className="topbar"><Link to={`/trip/${tripId}`} className="back">‹ 主畫面</Link><h1>翻譯</h1></header>
      <div className="seg">
        <button className={tab === 'menu' ? 'on' : ''} onClick={() => pick('menu')}>菜單</button>
        <button className={tab === 'voice' ? 'on' : ''} onClick={() => pick('voice')}>語音</button>
      </div>
      {tab === 'menu' ? <MenuScanner tripId={tripId!} autoOpen={camera} />
        : <div className="card muted">語音翻譯會在旅行後開放。</div>}
    </div>
  )
}
