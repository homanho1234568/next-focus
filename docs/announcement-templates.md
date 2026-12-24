# Next Focus 報站模板庫（骨架句式 + 變數詞組）

次序：粵語 → 普通話 → 英文。高鐵一向三語；港鐵線開「三語報站」先加普通話，預設粵英。
語音模型（Fish Audio，對應語言，唔交叉）：
- 粵語：319149382a234142afb4c6277c76b661
- 普通話：48cac7190d014c219e779353f3d38629
- 英文：2c8bfdaad0ef43748e7b27fd1366304e

每段骨架/變數獨立一個 clip（audio/fragments/<lang>-<key>.mp3），manifest data/fragments.json。
變數詞組：station-<CODE>（站名）、line-<CODE>（綫名）、platform-1..4（月台號）。

## 車廂內
- 下一站：next-station + station-{code} + door-right（月台側；door-left 備用）
  + 轉乘（見下）+ stand-back（請勿靠近車門）
- 轉乘一般：interchange（乘客可以轉乘）+ line-{code}
- 轉乘方向：interchange + line-{code} + interchange-towards（往）+ station-{code} + direction（方向）
- 機場快綫：interchange-ael（前往機場及博覽館嘅乘客，請轉乘機場快綫）——青衣/九龍/香港站
- 高鐵步行：interchange-hsr-walk（前往高鐵站嘅乘客，請步行前往香港西九龍站）——九龍/香港站
- 到站：station-{code} + arrived（已到達）+ mind-gap（請小心月台空隙）
- 終點站：terminus + station-{code} + arrived + please-exit（請所有乘客落車）
  + thank-you（多謝乘搭）+ mind-gap
- 關門：stand-back；doors-closing（車門即將關閉）備用

## 月台
- 列車到達：platform-arriving（列車即將到達）+ platform-{1..4} + platform-stand-back（請企喺黃線後面）
- 不載客：not-in-service（呢班列車不載客，請勿上車）
- 上車：arrived + please-board（請上車）

## 受阻（實時模式延誤/消失）
骨架：disruption-due-to（由於）+ cause-* + impact-* + advice-*
- 原因 cause-signal 訊號故障 / cause-train 列車故障 / cause-weather 天氣影響 / cause-data 未能更新列車預測
- 影響 impact-disrupted 列車服務受阻 / impact-delayed 班次將會延誤
- 建議 advice-allow-time 請預留充裕時間 / advice-other-transport 請轉乘其他交通工具 / advice-check-screen 請留意畫面指示

實作：app.js announceTemplate / announceNextStation / announceArrivedAt /
announcePlatformArriving / announceNotInService / announceDisruption。
生成：python3 ~/workspace/custom-connectors/custom.fish-audio/bin/gen_fragments.py（只生成欠缺片段）。
