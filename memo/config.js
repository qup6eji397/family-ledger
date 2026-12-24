/**
 * 隨手記｜網頁設定
 * ------------------------------------------------------------
 * LIFF_FULL：滿頁（清單、日曆、買東西、收藏、我的）的 LIFF ID，由 index.html 使用
 * LIFF_HALF：半頁（編輯一筆）的 LIFF ID，由 edit.html 使用
 * API_URL  ：Apps Script 部署後的網頁應用程式網址（結尾是 /exec，不含密鑰）
 * 這些值都不是密碼，放在公開的 GitHub 沒有關係；
 * 真正的權限檢查在 Apps Script（跟 LINE 確認身分，而且必須是登記過的人）。
 */
window.APP_CONFIG = {
  LIFF_FULL: '2013398851-zoLJ7YDa',
  LIFF_HALF: '2013398851-d92wtRLn',
  API_URL: 'https://script.google.com/macros/s/AKfycbz-I9mpvwp85YJ68LHlCsN0SknpRtA303OoxmS9ekD1ZWq8vmx8AojAXNfgWsYyuItoJg/exec'
};
