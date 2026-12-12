import { Link } from 'react-router-dom'

/** 隱私權政策（Google OAuth 同意畫面需要公開連結） */
export default function Privacy() {
  return (
    <div className="page legal">
      <header className="topbar"><Link to="/" className="back">‹ TOURWEB</Link><h1>隱私權政策</h1></header>
      <div className="card">
        <p className="muted small">最後更新：2026 年 12 月 12 日</p>
        <p>TOURWEB 是私人使用的多人旅行規劃網站，只開放受邀的旅伴使用，不做廣告、不販售或分享任何資料給第三方。</p>

        <h3>我們收集哪些資料</h3>
        <ul>
          <li>你輸入的名稱，以及系統自動產生的匿名身分（不需要帳號密碼）。</li>
          <li>你建立或編輯的旅行內容：行程、班機、住宿、記帳、票券、常用語句、備忘錄、日記、打卡位置。</li>
          <li>你上傳的菜單照片與相簿照片。</li>
        </ul>

        <h3>Google 雲端硬碟</h3>
        <ul>
          <li>旅行創建者可以選擇連結自己的 Google 雲端硬碟，作為相簿的儲存空間。</li>
          <li>網站只申請 <code>drive.file</code> 權限，只能存取由本網站建立的資料夾與照片，無法讀取你雲端硬碟裡的其他檔案。</li>
          <li>網站透過這個權限做的事只有：建立相簿資料夾、上傳旅伴的照片、顯示縮圖、刪除使用者在網站上刪掉的照片。</li>
          <li>授權憑證加密存放在伺服器，只有相簿功能會使用；創建者隨時可以在相簿頁「中斷連結」，或到 Google 帳戶的「第三方存取權」撤銷。</li>
          <li>本網站使用 Google API 取得的資料，遵守 Google API 服務使用者資料政策，包括「有限使用」規定。</li>
        </ul>

        <h3>資料存放與第三方服務</h3>
        <ul>
          <li>資料庫與檔案：Supabase。網站主機：Cloudflare。</li>
          <li>菜單翻譯：照片會送到 Google Gemini API 辨識，結果存回本網站。</li>
          <li>日記預設只有本人看得到；其他旅行資料只有同一趟旅行的成員看得到。</li>
        </ul>

        <h3>刪除資料</h3>
        <p>你可以隨時在網站上刪除自己建立的內容。如需刪除整個身分與資料，請聯絡：<a href="mailto:2yc0800580780@gmail.com">2yc0800580780@gmail.com</a>。</p>
      </div>
    </div>
  )
}
