/**
 * 用手機內建語音唸出文字。
 * iPhone 的注意事項：
 * - 側邊靜音模式開著時，網頁語音不會出聲（系統限制），要關掉靜音或改用耳機。
 * - cancel() 後馬上 speak() 在 Safari 會被吃掉，所以只在正在唸時才取消，並稍等一下再唸。
 * - 要明確指定日文語音，否則可能用預設語言唸成怪聲或沒聲音。
 */
let voices: SpeechSynthesisVoice[] = []
const load = () => { voices = window.speechSynthesis?.getVoices() ?? [] }
if ('speechSynthesis' in window) {
  load()
  speechSynthesis.addEventListener?.('voiceschanged', load)
}

export const canSpeak = () => 'speechSynthesis' in window

export function hasVoice(lang: string) {
  if (!voices.length) load()
  const pre = lang.slice(0, 2).toLowerCase()
  return voices.length === 0 || voices.some((v) => v.lang.toLowerCase().replace('_', '-').startsWith(pre))
}

export function speak(text: string, lang = 'ja-JP', rate = 0.9) {
  if (!canSpeak()) { alert('這個瀏覽器不支援朗讀。'); return }
  const s = window.speechSynthesis
  if (!voices.length) load()
  const pre = lang.slice(0, 2).toLowerCase()
  const voice = voices.find((v) => v.lang.toLowerCase().replace('_', '-') === lang.toLowerCase())
    ?? voices.find((v) => v.lang.toLowerCase().startsWith(pre))
  const go = () => {
    const u = new SpeechSynthesisUtterance(text)
    u.lang = lang
    if (voice) u.voice = voice
    u.rate = rate
    u.volume = 1
    s.resume() // Chrome 有時會卡在暫停狀態
    s.speak(u)
  }
  if (s.speaking || s.pending) { s.cancel(); setTimeout(go, 120) } else go()
}
