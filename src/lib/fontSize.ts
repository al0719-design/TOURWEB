export const FONT_SIZES: [string, string][] = [['14px', '小'], ['16px', '標準'], ['18px', '大'], ['20px', '特大']]
const KEY = 'tourweb.fontSize'

export const getFontSize = () => localStorage.getItem(KEY) ?? '16px'

export function applyFontSize(size = getFontSize()) {
  localStorage.setItem(KEY, size)
  document.documentElement.style.fontSize = size
}
