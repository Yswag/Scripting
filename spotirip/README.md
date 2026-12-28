# SpotiRip

在 iPhone 上執行的 Spotify 下載器，跑在 [Scripting](https://scripting.fun) App 裡。

## 需求

- Scripting App
- 自己的 Spotify Premium 帳號

請只下載你有權保存的內容，供個人使用，並自行遵守 Spotify 的使用條款。使用第三方工具可能讓帳號受到限制。

## 功能

- **首頁**：捷徑、追蹤節目的最新單集與排行榜
- **我的**：帳號裡的播放清單、專輯、藝人、節目與已按讚的歌曲
- **搜尋**：歌曲、專輯、藝人、播放清單與 Podcast 單集，也可以直接貼 Spotify 連結
- **下載**：單曲、專輯、播放清單與 Podcast 單集，可選取多首、取消與重試
- **音質**：FLAC、OGG 320、OGG 160、AAC，或自動選最佳
- **標籤**：寫入封面與曲目資訊
- **已下載**：依專輯整理，可分享與刪除

## 使用

1. 開啟 SpotiRip，在設定登入 Spotify，依畫面到 Spotify 網頁輸入代碼。
2. 點歌曲右側的圖示下載。專輯與播放清單可以整張下載，只要其中幾首就用選取。
3. 在搜尋框貼上連結會直接開啟該頁；歌曲連結會開啟所屬專輯並選好那一首。

檔案預設存在 Scripting 的 `Documents/SpotiRip`：

```
SpotiRip/
├ 專輯藝人/
│ └ 專輯/
│   └ 1 - 歌名.flac
└ 節目名/
  └ 2026-12-22 - 單集標題.ogg
```

登入憑證存在裝置的鑰匙圈。

## 設定

| 項目 | 說明 |
|---|---|
| 音質 | 指定的音質不提供時不會自動改用其他音質；「最佳」會依序嘗試 |
| 並發 | 同時下載 1–3 首 |
| 重複 | 檔案已存在時略過、取代或另存 |
| 配速 | 每首之間的等待時間，預設 25–35 秒，每 7 首休息 40–140 秒 |
| 檔名 | 音樂的資料夾與檔名模板，Podcast 不套用 |
| 輸出目錄 | 可改成 iCloud Drive 或其他 App 的資料夾，不會搬移已下載的檔案 |
| PlayPlay 資源 | Spotify 更新後可匯入新的資源包，不必更新 SpotiRip |

檔名模板的參數：

| 參數 | 內容 |
|---|---|
| `{albumartist}` | 專輯藝人 |
| `{artist}` | 歌曲的第一位藝人 |
| `{album}` | 專輯 |
| `{title}` | 歌名 |
| `{track}` | 曲號 |
| `{disc}` | 片號 |
| `{ext}` | 副檔名 |

預設為 `{albumartist}/{album}/{track} - {title}.{ext}`。

## 限制

- Spotify 會限制短時間內的下載量。出現「Spotify 暫時限制下載」時整個佇列會停止，請隔一段時間再重試；關閉配速或縮短間隔會更容易遇到
- Spotify 拒絕提供的歌曲無法下載
- 不支援歌詞、音樂影片與播放
- 下載佇列不會在關閉 App 後保留

## 模組

| 目錄 | 職責 |
|---|---|
| `ui/app/` | 狀態控制器、分頁與頁面導覽 |
| `ui/browse/` | 首頁 |
| `ui/library/` | 我的 |
| `ui/search/` | 搜尋與連結跳轉 |
| `ui/collection/` | 專輯、播放清單、藝人、節目、單集與已按讚的歌曲 |
| `ui/downloads/` | 下載佇列與已下載 |
| `ui/settings/` | 設定、配速與檔名模板 |
| `ui/login.tsx` | 登入 |
| `ui/shared/` | 封面、配色、共用元件與資料快取 |
| `services/spotify/` | 帳號、搜尋、目錄與授權請求 |
| `services/playplay/` | 金鑰衍生、音訊解密與資源包 |
| `services/media/` | FLAC、Ogg、MP4 的容器與標籤 |
| `services/download/` | 單曲、單集與批次下載、配速、輸出路徑 |
| `services/queue/` | 下載佇列、進度、取消與重試 |
| `services/settings/` | 下載設定與輸出目錄 |
| `services/credentials/` | 鑰匙圈裡的登入憑證 |
| `assets/playplay/` | 內建的 PlayPlay 資源 |

## 來源與授權

SpotiRip 改寫自 mcbabel 的 [SpotiRip Lossless](https://github.com/mcbabel/SpotiRip-Lossless)：以 TypeScript 移植到 Scripting，並加上 iPhone 介面、下載佇列與瀏覽功能。帳號與通訊協定的部分源自 [go-librespot](https://github.com/devgianlu/go-librespot)。

上游的程式碼與 PlayPlay 資源採用 [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)，本專案沿用相同授權：可非商業使用與改作，須標示來源並以相同授權分享。go-librespot 的部分依其原授權。

SpotiRip 與 Spotify 沒有任何關係，也未獲其認可。
