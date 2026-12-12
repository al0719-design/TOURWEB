import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useTrip } from '../lib/useTrip'
import { DEFAULT_PHRASES } from '../lib/defaultPhrases'
import Sheet from '../components/Sheet'
import { hasVoice, speak } from '../lib/speak'

interface Phrase { id: string; category: string | null; zh: string; ja: string; romaji: string | null; sort_order: number }


/** 常用語句：長條卡（中文／日文／羅馬拼音），點開全螢幕給店員看、可播放發音、可手動新增與調整順序 */
export default function Phrases() {
  const { tripId } = useParams()
  const { canEdit } = useTrip(tripId)
  const [list, setList] = useState<Phrase[] | null>(null)
  const [show, setShow] = useState<Phrase | null>(null)
  const [edit, setEdit] = useState<Partial<Phrase> | null>(null)
  const [sorting, setSorting] = useState(false)

  async function load() {
    const { data } = await supabase.from('phrases').select('*').eq('trip_id', tripId).order('sort_order')
    setList((data ?? []) as Phrase[])
    return (data ?? []).length
  }
  useEffect(() => { load() }, [tripId])

  // 第一次打開且是空的：可編輯成員自動放入預設語句
  useEffect(() => {
    if (canEdit && list && list.length === 0) {
      supabase.from('phrases').insert(DEFAULT_PHRASES.map(([category, zh, ja, romaji], i) => (
        { trip_id: tripId, category, zh, ja, romaji, sort_order: i }))).then(() => load())
    }
  }, [canEdit, list])

  async function save() {
    if (!edit?.zh?.trim() || !edit.ja?.trim()) return alert('中文和日文都要填')
    const row = { trip_id: tripId, zh: edit.zh.trim(), ja: edit.ja.trim(), romaji: edit.romaji?.trim() || null, category: edit.category || '自訂' }
    if (edit.id) await supabase.from('phrases').update(row).eq('id', edit.id)
    else await supabase.from('phrases').insert({ ...row, sort_order: -1 - (list?.length ?? 0) }) // 新增的排最上面
    setEdit(null); load()
  }
  async function remove() {
    if (!edit?.id || !confirm('刪除這句？')) return
    await supabase.from('phrases').delete().eq('id', edit.id)
    setEdit(null); load()
  }
  async function move(i: number, dir: -1 | 1) {
    if (!list) return
    const j = i + dir
    if (j < 0 || j >= list.length) return
    const next = [...list]; [next[i], next[j]] = [next[j], next[i]]
    setList(next)
    await Promise.all(next.map((p, n) => supabase.from('phrases').update({ sort_order: n }).eq('id', p.id)))
  }

  return (
    <div className="page">
      <header className="topbar">
        <Link to={`/trip/${tripId}`} className="back">‹ 主畫面</Link><h1>常用語句</h1>
        {canEdit && <button className="btn small push-right" onClick={() => setSorting(!sorting)}>{sorting ? '完成' : '排序'}</button>}
      </header>
      {canEdit && !sorting && <button className="btn primary big" onClick={() => setEdit({})}>＋ 新增語句</button>}
      <p className="muted small">🔊 沒有聲音？iPhone 請先關掉<strong>靜音模式</strong>（側邊開關或控制中心的鈴鐺），並把音量調大。{!hasVoice('ja-JP') && ' 這支手機沒有日文語音，請到「設定 → 輔助使用 → 朗讀內容 → 聲音 → 日文」下載。'}</p>

      {list?.map((p, i) => (
        <div key={p.id} className="card phrase">
          <button className="phrase-body" onClick={() => (sorting ? null : setShow(p))}>
            <div className="ph-zh">{p.zh}</div>
            <div className="ph-ja">{p.ja}</div>
            {p.romaji && <div className="ph-ro">{p.romaji}</div>}
          </button>
          {sorting ? (
            <span className="order big-order">
              <button onClick={() => move(i, -1)} aria-label="上移">▲</button>
              <button onClick={() => move(i, 1)} aria-label="下移">▼</button>
            </span>
          ) : (
            <span className="ph-actions">
              <button onClick={() => speak(p.ja)} aria-label="播放發音">🔊</button>
              {canEdit && <button onClick={() => setEdit(p)} aria-label="編輯">✎</button>}
            </span>
          )}
        </div>
      ))}

      {show && (
        <div className="fullscreen" onClick={() => setShow(null)}>
          <div className="fs-ja">{show.ja}</div>
          {show.romaji && <div className="fs-ro">{show.romaji}</div>}
          <div className="fs-zh">{show.zh}</div>
          <button className="btn" onClick={(e) => { e.stopPropagation(); speak(show.ja) }}>🔊 播放</button>
          <p className="muted small">點任意處關閉</p>
        </div>
      )}

      {edit && (
        <Sheet title={edit.id ? '編輯語句' : '新增語句'} onClose={() => setEdit(null)}>
          <p className="muted small">照你偏好的說法填寫，會完全照你輸入的內容保存。</p>
          <label className="field"><span>中文</span><input value={edit.zh ?? ''} onChange={(e) => setEdit({ ...edit, zh: e.target.value })} /></label>
          <label className="field"><span>日文原文</span><input value={edit.ja ?? ''} onChange={(e) => setEdit({ ...edit, ja: e.target.value })} lang="ja" /></label>
          <label className="field"><span>羅馬拼音（可空）</span><input value={edit.romaji ?? ''} onChange={(e) => setEdit({ ...edit, romaji: e.target.value })} /></label>
          {edit.ja && <button className="btn" onClick={() => speak(edit.ja!)}>🔊 試聽日文</button>}
          <button className="btn primary big" onClick={save}>儲存</button>
          {edit.id && <button className="btn ghost danger" onClick={remove}>刪除這句</button>}
        </Sheet>
      )}
    </div>
  )
}
