# 家庭記帳｜LINE 內網頁

婷和宇辰的家庭記帳機器人，在 LINE 裡按小按鈕「明細」打開的網頁。

## 檔案

| 檔案 | 用途 |
| --- | --- |
| `index.html` | 頁面骨架、底部分頁 |
| `config.js` | LIFF ID 與 Apps Script 網址 |
| `app.js` | 主程式：明細頁、編輯頁、呼叫 Apps Script |
| `style.css` | 樣式，主題色用 `--accent` |

## 運作方式

1. LINE 打開 `https://liff.line.me/<LIFF ID>`，轉到這個 GitHub Pages 網址
2. 網頁用 LIFF 取得 idToken，連同請求送到 Apps Script（`Api.gs`）
3. Apps Script 向 LINE 驗證 idToken，而且必須是「使用者」工作表裡的人，才回傳資料

帳本資料只在 Google 試算表裡，這個 repo 只有網頁程式。

## 權限規則

- 兩個人都能看全部明細
- 只能修改、刪除自己記的紀錄
- 分期款要在聊天室按「修正」改整個分期

## Apps Script 端需要的指令碼屬性

- `LIFF_ID`：小按鈕「明細」會打開這個 LIFF
- `LIFF_CHANNEL_ID`：LIFF 所在的 LINE Login 頻道 ID，用來驗證 idToken

## 之後要做的頁面

分析、存款、我的（底部分頁目前停用）
