# Prefecture outline data

Source: 「国土数値情報（行政区域データ 2025年版）」（国土交通省）を加工して作成。
https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-N03-2025.html
License: Creative Commons Attribution 4.0 International (https://creativecommons.org/licenses/by/4.0/).
Intermediate data: Kyodo's japan-choropleth, https://github.com/kyodo-official/japan-choropleth/blob/main/data/geojson/prefectures.geojson (all 47 prefectures).

Changes: converted to lightweight polygon arrays, simplified coordinates for small display, omitted tiny features and rounded coordinates. This is a schematic display, not navigation or a legally authoritative boundary map. Japan only. All map rendering and prefecture selection are on-device, with no added map service requests.
