# AMRip

在 iPhone 上執行的 Apple Music 下載器，跑在 [Scripting](https://scripting.fun) App 裡。

## 需求

- Scripting PRO（需要本機 HTTP 伺服器）
- 有效的 Apple Music 訂閱

請只下載你有權保存的內容，供個人使用。

## 功能

- **瀏覽**：最新發行、為你推薦、排行榜，一屏一張，畫面隨封面換色
- **搜尋**：邊打邊出結果，也可以貼 Apple Music 連結或 ISRC
- **資料庫**：帳號裡的播放清單、專輯與歌曲
- **播放**：用系統的「音樂」播放單曲、專輯或播放清單
- **下載**：整張專輯、播放清單或單曲，可取消與重試，已存在的檔案會略過
- **音質**：無損 ALAC、AAC 256 kbps、128 kbps
- **標籤**：封面、完整曲目資訊與歌詞，另可輸出歌詞檔（LRC、SRT、TTML、純文字）
- **瀏覽區域**：可切換到其他國家或地區；下載時自動改用帳號所在地區的同一份錄音
- **語言**：內建 178 種語言（世界各國語言、古典語、人造語與趣味變體），預設跟隨系統，可搜尋切換

## 使用

1. 開啟 AMRip，用 Apple 帳號登入，需要時輸入驗證碼。
2. 點歌曲播放，點右側箭頭下載，長按可前往專輯。播放會取代「音樂」目前的待播清單。
3. 在專輯或播放清單可以整張播放或下載；只要其中幾首就按「選取」。
4. 設定在「資料庫」右上角。

檔案預設存在 Scripting 的 `Documents/amrip`，可在設定的「輸出目錄」改成 iCloud Drive 或其他 App 的資料夾：

```
amrip/
└ 專輯藝人/
  └ 專輯/
    ├ 01 歌名.m4a
    └ 01 歌名.lrc
```

多片裝的檔名會加上片號，例如 `2-01 歌名.m4a`。

更換輸出目錄不會搬移已下載的檔案。請選專用的資料夾：裡面原有的音訊與影片也會列在下載頁，並可從那裡刪除。

密碼只在登入時使用，不會儲存。登入憑證存在裝置的鑰匙圈。

## 限制

- 不支援 MV 下載與播放
- 播放使用裝置「媒體與購買項目」的帳號，它也要有 Apple Music 訂閱；與 AMRip 的帳號不同區時，有些歌無法播放。只想下載可在設定關掉「播放歌曲」
- 帳號所在地區沒有的歌無法下載
- 下載佇列不會在關閉 App 後保留

## 模組

| 目錄 | 職責 |
|---|---|
| `ui/app/` | 狀態控制器、啟動、分頁、播放中列 |
| `ui/browse/` | 瀏覽首頁 |
| `ui/library/` | 資料庫 |
| `ui/search/` | 搜尋、連結與 ISRC |
| `ui/collection/` | 專輯／播放清單頁 |
| `ui/artist/` | 藝人頁 |
| `ui/downloads/` | 下載佇列 |
| `ui/settings/` | 設定、語言與瀏覽區域 |
| `ui/login/` | 登入與驗證碼 |
| `ui/i18n/` | 介面文字與語言切換 |
| `ui/shared/` | 封面、配色、填色列、分頁載入、佇列狀態、錯誤訊息 |
| `services/downloader/` | 唯一組裝點：帳號＋解析＋佇列 |
| `services/catalog/` | 搜尋、瀏覽首頁、專輯／播放清單／藝人／資料庫、連結解析 |
| `services/queue/` | 多首佇列、狀態、取消、重試 |
| `services/download/` | 單一媒體下載、歌詞檔 |
| `services/playback/` | 用系統的「音樂」播放 |
| `services/local-version/` | 帳號區的同錄音對應 |
| `services/settings/` | 下載設定、語言與瀏覽區域 |
| `services/paths/` | 輸出檔名模板 |
| `services/output/` | 輸出目錄的位置、書籤與可用性 |
| `services/library/` | 單一資料夾的已下載索引 |
| `services/shelf/` | 目前輸出目錄的已下載清單 |
| `services/credentials/` | 鑰匙圈裡的裝置身分與登入憑證 |
| `services/account/` | 組裝 Store 與 AMP 連線、登入登出 |
| `services/adi/` | 裝置註冊（ADI）與 AMD 標頭 |
| `services/apple/` | Store 登入與播放資訊、AMP 請求 |
| `services/drm/fairplay/` | FairPlay 金鑰交換 |
| `services/hls/` | 播放清單解析與音質選擇 |
| `services/mp4/` | 解密、重組、ALAC 修復、標籤 |
| `services/id3/` | MP3 標籤 |
| `services/lyrics/` | 歌詞格式轉換 |
| `assets/i18n/` | 語系清單與按需載入的 JSON 語系包 |
