/**
 * 今日 Gemini 免費額度（兩人共用，美西午夜重置）
 * 每個 AI 功能都是「主要模型用完自動換另一個」，所以兩個都用完才算這個功能不能用。
 */
import { useCallback, useEffect, useState } from 'react'
import { supabase } from './supabase'
import { pacificToday } from './image'

// 和 Edge Functions 的預設上限一致（GEMINI_FLASH_LIMIT／GEMINI_LITE_LIMIT）
export const LIMITS = { lite: 480, flash: 18 }

export interface Quota { lite: number; flash: number; out: boolean }

const listeners = new Set<() => void>()
/** 某個 AI 功能回報「額度用完」時呼叫，讓畫面上其他地方一起變灰 */
export const notifyQuotaChanged = () => listeners.forEach((f) => f())

export function useAiQuota() {
  const [q, setQ] = useState<Quota | null>(null)
  const refresh = useCallback(async () => {
    const { data } = await supabase.from('ai_usage').select('model, count').eq('usage_day', pacificToday())
    const used = { lite: 0, flash: 0 }
    for (const r of data ?? []) used[/lite/i.test(r.model) ? 'lite' : 'flash'] += r.count
    const lite = Math.max(0, LIMITS.lite - used.lite), flash = Math.max(0, LIMITS.flash - used.flash)
    setQ({ lite, flash, out: lite === 0 && flash === 0 })
  }, [])
  useEffect(() => {
    refresh()
    listeners.add(refresh)
    const t = window.setInterval(refresh, 5 * 60000) // 開著頁面時，額度恢復後會自動解除變灰
    return () => { listeners.delete(refresh); clearInterval(t) }
  }, [refresh])
  return { quota: q, refresh }
}
