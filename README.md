# 客氣典 - 烏衣行（靜態版）

教育部《臺灣客語辭典》六語言（四縣／海陸／大埔／饒平／詔安／南四縣）靜態查詢站，無後端、無翻譯、無帳號。
查詢、代號、正則、六腔調對照、分類瀏覽、分享詞條深連結（`?lang=sixian&word=好天`）都在瀏覽器端完成；
資料依語言拆成 `data/<lang>.json.gz.b64`（gzip 壓縮後再 base64 編碼的純文字檔，方便以文字方式上傳／版控），
只載入所選語言，瀏覽器端 atob 解碼後以 DecompressionStream 解壓；發音串流教育部音檔。

## 資料更新

1. 到教育部客語資源下載六腔 ODS：https://hakkadict.moe.edu.tw/resource_download/
2. `python3 tools/build_data.py <ods目錄> data`

## 授權

- 辭典文字與音檔：教育部《臺灣客語辭典》，創用 CC 姓名標示－禁止改作 3.0 臺灣（CC BY-ND 3.0 TW）。
- 擴充漢字字型：豆腐烏 Tauhu Oo 子集，SIL OFL 1.1（見 OFL.txt）。
