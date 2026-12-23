# 前端文字編碼

`script.js`、`ja.js`、`i18n.js` 的非 ASCII 文字使用 JavaScript Unicode 跳脫；JSX 文字及屬性使用字元參照。`index.html` 的標題及 CSS 中文也轉為對應跳脫表示。瀏覽器解碼後仍顯示原本的中文字，程式邏輯及 Apps Script 後端不變。

修改文字後，執行 `npm ci`、`npm run encode:frontend`、`npm run check:frontend`。轉換工具會比較轉換前後的 JavaScript 語法樹，確認字串、JSX 與一般模板字串的值相同；遇到會改變 raw 值的帶標籤模板會停止。編碼後請執行下方的建置步驟。

這是可還原的文字編碼，只增加直接閱讀原始碼的門檻。瀏覽器、開發工具及 GitHub 歷史仍能取得或還原文字，不能用來保護金鑰或取代後端權限驗證。

## 建置與發布

使用 Node.js 24 和 npm，首次建置或相依套件異動後執行 `npm ci`。修改前端程式、翻譯、HTML、橫幅或圖示後，執行以下指令。

```sh
npm run build
npm run check:frontend
npm run check:build
node --test tests/*.test.cjs apps-script/tests/*.test.cjs
```

建置工具以 esbuild 編譯 JSX，將 React、React DOM、語言切換功能和應用程式打包為 `assets/app.js`。Tailwind 掃描 `script.js` 和 `index.html` 產生 `assets/app.css`，請使用完整的類別名稱。工具也從 `ll.png` 產生 48 × 48 的 `assets/favicon.png`，並將三個檔案的內容雜湊寫入 `index.html` 的版本參數。

日文辭典由 `ja.js` 另行建置成 `assets/ja.js`，版本參數寫入 `assets/app.js`。只有選擇日文或先前已儲存日文偏好的使用者才會下載。切換語言時會處理整頁，日文模式下後續只處理新增或修改的內容。切回中文會停止監看頁面。若日文下載失敗，中文仍可使用，點選「日本語を再試行」即可重試。

請將原始碼、上述四個檔案及 `index.html` 一起提交，GitHub Pages 可直接提供靜態檔案。不要直接修改產生的檔案。`npm run check:build` 會檢查建置結果和版本參數是否同步。

## 品牌橫幅資源

更換橫幅時，把新 PNG 放在網站目錄以外，執行 `npm run encode:banner -- /path/to/banner.png`。工具會先轉成無損 WebP，再產生依內容命名的 `assets/r-*.bin` 並更新 `script.js`。執行建置後提交新資源和前端檔案。舊版頁面快取失效後再移除不再使用的橫幅。請勿提交原始 PNG。

頁面會還原為共用的 `image/webp` Blob。目前橫幅保留原始 2048 × 768 尺寸及 RGB 像素，測試使用解碼後的像素雜湊驗證。若日後更換設計，請同步核對並更新 `tests/banner-resource.test.cjs` 的預期值。

XOR 遮罩是公開的編碼參數，使用者仍能從瀏覽器取得圖片。
