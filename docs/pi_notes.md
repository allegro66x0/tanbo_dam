# Pi 作業ログ

Pi 上の Claude Code が調査結果・作業内容・判断を日付付きで追記する。

## 2026-10-01 Phase 0: 現状調査(変更なし)

読み取りコマンドだけを実行した。サービスの停止・`/etc` の変更・再起動などは一切していない。
`sudo` はパスワードが必要で、この作業では使っていない(root の crontab など一部は未確認)。

### 要点(先に読む)

1. **この Pi は本番の親機ではなく、旧「子機 Node 3」として設定されている可能性が高い。**
   動いている旧プログラム `/home/p3/xbee_sensor/main.py` は `NODE_ID = "3"` の子機(Router)で、
   `REQ` を受けて `ID3,<dist>,<temp>,<hum>,<pres>` を返す側。GAS へ送るコードも、他ノードへ `REQ` を出すコードもない。
   HANDOFF が想定する「旧親機プログラム」はこの Pi 上に見つからなかった。
2. **XBee もモバイル通信モジュールも接続されていない。** USB にはキーボード(Keyball44)だけ。
   `/dev/ttyUSB*`・`/dev/serial/by-id/` は存在しない。今回の起動(15:57〜)のカーネルログにも FTDI やモデムの接続記録はない。
3. **旧サービス `xbee_sensor.service` は約 5 秒ごとに再起動を繰り返している**(調査時点で 631 回)。
   `/dev/ttyUSB0` が開けずに終了 → `Restart=always` で再起動、の繰り返し。実害は journal への書き込みのみ。
4. Python 3.13.5 で v2 の要件(3.11 以上)は満たす。Phase 1(テスト)はハードなしで進められる。
   Phase 2 以降は XBee を挿すまで進められない。

### OS / Python

| 項目 | 値 |
|---|---|
| 機種 | Raspberry Pi 4 Model B Rev 1.5、メモリ 8GB |
| OS | Debian GNU/Linux 13 (trixie) 13.4、64bit (aarch64) |
| カーネル | 6.12.75+rpt-rpi-v8 |
| ホスト名 / ユーザー | `p3` / `p3`(uid 1000)。`/home/pi0` は存在しない |
| Python | 3.13.5(`/usr/bin/python3`)。`tomllib`・`venv` あり、SQLite 3.46.1 |
| pip | 25.1.1(システム)。`python3-venv` 導入済み |
| システムに入っている関連パッケージ | digi-xbee 1.5.0、pyserial 3.5、requests 2.32.3、smbus2 0.4.3。pytest はなし |
| node | なし(`node gas/test_gas.js` はこの Pi では実行できない) |
| 温度 / 電圧低下 | 51.6℃、`throttled=0x0` |

デスクトップ環境(lightdm、wayvnc、cups、bluetooth など)が有効なイメージ。常駐運用には不要なものが多い。

### 旧プログラム

| ユニット | 状態 | 内容 |
|---|---|---|
| `xbee_sensor.service` | enabled、再起動ループ中 | `ExecStart=/usr/bin/python3 /home/p3/xbee_sensor/main.py`、`User=p3`、`Restart=always` |
| `xbee_node.service` | enabled、failed | `/home/pi0/xbee_sensor/main.py`、`User=pi0`。ユーザー pi0 がいないので 217/USER で失敗。残骸 |

- どちらも `/etc/systemd/system/` に直接置かれている(2026-05-21 作成)
- p3 の crontab なし、`/etc/rc.local` なし、`/etc/cron.d` は標準のものだけ。root の crontab は sudo が要るので未確認
- `/home/p3/xbee_sensor/main.py`(2026-08-26 更新): 子機 Node 3。VL53L1X(0x29)+ BME280(0x76)を I2C で読み、
  `PORT = "/dev/ttyUSB0"`、9600bps。`msg == "REQ"` の完全一致で応答する
- `/home/p3/xbee_sensor/test.py`: `NODE_ID = "1"` の別版(VL53L0X)
- `/home/p3/tambokoki/xbee_sensor/main.py`(2026-08-25): 同じ子機 Node 3 の別コピー。
  `PORT = "/dev/serial/by-id/usb-FTDI_FT232R_USB_UART_AL01T2NS-if00-port0"` と書かれている
  → 過去にこの Pi に挿していた XBee アダプタは FTDI FT232R(シリアル AL01T2NS)
- `/home/p3/tambokoki/xbee_sensor/ch/main.py`: 「XBee3 Relay Mode (Router3)」。コーディネータへの中継スクリプト

**v2 との互換性の注意**: この旧 Pi 子機は `msg == "REQ"` の完全一致なので、v2 親機の `REQ,<seq>\n` には応答しない。
PROTOCOL.md の「旧子機は `indexOf("REQ")` で反応する」は ESP32 版の旧子機の話で、この Pi 版子機には当てはまらない。
Pi 版子機が現場にまだ残っているなら `TIMEOUT` になる。

### シリアル / XBee

- `/dev/serial/by-id/` なし、`/dev/ttyUSB*`・`/dev/ttyACM*` なし
- あるのは `/dev/ttyS0`(`/dev/serial0`、GPIO の mini UART。`enable_uart=1`)だけ。掴んでいるプロセスなし
- `lsusb`: ルートハブ、VIA Labs ハブ、Keyball44(キーボード)のみ

### モバイル通信 / ネットワーク

- モデムは未接続。`mmcli` は未インストール、ModemManager は inactive
- 現在の回線は Wi-Fi(`wlan0`、研究室の LAN。アドレスは記録しない)。`eth0` はリンクなし
- NetworkManager 管理。保存済み接続は Wi-Fi 4件と有線 1件(名前は記録しない)。モバイル(gsm)の接続設定はない

### 時刻同期

- `systemd-timesyncd` が active、`System clock synchronized: yes`、タイムゾーン Asia/Tokyo。chrony はなし
- `RTC time: n/a`(RTC なし)。電源喪失後は回線が上がるまで時刻が不定になる

### I2C

- `/dev/i2c-1` あり(ほかに i2c-20、i2c-21)。`i2cdetect -y 1` は**デバイス 0 個**
- `/boot/firmware/config.txt` は `dtoverlay=i2c-gpio,bus=1,i2c_gpio_sda=2,i2c_gpio_scl=3,i2c_gpio_delay_us=50`
  (ハードウェア I2C ではなくソフトウェア I2C)。旧子機センサー用の設定と思われる
- INA219 や RTC は現状つながっていない

### ストレージ

- microSD 29.5GB: `mmcblk0p1` 512M vfat `/boot/firmware`、`mmcblk0p2` 29G ext4 `/`(使用 7.4G / 27%)
- パーティションは 2 つだけ。**`/var/lib/tanbo` 用の別パーティションはない**(Phase 4 で overlayfs を使うなら分割が必要)
- overlayfs: 無効(`get_overlay_now` = 1、`get_overlay_conf` = 1)。`/` は rw,noatime。boot も読み書き可
- スワップは zram 2G
- journal は 8M、起動記録は今回の 1 回分だけ(`/var/log/journal` がなく揮発。再起動前のログは残らない)

### ユーザーとグループ

- `dialout`(gid 20)と `i2c`(gid 988)は存在し、どちらも `p3` が所属。`gpio`・`spi` も同様
- `tanbo` ユーザーは未作成(Phase 3 で作る)

### ウォッチドッグ

- `/dev/watchdog`・`/dev/watchdog0` あり
- `systemctl show` では `RuntimeWatchdogUSec=1min`。`/etc/systemd/system.conf` の該当行はコメントのまま
  (どこで 1 分が設定されているかは未確認。Phase 4 で確認する)

### 判断に迷ったこと / ユーザーに確認したいこと

1. **この Pi(p3)を v2 の本番親機にしてよいか。** 旧設定は子機 Node 3。本番親機が別の Pi(pi0 など)なら、
   そちらで作業すべき。この Pi を親機に転用するなら、現場の Node 3 がどうなるかも確認が必要
2. **旧親機プログラムのソースはどこにあるか。** この Pi にはない。GAS の URL・ノードの MAC アドレス一覧など、
   `[nodes]` 設定に必要な情報は旧親機か XCTU から取る必要がある
3. **親機用 XBee(AP=1、CE=1 のコーディネータ)とモデムはいつ挿せるか。** 過去の FT232R(AL01T2NS)は
   子機(Router)設定のはずで、そのままでは親機として使えない
4. `xbee_sensor.service` の再起動ループを止めるか(止める・無効化するには sudo とユーザーの許可が必要)。
   `xbee_node.service` は pi0 用の残骸で、無効化してよさそうに見える

### 次の作業

- Phase 1(venv を作ってテスト)は `~/tanbo_dam/parent/.venv` の作成と pip のダウンロードだけで、ハードなしで実行できる
- Phase 2 は XBee 接続と上記 1〜3 の回答待ち

## 2026-10-01 ユーザーからの回答

- **親機はこの個体(p3)で確定。** 旧子機 Node 3 の設定は過去のもの
- ノードの 64bit アドレスは 0〜12 の 13 個。`parent/config/parent.example.toml` の `[nodes]` と全件一致することを確認した
- 親機用 XBee を挿してもらった。子機は **Node 2 だけ**が通信範囲内で電源が入っている(ほかの 12 台は `TX_FAIL` が正常)
- Node 2 は不調の可能性あり。**配送成功(Transmit Status = 成功)なのにデータが来ない場合は子機側の不調**と扱う(`TIMEOUT`)

## 2026-10-01 Phase 1: テスト

```
cd parent && python3 -m venv .venv && . .venv/bin/activate
pip install -e . pytest      # digi-xbee 1.5.0 / pyserial 3.5 / requests 2.34.2 / pytest 9.1.1
python -m pytest -q tests    # 7 passed in 37.75s
```

- Python 3.13.5 で 7 件すべて成功。時間依存のアサーションでの失敗なし。テスト側の変更なし
- pip のダウンロード中に接続切れのリトライが 1 回出たが、インストールは完了した

## 2026-10-01 Phase 2: 準備(旧サービス停止待ち)

- 親機 XBee: `/dev/serial/by-id/usb-FTDI_FT232R_USB_UART_AQ04PSC2-if00-port0` → `ttyUSB0`(FTDI FT232R、0403:6001)
  - example の `port`(`...AQ04QLF1...`)とはシリアルが違う。本番の `parent.toml` では `AQ04PSC2` にする
- **旧 `xbee_sensor.service` が XBee を挿した直後に `/dev/ttyUSB0` を掴んだ**(17:11:59 起動の PID 6973、以後再起動なし)。
  `XBeeDevice.open()` が通っているので、この XBee は API モードで応答していると推定できる
- このままでは v2 を起動できない。停止には sudo が必要で、ユーザーに
  `sudo systemctl stop xbee_sensor.service` を依頼中(無効化は Phase 3 まで行わない)
- 一時設定 `~/tanbo_test.toml` を作成済み(リポジトリ外): `port` = 上記 by-id、`interval_s = 60`、
  `db_path = ~/tanbo_test.db`、`control.socket = ~/tanbo_test.sock`、`upload.url = http://127.0.0.1:9/dummy`(どこにも送らない)

## 2026-10-01 Phase 2: 実機 XBee での疎通

ユーザーは Pi の手元を離れている。「この Pi では何をしてもよい」との許可と sudo パスワードをもらい、こちらで作業した。

### やったこと

1. `sudo systemctl stop xbee_sensor.service`(17:53 頃)。**停止だけで、無効化はしていない**。
   再起動すると旧サービスがまた起動して `/dev/ttyUSB0` を掴む(Phase 3 で無効化する)
2. `python -m tanbo -c ~/tanbo_test.toml -v` を起動。`XBee open: ... MAC=0013A200423EB740` が出た
3. `tanbo.ctl status` / `get 2` / `get 5` / `poll`、60 秒周期で 3 サイクル + 修正後に 1 サイクル
4. テスト起動は終了済み。ポートを掴んでいるプロセスはない。v2 はまだ常駐していない

### 親機 XBee の設定(AT コマンドで読み出し)

| 項目 | 値 |
|---|---|
| 機種 / FW | XBee3 TH、Zigbee、VR=100D |
| 役割 | コーディネータ(CE=1)、AP=1、MY=0000、AI=00(ネットワーク形成済み) |
| 64bit アドレス | **0013A200423EB740** |
| PAN ID | ID=1114、OP=1114、OI=062D、CH=0x18 |
| その他 | NJ=FE、SM=0、PL=4、EE=0(暗号化なし)、AO=0、供給電圧 %V=3327mV、温度 TP=36℃ |

ネットワーク探索で見つかったのは Node 2 だけ: `0013A200423EC0CD`、16bit=29E4、NI=`cyuukei1`、Router。

### 結果

| ノード | status | tx_status | 所要時間 |
|---|---|---|---|
| 2 | `OK_V1`(毎回) | 0x00 | 応答まで 138〜154 ms |
| 0,1,3〜10,12 | `TX_FAIL` | **0x24(Address not found)** | 1 台あたり約 1.85 秒 |
| 11 | `BAD_REPLY` → 修正後はスキップ | なし | 71 ms(自分宛ての折り返し) |

- Node 2 の距離: 77.1 / 77.1 / 77.6 / 77.0 / 72.1 / 74.6 / 75.8 / 75.8 / 76.2 / 76.2 / 76.2 cm(計 11 回、欠測なし)。
  旧ファーム(v1)なので `seq` なし、`fw = v1`。**子機 2 は正常に応答している**(配送成功でデータなし、は起きなかった)
- `cycle_ms`: 13 台で 21089 / 21076 / 21078 ms、修正後 12 台で 20809 ms。60 秒周期でも余裕がある
- 健全性行: `synced=1`、`xbee_ai=0`、`cpu_temp` 約 45℃、`batt_v`・`modem_sig` は None(未接続)
- 送信はダミー URL なので失敗し、30 → 60 → 120 秒とバックオフした。未送信は SQLite に溜まった(計測 59 / 健全性 5)

### 実機で分かった差と修正

1. **一覧のラベル 11(0013A200423EB740)は、いま挿さっている親機 XBee 自身のアドレス。**
   自分宛てに `REQ,<seq>` を送ると、そのまま受信フレームとして折り返ってきて `BAD_REPLY`(raw = `REQ,8141`)になった。
   - 修正: `poller.run_cycle` で `mac == radio.local_mac` のノードを飛ばし、初回だけ WARNING を出す
   - エミュレータ(`xbee_emu.py`)にも自分宛ての折り返しを追加し、`test_own_address_is_skipped` を追加
   - プロトコルと GAS の列は変えていない(該当ノードの行が出なくなるだけ)
   - **未解決**: 子機 11 が別にあるなら正しいアドレスが必要。ユーザーに確認中(下記)
2. **届かないノードの Transmit Status は 0x24(Address not found)で、返ってくるまで約 1.85 秒。**
   エミュレータは 0x21 を 0.3 秒で返す。README の例「0x21 = 経路上で ACK なし」も実機では別のコードだった。
   動作に支障はないのでエミュレータは変えていない(電源が入っていて圏外のノードは 0x21 になる可能性がある)
3. digi-xbee 1.5.0 の挙動(オープン、非同期送信、Transmit Status、受信)はエミュレータと同じで、コード修正は不要だった

### テスト

`python -m pytest -q tests` → 8 passed in 41.21s(追加 1 件を含む)

### 残っているファイル(リポジトリ外)

`~/tanbo_test.toml`、`~/tanbo_test.db`(計測 59 行)、`~/tanbo_test.log`、`~/tanbo_test2.log`。Phase 3 が済んだら消してよい。

### ユーザーに確認したいこと

1. **ラベル 11 の扱い**: 親機 XBee が 11 番のアドレスだった。(a) 一覧の 11 は親機のことで子機は 12 台、
   (b) 子機 11 の XBee を親機に転用した、(c) 別のコーディネータ用 XBee を挿すつもりだった、のどれか
2. **GAS(tambo_data2)のデプロイは済んでいるか。** Phase 3 では `/etc/tanbo/parent.toml` に `url` と `token` が必要。
   HANDOFF ではユーザー自身が書くことになっているが、ユーザーは Pi の手元にいない
3. Phase 3 で旧サービス 2 つ(`xbee_sensor`、`xbee_node`)を無効化してよいか(許可はもらっているが、戻し方を含め念のため)

## 2026-10-01 ユーザーからの回答(2)

- アドレス一覧は「研究室にあった XBee すべて」のメモ。**0 番は現地で稼働中の旧親機、11 番はこの Pi の v2 親機**に使った。
  子機は 1〜10 と 12 の **11 台**
- この Pi はいずれ現地の親機を置き換える予定だが、**当面は研究室に置く**(モバイル通信のテストがまだ)
- GAS(tambo_data2)のデプロイは**まだ**。`url` と `token` はユーザーが自分で書く(会話に出さない)方針で合意
- この Pi で動かすプログラムは v2 に入れ替えてよい、との指示

## 2026-10-01 Phase 3: サービス化(url / token 未設定のまま常駐)

### やったこと

1. 旧サービスを無効化: `sudo systemctl disable --now xbee_sensor.service xbee_node.service`
   - ユニットファイル(`/etc/systemd/system/xbee_*.service`)と旧コード(`~/xbee_sensor`、`~/tambokoki`)は残してある
   - 戻し方: `sudo systemctl disable --now tanbo-parent && sudo systemctl enable --now xbee_sensor.service`
2. README の手順で導入: ユーザー `tanbo`、`/opt/tanbo`(venv 込み)、`/etc/tanbo/parent.toml`(640 root:tanbo)、
   `/usr/local/bin/tanboctl`、`/etc/systemd/system/tanbo-parent.service`、`enable --now`
3. `/etc/tanbo/parent.toml` の内容: `port` は `...AQ04PSC2...`、`[nodes]` は 1〜10 と 12 の 11 台、`interval_s = 600`。
   **`url` は `http://127.0.0.1:9/unset`(どこにも送らない仮の値)、`token` は example の文言のまま**
4. `~/tanbo_test.*`(Phase 2 の一時ファイル)は削除した

### README との差(修正済み)

- **`/dev/ttyUSB0` のグループが `dialout` ではなく `plugdev` だった。** FTDI(0403:6001)に対して
  `60-openocd.rules` / `60-flashrom.rules` が `GROUP="plugdev"` を付けるため(デスクトップ版イメージに入っている)。
  `tanbo` ユーザーを `dialout,plugdev,i2c` に入れ、ユニットの `SupplementaryGroups` と README の `useradd` にも `plugdev` を足した
- `parent.example.toml`: `port` をこの Pi の XBee に合わせ、`[nodes]` から 0 と 11 を外して理由をコメントした

### 確認できたこと

- `systemctl status tanbo-parent` が active、journal にエラーなし(送信失敗の WARNING は `url` 未設定のため想定どおり)
- 最初のサイクルは **18:10:00**(10 分境界)。`1/11 OK in 18944 ms`、Node 2 は `OK_V1` 74.6 cm、ほかは `TX_FAIL`
- `tanboctl status`(`sudo` で実行)で次回 18:20:00、未送信 計測 11 / 健全性 1
- **ウォッチドッグ**: 18:10:30 に `systemctl kill -s SIGSTOP` → 18:15:28 に systemd が SIGABRT で落とし(`Failed with result 'watchdog'`)、
  20 秒後の 18:15:48 に再起動。再起動後も未送信 11 / 1 は SQLite に残っていた
- 再起動後も XBee を開き直せた

### 未確認 / 残り

- **GAS への送信**: `url` / `token` 未設定のため未確認。未送信は `/var/lib/tanbo/tanbo.db` に溜まり続ける
  (11 台 × 10 分で 1 日約 1600 行。`retain_days = 365`)。設定後にまとめて送られるはず
- ユーザーが研究室でやること:
  1. README「1. GAS」で tambo_data2 にデプロイし、URL と TOKEN を控える
  2. `sudoedit /etc/tanbo/parent.toml` で `url` と `token` を書く
  3. `sudo systemctl restart tanbo-parent`、`sudo tanboctl status` で未送信が減ること、シートに行が増えることを確認
- `tanboctl status` の「最終送信」は、送信失敗中でも時刻が出ることがあった(18:10:18 と表示、実際は未送信 11 件のまま)。
  表示の意味(最終成功か最終試行か)は未調査
- この Pi の再起動後に自動で立ち上がるかは未確認(再起動していない)
- モバイル通信は未テスト(モデム未接続、Wi-Fi で運用中)。Phase 4(堅牢化)は未着手
- GitHub への push は認証がなくできていない。コミットは Pi のローカル `main` にある

## 2026-10-01 エラーの出方の現状確認と、パターンの整理

コードは変更していない。「実機で確認」と書いたもの以外は、コードとテストから読み取った想定。

### エラーが出る場所(現状)

| 場所 | 見えるもの | 見方 |
|---|---|---|
| 計測行(SQLite → `data_YYYY-MM`) | ノードごとの `status`、`tx_status`、`rtt_ms`、`raw` | シート / `sudo tanboctl status` / `tanboctl get <n>` |
| 健全性行(→ `health_YYYY-MM`、`親機`) | `n_ok/n_nodes`、`cycle_ms`、`queue_m/h`、`xbee_ai`、`upload_err`、`synced`、`boot_id` | シート |
| journal | 親機プロセスの WARNING / ERROR / CRITICAL、systemd の再起動記録 | `journalctl -u tanbo-parent` |
| `tanboctl` 自身 | 権限なし、サービス停止、設定にないノード | 標準エラー、終了コード 1(実機で確認) |
| GAS のメール | 親機のハートビートが 40 分途絶 / 復旧 | `checkStale` |

### 現状の出方で気づいた点(実機で確認)

1. **journal の優先度がすべて 6(info)**。レベルは本文の文字列にしかなく、`journalctl -p warning` では絞れない。
   `journalctl -u tanbo-parent | grep -E "WARNING|ERROR|CRITICAL"` が必要
2. **送信エラーの文面が 200 文字で切れ、肝心の原因が落ちる**。いまの文面は
   `ConnectionError: HTTPConnectionPool(host=..., port=9): Max retries exceeded with url: ... Failed to establish a new ` で終わり、
   末尾の「Connection refused」などが見えない。journal・`tanboctl status`・`health.upload_err` のどれも同じ
3. **`tanboctl status` の「最終送信」は最後に POST が成功した時刻ではない**。送る行が 0 件でも「成功」として時刻が入る
   (`uploader.last_ok`)。未送信が残っているのに時刻が出ることがある
4. **ノードごとの失敗は journal に出ない**。出るのは `cycle 19:10:00: 1/11 OK in 18947 ms` だけ(`BAD_REPLY` のみ WARNING が出る)。
   どのノードがなぜ失敗したかは DB / シート / `tanboctl status` を見る必要がある
5. **`tanboctl status` の表に `tx_status` と `rtt_ms` がない**。`TX_FAIL` の種類は `tanboctl get <n>` かシートでしか分からない
6. **README と GAS「説明」シートの例は 0x21 だが、実機で出たのは 0x24(10 進 36)**。シートには 10 進で入る
7. 子機ごとの異常を知らせる通知はない(メールは親機の途絶だけ)。`最新` シートの「連続失敗」を見に行く必要がある

### パターンと識別方法

子機・無線側(1 計測行で識別):

| 原因 | status | tx_status | そのほかの手がかり |
|---|---|---|---|
| 子機の電源断・ネットワーク未参加 | `TX_FAIL` | 0x24 (36) | 約 1.85 秒で返る。**実機で確認** |
| 参加済みだが圏外・経路切れ | `TX_FAIL` | 0x21 (33) / 0x25 (37) の想定 | 未確認。同じノードで 0x24 と区別できるはず |
| 電波の混雑 | `TX_FAIL` | 0x01 / 0x02 の想定 | 未確認 |
| XBee は生きているが ESP32 が応答しない(固まり、配線、電源) | `TIMEOUT` | 0 | `reply_timeout_s`(3 秒)待つので `cycle_ms` が伸びる |
| センサーがエコーを取れない | `NO_ECHO`(v2)/ `NO_DATA`(v1) | 0 | v2 は `n_ok=0` |
| 測定が不安定(エラーではない) | `OK` | 0 | `Valid/Tries` が低い、`EchoMin`〜`EchoMax` の幅が広い |
| 応答の文字化け・途中切れ | `BAD_REPLY` | 0 | `Raw` に原文、journal に `node N bad reply:` |
| 応答が遅れて次の番に届く | その回は `TIMEOUT` | 0 | journal に INFO `late reply` / `out-of-turn` / `stale`(v1 は seq がないので遅延と判定できない) |
| 子機の再起動 | `OK` | 0 | `ChildUptime_s` が前回より小さい(v2 のみ) |
| 一覧にない XBee からの受信 | 行なし | - | journal に WARNING `frame from unknown MAC`(1 時間に 1 回まで) |

親機 XBee 側(全ノードが同じ status になる):

| 原因 | 見え方 |
|---|---|
| XBee が抜けた・ポートが開けない・権限なし | 全ノード `RADIO_ERR`、`XBeeAI` 空、journal に ERROR `XBee open failed:` / `send to node N failed:` / `XBee ping failed:`、`tanboctl status` が `XBee NG`。30 分続くと CRITICAL `fatal: XBee unavailable` で再起動 |
| AP=1 でない | 上と同じで、文面が `コーディネータは AP=1 が必要` |
| ネットワーク未形成 | 全ノード `TX_FAIL`、`XBeeAI` が 0 以外 |
| 全子機が本当に不在 | 全ノード `TX_FAIL`、`XBeeAI = 0`(上と `XBeeAI` で区別) |

送信側(`upload_err` の先頭の例外名と `queue_m` の増加で識別):

| 原因 | `upload_err` の出方 |
|---|---|
| 回線断・DNS 不可・URL 未設定 | `ConnectionError: ...`(**実機で確認**。DNS なら文中に `NameResolutionError` の想定) |
| 回線が遅い | `ReadTimeout` / `ConnectTimeout` |
| URL 違い・デプロイ削除 | `HTTPError: 404 ...` など |
| ウェブアプリのアクセスが「全員」でない | `RuntimeError: non-JSON response: '<!DOCTYPE html...'`(ログイン画面が返る想定) |
| トークン違い | `RuntimeError: GAS error: bad token`(テストで確認) |
| GAS 側の例外・ロック待ち・割り当て超過 | `RuntimeError: GAS error: <GAS のメッセージ>` / `lock timeout` |

送信が失敗している間は `upload_err` 自体がシートに届かない。その間に外から分かるのは GAS のメール(40 分途絶)だけ。

親機本体(journal と健全性行の途切れ方で識別):

| 原因 | 見え方 |
|---|---|
| プロセスが固まった | journal `Failed with result 'watchdog'` → 20 秒後に再起動(**実機で確認**) |
| プロセスが落ちた | journal にトレースバック、`systemctl show -p NRestarts` が増える。`boot_id` は変わらない |
| 電源断・OS 再起動 | `BootId` が変わる、`Uptime_h` が小さくなる、健全性行が飛ぶ |
| 設定ファイルの誤り | 起動のたびに `ConfigError` で落ち、20 秒ごとに再起動を繰り返す。行は増えない |
| 計測が周期に間に合わない | journal WARNING `cycle overran; skipped slot(s)`、サイクルが抜ける |
| 時計が未同期・大きく進んだ | `ClockSynced = 0`、journal WARNING `clock jumped forward` |
| ディスク満杯・DB 書き込み失敗 | journal に `cycle failed` とトレースバック、`DiskFree_MB` が小さい |

### 直すとよさそうな点(未着手。ユーザーと相談)

- ログレベルを journal の優先度に反映する(`<3>` などの接頭辞)→ `journalctl -p warning` で絞れる
- 送信エラーを「分類 + 末尾の原因」に整える(例 `NET: Connection refused`)。200 文字切りで原因が落ちないようにする
- 「最終送信」を最後に POST が成功した時刻にし、「最終試行」と分ける
- サイクルのログに失敗ノードの内訳を 1 行で出す(例 `TX_FAIL(0x24): 1,3-10,12`)。状態が変わったときだけ出す形でもよい
- `tanboctl status` の表に `tx` と `rtt` の列を足す
- README と GAS「説明」の TxStatus の例に 0x24(36)を足す

## 2026-10-01 エラー表示の改善(実装・導入済み)

前節「直すとよさそうな点」の 6 項目を実装し、`/opt/tanbo` に入れ直してサービスを再起動した(19:43)。
プロトコルと GAS に送る列は変えていない(`UploadErr` 列の文面の形式だけ変わる)。

| 項目 | 変更 | 実機での確認 |
|---|---|---|
| 送信エラーの文面 | `uploader.describe_error` で「分類: 原因」に整形(NET / TIMEOUT / HTTP / RESP / GAS / ERR) | `NET: ConnectionRefusedError: [Errno 111] Connection refused` |
| 失敗ノードの内訳 | サイクルのログに追記。内訳が変わったサイクルだけ WARNING | `cycle 19:44:06: 1/11 OK in 18961 ms; TX_FAIL(0x24): 1,3-10,12` |
| journal の優先度 | systemd 配下では行頭に `<N>` を付ける(`JournalFormatter`) | `journalctl -u tanbo-parent -p warning` で WARNING だけ出た |
| 最終送信 | `last_ok` は GAS が受理した POST の時刻だけ。`error_since`(連続失敗の開始時刻)を追加 | `最終送信成功 -`、`送信エラー(10-01 19:43:20〜): ...` |
| `tanboctl status` の表 | `tx`(16 進)と `rtt[ms]` の列を追加 | `TX_FAIL 0x24`、`OK_V1 0x00 151` |
| 文書 | README に「エラーの見方」、TxStatus の例に 0x24。GAS「説明」に TxStatus と UploadErr の説明 | - |

- テスト 2 件追加(`test_summarize_failures`、`test_describe_error`)、既存テストに HTTP 500 と `last_ok` の確認を追加。計 10 件
- **`test_service_and_ctl` が 1 回だけ失敗した**(全体実行 5 回 + 単体 8 回のうち 1 回。`assert 7 ...`)。
  再現せず原因は未特定。10 秒周期の自動サイクルと送信の待ち時間(10 秒)の競合と推測しているが、
  今回の変更で起きるようになったのか、もとからあったのかは切り分けできていない
- GAS のテスト(`node gas/test_gas.js`)は Pi に node がなく未実行。`Code.gs` の変更は「説明」シートの文面 2 行だけ
- 導入確認のため `tanboctl poll` を 1 回実行したので、19:44:06 に 10 分境界でないサイクルが 1 つ記録されている
- 未確認の分類: `TIMEOUT` / `RESP` / `GAS` / DNS 失敗時の `NET` は実回線では出していない(`GAS` と `HTTP` はテストで確認)

## 2026-10-02 GAS への送信を開始

- ユーザーが tambo_data2 に `Code.gs`(コミット 519aea9 の版)をデプロイした。ブラウザで `/exec` を開いて `{"ok":true,...}` を確認済みとのこと
- ユーザーの了承のもと、URL とトークンを会話経由で受け取り、こちらで `/etc/tanbo/parent.toml` に書いた(値はここには書かない)。
  書き換え前の設定は `/etc/tanbo/parent.toml.bak`(仮の URL のもの、640 root:tanbo)
- 10:03:45 に `systemctl restart tanbo-parent`

### 結果

- 溜まっていた分がすべて送られた: 健全性 97 行、計測 1067 行(2026-10-01 18:10 〜 2026-10-02 10:00)。未送信 0 / 0
- 送信は 500 行ずつ。健全性 97 → 計測 500 → 500 までは約 17 秒で完了
- **3 回目(残り 67 行)で GAS が一度だけエラーを返した**:
  `GAS: This operation is not supported for this document: <スプレッドシート ID>`(10:04:18)。
  30 秒後の自動再送(10:04:53)で `uploaded 67 rows` / `upload recovered` となり解消。親機側では何もしていない
  - 原因は未特定。同じ呼び出しが 30 秒後には通ったので、Google 側の一時的なエラーと見ている。
    繰り返すようなら `health` シートの `UploadErr` に同じ文面が残るので、頻度を見る
  - エラー表示の改善(分類 `GAS:`、`送信エラー(時刻〜)`、`upload recovered`)は実回線でも意図どおりに出た
- シート側(`data_2026-10`、`health_2026-10`、`最新`、`親機`)はユーザーが見て「言われたとおりになっていると思う」との回答。
  行数や重複の有無を数えて確かめたかどうかまでは聞いていない

### 残っていること

- Pi 本体を再起動したあと自動で立ち上がるかの確認(未実施)
- モバイル通信のテスト(モデム未接続)、Phase 4(堅牢化)の提案
- GitHub への push(Pi に認証がない。ローカル `main` が origin より 5 コミット先)
- `test_service_and_ctl` の偶発的な失敗の原因
- 子機の v2 ファームへの入れ替え(現状は Node 2 が旧ファームで `OK_V1`)

### 10:06〜10:12 に USB の通信端末が挿されていた(送信が一時失敗 → 自動復旧)

- カーネルログ: 10:06:03 に USB 1782:4d00 → 切り替わって **1782:4d27「Unisoc Phone」**、`rndis_host` で `usb0` ができた。10:12:21 に抜かれた
  (Pi の手元にいる誰かが挿したと思われる。ユーザーに確認する)
- NetworkManager が有線用の接続設定 `netplan-eth0` を `usb0` に適用し、DHCP で 192.168.100.2 を取得、
  **Wi-Fi より優先して既定経路と DNS が `usb0` に切り替わった**
- その間の送信は `NET: gaierror: [Errno -3] Temporary failure in name resolution` で失敗(10:11:15、10:12:03)。
  つまり端末経由では名前解決ができていなかった(SIM 未開通・圏外・APN 未設定などの可能性。未調査)
- 抜かれたあと Wi-Fi に戻り、10:13:22 に送信成功。10:10 のサイクル分(計測 11 / 健全性 1)も送られて未送信 0 / 0
- XBee(`/dev/ttyUSB0`)には影響なし。この端末は ttyUSB を生やさず、ModemManager も不要な RNDIS(USB テザリング型)だった
- モバイル通信テストへの示唆: この型の端末は挿すだけで既定経路になる。回線が通じていない端末を挿しっぱなしにすると、
  Wi-Fi があっても送信できなくなる。`[health] modem = "mmcli"` の電波強度はこの型では取れない

## 2026-10-06 現状確認(14:26 時点、変更なし)

読み取りだけ。`sudo` はパスワードが要るため使っていない(`tanboctl status` と DB の中身は未確認)。

### 要点

1. **Pi は 2026-10-05 12:20 に再起動しており、`tanbo-parent` は自動で立ち上がった**(再起動後の自動起動は確認できた)
2. **再起動以降、親機 XBee(AQ04PSC2)が一度も挿さっていない。** `/dev/serial/by-id/` なし、`lsusb` にも FTDI なし。
   - 全サイクル `0/11 OK; RADIO_ERR: 1-10,12`。この 26 時間、計測データは取れていない
   - 30 分ごとに CRITICAL `fatal: XBee unavailable for >1800s` → 20 秒後に systemd が再起動、を繰り返している(`NRestarts=34`)。設計どおりの動き
   - 送信は動いているので、シートには RADIO_ERR の計測行と健全性行が 10 分ごとに入っている
3. **USB の通信端末(Unisoc、1782:4d28)が挿しっぱなし。** 今回は `cdc_ether` で `eth1`(10-02 は `rndis_host` の `usb0`)。
   NetworkManager の「Wired connection 1」が適用され、metric 100 で **Wi-Fi(metric 600)より優先の既定経路**になっている。
   現在は端末経由で通信できている(`curl --interface eth1` で google 200 / 0.7 秒、wlan0 は 5.4 秒)
   - 10-05 15:55 に端末が切り替わった直後〜16:37 は `NET: gaierror`(名前解決失敗)で送信が止まっていた
   - 10-06 05:32 に端末が一度切断・再接続(4d28 として再登録)
4. tailscale が入っていて、DNS は `100.100.100.100`(MagicDNS)

### 送信の一時エラー(すべて次の再送で回復、未送信は残っていない様子)

| 期間 | 文面 | 回数 |
|---|---|---|
| 10-05 16:00〜16:37 | `NET: gaierror: Temporary failure in name resolution` | 11 |
| 10-05 22:01〜10-06 14:20 | `HTTP: 404 Not Found` | 11 |
| 10-06 09:40 / 12:11 / 12:20 | `ERR: KeyError: 'hwm'` | 3 |

- 404 と KeyError は 10-06 に集中し、多くが再起動直後(約 20〜40 秒後)の最初の送信で出ている
- `KeyError: 'hwm'` は、GAS の応答が `{ok: true}` なのに `hwm` がない、つまり **`doGet` の応答(`{ok, version}`)が返ってきた**と推定。
  GAS の POST → 302 → リダイレクト先の取得が、何らかの理由で `/exec` への GET になった可能性。404 も同じリダイレクト段階の失敗かもしれない
- GAS 側は `hwm` で重複を捨てるので、POST 自体は通っていて応答だけ失われていても、再送で二重にはならない
- 端末経由(eth1)になってから増えたのか、Google 側の問題かは未切り分け
- `uploader._post` は `res["hwm"]` が無いと素の `KeyError` になる。`RESP: missing hwm` のような分類にするとよい(未修正)

### ユーザーに確認したいこと

1. 親機 XBee を抜いたのは意図的か(再起動の前後で外した?)。挿せば次のサイクルで自動的に計測が再開する
2. USB の通信端末は、モバイル通信テストとして挿したままにしているか。Wi-Fi より優先経路になっている点は意図どおりか
3. XBee がない間、30 分ごとの再起動ループと RADIO_ERR 行の送信をこのまま続けてよいか(止めるならサービス停止に sudo が要る)

### 前回からの残り(変化なし)

- GitHub への push(ローカル `main` が origin より 7 コミット先)
- `test_service_and_ctl` の偶発的な失敗の原因、Phase 4 の提案、子機の v2 ファーム入れ替え

## 2026-10-06 チャット側からの変更(Pi への導入待ち)

PC 側の Claude が入れた変更。**この Pi にはまだ入っていない**。テストは 18 件すべて成功(クラウド上、実機未確認)。

### 内容

1. **操作画面 `tanbo-web` を追加**(`parent/tanbo/web.py`、`parent/tanbo/static/index.html`、`parent/systemd/tanbo-web.service`)
   - 旧親機と同じく、スマホから Tailscale 経由で `http://<親機の Tailscale 名>:8080/` を開いて操作する。GAS からの操作はしない
   - 計測サービスとは別プロセス。SQLite を読み取り専用で開き、操作は制御ソケット経由(tanboctl と同じ口)。標準ライブラリのみ
   - `[web] allow_interfaces = ["lo", "tailscale0"]` に届いた接続だけ受け付ける(Wi-Fi・USB 通信端末側からは 403)
   - `store.py` に索引 2 つ(`(node, id)`、`(node, ts)`)を追加。`tanbo-parent` の再起動時に作られる
2. **`KeyError: 'hwm'` / 404 への対処(仮説に基づく)**
   - 仮説: GAS の `/exec` の手前で script.google.com 内の 302 転送が挟まると、requests が POST を GET に変えて
     `/exec` の doGet が走る → `{ok, version}` が返り `hwm` がない。プロセス再起動直後(Cookie のない新しいセッション)に多い点と合う
   - `uploader._request_gas` でリダイレクトを自前でたどる。結果ページ(`/macros/echo`、googleusercontent)だけ GET、それ以外は POST のまま送り直す
   - `hwm` がない応答は `RESP: 応答に hwm がない (<経路>)` に分類。経路(例 `script.google.com→302:script.googleusercontent.com/echo`)が
     `UploadErr` に残るので、再発したらそれを見れば仮説の当否が分かる
3. **XBee が抜けているときは 30 分ごとの再起動をしない**
   - `port` のパスが存在しないときは fatal にせず、30 秒ごとに開き直しを試みる(挿せば自動で再開)。WARNING は 30 分に 1 回
   - デバイスはあるのに使えない場合は従来どおり 30 分で再起動
4. `test_service_and_ctl` の偶発的失敗: 送信待ちを 10 秒 → 30 秒にし、送信スレッドを起こしてから待つようにした(原因の推定は前回のとおり)

### この Pi でやること(sudo が要る)

```bash
cd ~/tanbo_dam && git pull
cd parent && . .venv/bin/activate && pip install -e . && python -m pytest -q tests && deactivate
sudo cp -r ~/tanbo_dam/parent/* /opt/tanbo/ && sudo /opt/tanbo/venv/bin/pip install /opt/tanbo
sudo cp /opt/tanbo/systemd/tanbo-web.service /etc/systemd/system/
sudoedit /etc/tanbo/parent.toml       # 末尾近くに [web] を追加(parent.example.toml の [web] をそのまま)
sudo systemctl daemon-reload && sudo systemctl restart tanbo-parent && sudo systemctl enable --now tanbo-web
```

- 確認: `systemctl status tanbo-web`、スマホ(tailnet 内)から `http://<Tailscale 名>:8080/` が開く、
  Wi-Fi 側の IP:8080 では 403 になる(`curl -i http://<wlan0 の IP>:8080/`)
- `[web]` を書かなくても既定値(0.0.0.0:8080、lo と tailscale0 のみ)で動く

## 2026-10-06 ユーザーからの回答(3)

- 操作画面(tanbo-web)を導入し、スマホから Tailscale 経由で開けることをユーザーが確認した
- **ネットワークの優先順位は今のまま**(USB 通信端末が Wi-Fi より優先)。設置場所では USB 通信端末だけで通信するため。
  研究室で端末の名前解決が失敗している間に送信が止まるのは許容(未送信は SQLite に残り、つながれば送られる)

## 2026-10-06 子機 v2 の机上試験(チャット側 Claude、操作画面 API と子機 USB シリアルから観察)

- 親機 p3 は稼働中(10 分周期、XBee MAC 0013A200423EB740)。15:10 までノード全体が RADIO_ERR → 親機 XBee が外れていた時間帯。15:18 以降は無線 OK
- ノード 2 = 机上の v2 子機(ESP32、ラップトップ COM12)
  - 15:20 OK(343 µs ×7、≒5.9 cm)→ 15:22〜15:30 TIMEOUT(tx_status=0、つまり子機 XBee までは配送されているのに応答なし)。原因は未特定
  - 15:35 ごろ子機をリセット → 15:40 は NO_ECHO(rtt 695 ms)。子機ログでは REQ を受信し D2 を返しているが、7 回とも pulseIn=0
  - → XBee↔ESP32 の UART は往復とも通っている。HC-SR04 のエコーが GPIO18 に来ていない(TRIG/ECHO/5V/GND/分圧を確認)
- ほかのノード(1,3〜8,10,12)は TX_FAIL 0x24(Address not found)、9 は旧ファームで OK_V1

## 2026-10-08 親機の地点のセンサ(USB の ESP32)を導入(チャット側 Claude)

- 親機に USB でつないだ ESP32 + HC-SR04 を、ノード 11 として計測するようにした(`cfd612b`、設定 `[local]`)。ファームは子機と同じ v2.1.0(USB からの REQ にも USB へ D2 を返す)
- ESP32 は 10-06 のノード 2 の基板(CP2102N)。p3 では `/dev/serial/by-id/usb-Silicon_Labs_CP2102N_...`(ttyUSB1)
- ポートを開くと ESP32 がリセットされる(POWERON_RESET)。2.5 秒以内に起動し終わるので、開いた直後に 2.5 秒待つ実装で足りる。毎サイクルは開き直さない
- 10-06 に 0 µs だったエコーは取れるようになっていた(配線は直った模様)
- 17:15 の再起動から稼働。手動問い合わせ OK 7/7(38.9 cm、rtt 0.4 s)、17:20 の定期計測で記録・GAS 送信まで確認(この回はセンサの向きのためか NO_ECHO)
- GAS の説明シートの `PORT_ERR` の行は、次の GAS 再デプロイで反映される(動作には影響なし)

## 2026-10-08 親機の地点のセンサの抜き差しでサイクルごと落ちる不具合(チャット側 Claude)

- 17:47:59 に ESP32 の USB が抜け、17:49 に挿し直されて ttyUSB1 → ttyUSB2 に変わった。サービスは古いポートを開いたままで、
  送るたびに `termios.error: (5, 'Input/output error')`(`reset_input_buffer` の tcflush)
- `termios.error` は OSError の仲間ではなく `local.py` で拾えていなかったため、`run_cycle` ごと例外で落ち、
  **17:40 を最後に XBee の子機も含めて何も記録されなかった**(設置チェックの 1 分周期でも値が出ない、として気づいた)
- 修正: `local.py` で `termios.error` も拾って PORT_ERR → 閉じて次のサイクルで開き直す(by-id のパスは同じなので戻る)。
  `poller` は親機の地点のセンサの想定外の例外でも PORT_ERR を 1 行記録し、XBee の子機の結果は残す。回帰テスト 2 件、計 28 件成功

## 2026-10-16 2 台目の親機 par2 のセットアップ開始(チャット側 Claude、SSH で作業)

- 目的: 同じ現場に親機を 2 台置き、普段は別々の子機を担当、障害時に担当を入れ替える(判断は GAS に集約する方針で検討中)
- par2: Raspberry Pi 4 Model B(8 GB)、Debian 13 trixie、Python 3.13.5、Wi-Fi のみ、時刻同期済み、
  par2 ユーザーは dialout / plugdev / i2c 所属。sudo はパスワードが要る。Tailscale 未導入、USB シリアルなし
- `~/tanbo_dam`(f2e9816)を clone、`parent/.venv` で pytest 28 件成功(116 秒)
- 設定の下書き `~/parent2.toml.draft`: parent_id = "parent-2"、[nodes] はすべてコメント、port は XBee を挿してから書く
- 冗長化の前提(調べて分かったこと): 子機 XBee は透過モード + DH/DL=0 なので、応答は REQ の送り主ではなくコーディネータへ返る。
  1 つの PAN にコーディネータは 1 台だけなので、par2(ルータ)からの REQ の応答は p3 に届いてしまう。
  XBee 11 は CE=1(10-01 に確認)。現地で XBee 11 を挿したラップトップから応答が返ったのは、ラップトップがコーディネータだったため
  → 2 台で担当を自由に替えるには、子機を API モードにして「送り主に返す」ファーム変更が要る(研究室での確認待ち)

## 2026-10-21 2 台構成の決定と、研究室での確認テストの準備(チャット側 Claude)

- 決定(ユーザー): **GAS は分担表(どの親機がどのノードを測るか)も返す**。「GAS は受信専用、操作しない」を改める
  (CLAUDE.md の決定事項は実装のときに書き換える)。返すのは分担表だけで、それ以外の命令は親機が受け付けない形にする
- 決定: 親機用の XBee は番号の後ろから使う。**12 = 研究室用コーディネータ(現地に持ち込まない)、10 = par2(ルータ、AP=1)**
- 決定: 研究室で確認テストをしてから現地に行く。電源(大きい蓄電池など)は場所ごとに要検討
- 現地の p3: 10-16 03:10 停止 → 10-17 07:00 ごろ再起動(稼働時間がリセット = 電源断だった)→ 10-20 06:10 にまた停止。
  どちらも夜明け前。稼働 71 時間、送信エラーなし。蓄電池 24 Ah では一晩がぎりぎりの見込み
- 確認テスト用に `child/tools/xbee_lab.py` を追加(par2 の parent/.venv で動く): XBee の設定読み書き、子機の設定を無線越しに読む、
  コーディネータとルータの両方から REQ を送って、D2 応答がどちらに届くかを記録する

### 研究室での確認テストの結果(2026-10-21、par2 + xbee_lab.py)

- 準備: XBee 12(0013A200423EC8E7)・10(0013A200423EAFE2)を par2 に挿したところ、**2 台とも CE=1(コーディネータ)で、
  同じ ID 1114 の別々のネットワーク**(12: CH 0x16 / OI 0934、10: CH 0x11 / OI 09B5)を作っていた。
  10 を CE=0(ルータ)、AP=1、JV=1 に書き換え → 10 秒で 12 のネットワークに参加
- 子機: XBee 6(0013A200423EB0A3)+ **旧ファーム(v1、応答 `ID3,...`)**。CE=0、AP=0、DH/DL=0、ID 1114、CH 0x16。
  電源を入れ直すまで 12 のネットワークにいなかった(10 が作っていた方にいたと思われる)
- テスト 1(コーディネータあり、wait 5 s): コーディネータから 3 回 → 応答 2/3 がコーディネータに(v1 は間が空いた直後の 1 回目を落とす)。
  **ルータ(par2)から 3 回 → 配送 3/3 成功、応答 3/3 がコーディネータに届き、par2 には 0**
- テスト 2(コーディネータ 12 を抜く): ルータは AI=00 のまま参加を保つ。**ルータ → 子機の配送 3/3 成功、応答 0/3**(居ないコーディネータ宛て)。
  ルータからの遠隔 AT(子機の設定読み出し)は ATCommandException で失敗(コーディネータからは成功していた。原因未確認)
- 結論: 透過モード + DH/DL=0 のままでは 2 台構成は成り立たない。コーディネータが止まっても配送はできるので、
  **子機を API モードにして送り主へ返す(v2.2)** と、どちらの親機からも、コーディネータ不在でも応答を受け取れる見込み。
  遠隔 AT で DH/DL を書き換える案は、コーディネータ不在で通らなかったので頼らない

## 2026-10-21 par2 の GPIO 直結 HC-SR04(チャット側 Claude)

- par2 は親機の地点のセンサを USB の ESP32 ではなく、GPIO に直接つなぐ。シールドを製作:
  物理ピン 2 = 5V → VCC、16 = GPIO23 → TRIG、18 = GPIO24 ← ECHO、20 = GND。ECHO は 10kΩ(直列)/20kΩ(GPIO24–GND)で分圧(実測 3.3 V)。
  VCC–GND 間に 100 µF + 0.1 µF
- ソフト: `[local] type = "gpio"`(local.GpioSensor)。libgpiod v2 のエッジイベントのカーネル時刻でパルス幅を測る。子機と同じ 7 回・60 ms 間隔・290〜11650 µs。
  par2 の system python3 には gpiod 2.2.0 があるが、サービスの venv にはまだない(pyproject に extra `gpio` を追加)
- 実測(system python3、一時フォルダのコード):
  - TRIG の長さを 0.1〜2.1 ms に変えても、ECHO の立ち上がりは TRIG を下げてから約 2.24 ms で一定 → 配線・分圧・GPIO は正常。
    この待ち時間はセンサ 2 個とも同じで、このロットの HC-SR04 の仕様と思われる(子機のものは普通は約 0.5 ms)
  - **1 個目のセンサ**: 約 38 cm の壁ではエコーが取れず約 97 µs の短いパルス、20 cm では約 1,800 µs(≒31 cm)で一定 → 故障扱いで使わない(ユーザー判断)
  - **差し替えたセンサ**: 20 cm で約 1,410〜1,700 µs(≒24〜29 cm)。実距離より長め・ばらつきあり。置き方(机の反射)の可能性。現地でメジャーと比べる

### 2026-10-21 追記: 決定事項

- 子機はメンテナンス中。研究室でのテスト 3(v2.2.0 + AP=1)は待ち
- **par2 は今の node 4 の地点に、node 4 の子機の代わりに置く**(地点は Vault の計測地点の表 = Google マップの共有リスト)
- par2 の地点のセンサの番号は、p3(XBee 11 = node 11)にそろえて **par2 の XBee の 10** を推奨(ユーザーの仮案は 12。確定待ち)。
  10 と 12 は親機用になったので、設定例の [nodes] から外した。**p3 の /etc/tanbo/parent.toml の [nodes] からも外す必要がある**(p3 が戻ったら)
- GAS の分担表: 止まった親機が戻っても、担当は**手動で戻す**(自動で戻すと、止まったり動いたりを繰り返したときに担当が行き来するため)

## 2026-10-21 分担表の実装(チャット側 Claude)

- par2 の地点のセンサは **node 10**(確定)。GAS: 戻すのは手動
- GAS(Code.gs v2.2.0): 「分担」シート(Node / 担当親機 / 変更日時 / 理由)を全応答で `assign` として返す。初期値は 2・4・11 → parent-1、10 → parent-2。
  親機ごとのハートビート(hb_<parent_id>)、途絶・復旧メールも親機ごと。FAILOVER_MIN(30 分)途絶えた親機の担当を、動いている親機へ移す(地点のノードは除く、戻さない)。
  `data_` / `health_` / `最新` の末尾に Parent 列(既存シートは見出しだけ足す)、「親機」シートは親機ごとに 1 列(旧「値」列は parent-1 として引き継ぐ)
- 親機: assign.Assignment が応答の表を受け取り、自分の担当だけを測る。meta に保存(変わったときと 1 時間ごと)。表がなければ `[assign] initial`(なければ [nodes] 全部)。
  地点のノードは常に自分で測る。POST に local_node を足した。status / tanboctl / 操作画面に担当を表示
- 確認: par2 で pytest 37 件成功、node gas/test_gas.js 成功。実機(GAS の再デプロイ、2 台運用)は未確認
- 注意: 担当を引き継いでも、子機が AP=0(透過)のままだと応答はコーディネータ(p3)に返るので、p3 が止まった状況では引き継いだ側に応答が届かない。
  フェイルオーバーが役に立つのは、子機を v2.2.0 + AP=1 にしてから

### 2026-10-21 GAS v2.2.1: Node 列の日時書式の不具合を修正

- setup 後の実シートを確認したところ、「分担」の Node 列が 1900-01-01 などの日時表示になっていた。
  getOrCreateSheet_ が新しいシートすべての A:B に日時の書式を付けていたため(月別シートの Timestamp / CycleTime 用)
- Apps Script は日時の書式のセルを getValues で Date として返すので、Node を数値として読めない。
  **v2.1 から「最新」シートの行が二重化していたのもこれが原因**(既存のノードの行が見つからず、新しい行を足していた)。
  v2.2.0 のままだと分担表のノード番号も壊れる
- 修正(v2.2.1): 日時の書式は月別シートだけ。Node 列は数値の書式。setup で「最新」「分担」の書式を直す。
  nodeNum_ で Date をシリアル値に戻して読む。「最新」は重複をまとめ、余った古い行を消す
- 確認: GAS テストの模型を「日時の書式のセルは Date で返す」ように直し、旧版の状態(日時の書式 + 重複行)からの回復を試験。
  旧い読み方に戻すとテストが失敗することも確認

### 2026-10-21 GAS v2.2.2: 日時でない列の表示崩れを修正

- v2.2.1 の setup 後に、Node 列が数字で表示されることを確認(「分担」2/4/10/11、「最新」1〜12)。「最新」の重複行は次の送信でまとまる
- ほかにも、同じ原因(A:B の日時書式)と Sheets の自動変換による表示崩れがあった(記録された値は正しい):
  - 「最新」の Valid/Tries: "7/7" が 7 月 7 日の日付に自動変換されていた → 列を文字列の書式にしてから書く。日付になっていたものは M/d に戻す
  - health_ の Interval_s(B 列): 600 秒が 1901-08-22 と表示 → 健全性シートは A 列だけ日時の書式。setup で既存シートの B 列を数値の書式に
  - 「親機」の値の列: 600 などが日付で表示 → setup で書式を消す(最終ハートビートの行だけ書くたびに日時の書式)
- 確認: 模型に「文字列の書式でない列に "7/7" を書くと日付になる」を足して試験。修正を外すとテストが失敗することも確認

### 2026-10-21 GAS v2.2.3: 「親機」シートの表示崩れ

- v2.2.2 の setup 後、health_ の Interval_s は 600 と表示されるようになった。「最新」の日付になっていた Valid/Tries は次の書き込みで戻る
- ただし「親機」シートは日付の表示のまま。setup の clearFormat(書式を消す)では直らなかった(同じ setup の health_ は setNumberFormat で直った)
- 修正(v2.2.3): 「親機」シートは 2 行目(最終ハートビート)を日時、3 行目以降を文字列('@')の書式に明示する。setup と書き込みのたびの両方で。
  "1/12"(前回サイクル OK/全体)が日付に変換されるのも防ぐ
- 確認: 模型をセルごとの書式に直し、書式のない状態で書いても "1/12" が文字列のままであることを試験。修正を外すと失敗することも確認

## 2026-10-21 子機の XBee を AP=1 に一括書き換え(チャット側 Claude、par2 に USB アダプタで挿して)

- xbee_lab.py に child-setup を追加: ID=1114、CE=0、JV=1、AP=1、DH/DL=0、BD=3、NI=node<番号>。
  透過モードの XBee は +++ のコマンドモード(digi-xbee が判定で +++ を送るので、コマンドモードの時間切れ 11 秒を待ってから)、
  API モードの XBee は AT フレームで書く。親機用(10・11・12)は書き換えずに止める。設定済みなら書かない
- 書き換えた 8 台(すべて AP=1。組み合わせる ESP32 は v2.2.0 が必要):
  - node 1(NI `cyuukei2` だった)、5、6、7、8、9: AP=0 → 1、NI を付けた
  - node 3: もとから AP=1 だが DL=FFFF(ブロードキャスト)、NI `router1` → DL=0、NI `node3`
  - **node 0: 水没した旧親機のコーディネータ(CE=1、NI `Coordinator`)だったが、XBee は無事** → 子機用(CE=0)に。ユーザーの判断で子機として使う。
    テープの番号が消えかけていて「6」に見えていたが、MAC で node 0 と確認
- 現地の node 2・4 は AP=0 のまま
- node 0 を [nodes] の候補に追加(設定例)。GAS の分担には担当親機を空欄で載せる(設置場所が決まったら書く)。
  setup が既存の分担シートに無いノードの行だけ足すようにした(既存の行は書き換えない)

## 2026-10-21 node 0 の子機(v2.2.0 + AP=1)で初めて応答 / AO の件(チャット側 Claude)

- コーディネータ XBee 12(par2)と、node 0 の XBee + ESP32 v2.2.0 の子機。node 0 は NI node0・CE=0・AP=1 でネットワークに参加、REQ の配送は成功するのに応答なし
- ESP32 の USB シリアル: `[api] frame 0x91 (28 bytes) ignored` が REQ ごとに出ていた。**node 0 の XBee は AO=1**(元コーディネータの設定が残っていた)で、
  受信が 0x90 ではなく 0x91 Explicit Rx Indicator で渡されていた。v2.2.0 は 0x90 しか読まない
- 遠隔 AT で AO=0 にしたら、コーディネータからの REQ 3/3 に `D2,...,7,7,...,2.2.0` が返った(エコー 567〜704 µs)。
  **v2.2.0 + AP=1 で、REQ の送り主(この場合はコーディネータ)に応答が返ることを実機で確認**
- 対策: ファーム v2.2.1 で 0x91 も読む(データの位置が 12 → 18 バイト目、送り主のアドレスは同じ位置)。host_test に 0x91 の試験を追加(10 項目成功)。
  xbee_lab.py の child-setup に AO=0、remote の表示に AO を追加。ほかに書き換えた子機の XBee にも AO=1 が残っている可能性がある
- 残り: ルータ(par2 の XBee 10)から REQ → par2 に応答が返るか、コーディネータを抜いても返るか(テスト 3 の本体)

### テスト 3(v2.2.1 + AP=1 の子機、node 0)の結果

- 3-1(コーディネータ XBee 12 とルータ XBee 10 の両方あり): コーディネータから 3 回 → 応答 3/3 がコーディネータに。
  **ルータ(par2)から 3 回 → 応答 3/3 が par2 に**(コーディネータには 0)。応答は 7/7、606 µs、fw 2.2.1
- 3-2(XBee 12 を抜く): ルータは AI=00・OI 0934 のまま。**ルータから 5 回 → 配送 5/5、応答 5/5 が par2 に**
- → 子機を v2.2.1 + AP=1 にすれば、**親機 2 台がそれぞれ自分の REQ の応答を受け取れ、コーディネータ(p3)が止まっても par2 が引き継げる**ことを実機で確認
- 未確認: コーディネータがいない状態で、子機や par2 の電源が入り直したとき(JV=1 は起動時にコーディネータを探すので、入り直せない可能性がある)

### JV の確認(コーディネータ不在での再起動)

- JV=1 のまま、XBee 12 を抜いた状態で node 0 の電源を入れ直すと、**ネットワークを抜けて戻れなかった**
  (直後の 2 回は配送成功・応答なし、その後は配送失敗が続く)。par2(XBee 10)は再起動していないので残っていた(NW=0)
- XBee 12 を戻して node 0 を遠隔 AT で JV=0、par2 の XBee 10 も JV=0 にしてから、XBee 12 を抜いて node 0 の電源を入れ直す
  → **起動 7 秒後から REQ 8/8 に応答**。JV=0 なら、p3 が止まっている間に子機が再起動しても par2 が測れる
- 決定: 子機とルータの親機の XBee は JV=0。xbee_lab.py の child-setup と setup --role router を JV=0 に変更。
  代わりに、コーディネータ(XBee 11)のネットワークが作り直されると(XBee の交換・初期化でチャンネルや OI が変わると)子機は自動ではついていかない
- par2 の XBee 10(JV=0)を、コーディネータ不在のまま USB アダプタごと抜き差し → AI=00・OI 0934 のまま戻り、
  node 0 への REQ 6/6 に応答。**ルータの親機も、コーディネータ不在で再起動して戻れる**

### node 1(2026-10-21)と NJ

- node 1(XBee は元の child-setup で JV=1、AP=1、AO=0)は、XBee 12 を挿し直した後もネットワークに入らなかった。
  **コーディネータの NJ=FE は電源投入後 254 秒しか参加を受け付けない**ため。XBee 12 を NJ=FF(保存なし)にして node 1 の電源を入れ直すと 15 秒で参加
- node 1 を遠隔 AT で JV=0 に。コーディネータ・par2 の両方から 3 回ずつ → それぞれ自分の REQ の応答を受け取った(7/7、fw 2.2.1)
- xbee_lab.py の setup(コーディネータ・ルータとも)で NJ=FF を書くようにした。**p3 の XBee 11 も NJ=FE なので、p3 が戻ったら NJ=FF にする**
  (でないと、p3 の起動から 4 分以降に電源を入れた・足した子機が入れない。JV=0 で前のネットワークを覚えている子機は関係ない)

## 2026-10-21 par2 の USB 通信端末(チャット側 Claude)

- 新しく開通した USB 通信端末を par2 に挿した。Unisoc 製(1782:4d27、RNDIS のテザリング型)。`usb0` として認識され、DHCP で 192.168.100.2
- p3 と同じく、NetworkManager の `netplan-eth0` の接続設定が usb0 に当たり、**既定の経路は usb0(metric 100)が wlan0(600)より優先**
- usb0 を指定した確認: ping 8.8.8.8 4/4(平均 41 ms)、名前解決 OK、HTTPS(script.google.com 302、google.com 204)、1 MB を 1.03 秒(約 7.7 Mbps)、
  Tailscale は UDP が通る(最寄り DERP は東京)
- 研究室でも通信はすべて端末側を通る(SIM のデータ量を使う)。優先順位はこのまま(設置場所では端末だけを使う方針、10-06 に p3 で決定)
- 未確認: par2 を再起動したあとも同じように usb0 が使えるか

## 2026-10-21 node 0 子機の本番構成での一晩の試験

- node 0 を本番用の設置ボックス・本番用センサ(塩ビ管)・新しい鉛蓄電池と充電コントローラーで動かした。
  XBee 12(par2、コーディネータ)から REQ 3/3 に応答、7/7 有効、約 3,490〜3,514 µs(約 60 cm)、1 回の中のばらつき 30 µs 以内
- 一晩そのまま置いて電池の減り方を見る。**開始: 10-21 23:44、12.69 V**(子機をつないだ状態)。朝に同じ測り方で測る
- **終了: 10-22 09:15、12.60 V**(約 9.5 時間で −0.09 V)。電池は 12 V 7.2 Ah(約 86 Wh)
  - 満充電に近い範囲では 0.1 V ≒ 10% として、7〜9%(0.5〜0.65 Ah)の減り → 平均 50〜70 mA(12 V 側)、**0.6〜0.8 W**。1 日 15〜20 Wh
  - ESP32 + XBee + 5 V への変換損失 + 充電コントローラー自身の消費の見込み(0.5〜0.8 W)と合う。電圧からの残量は粗い目安
  - 7.2 Ah だと、日照なしで半分まで約 2 日強。p3(Pi 4 + 通信端末 + ESP32、4〜6 W)は子機の約 7 倍。
    par2 を 7.2 Ah 級の電池で動かすと半分まで約 10 時間しかもたない
- 10-22 09:27 からソーラーパネルをつないで屋外に置いた(日当たり良好)。約 1 時間後に電圧を測る
  - 約 1 時間後: 13〜14 V、コントローラーの表示も充電中 → ソーラーからの充電は動いている
  - 屋内に取り込んでしばらく置いたあと: 12.9 V。朝の 12.60 V から満充電の目安(約 12.7 V)を超えた。
    充電直後の表面電荷で高めに出ている分はあるが、晴れていれば 1〜2 時間で前夜の消費分(約 0.6 Ah)は戻る

## 2026-10-23 p3 の更新、XBee 11 のルータ化、子機の移行、現地への設置

### p3 の更新(研究室)
- コードを最新にして `/opt/tanbo` に入れ直し、unit file(gpio グループ)も入れ直した
- 設定: `[nodes]` から 10・12 を外して 0 を足した。`[assign] initial = [2, 3]`(初めは `[assign]` が書かれておらず [nodes] 全部を測っていた)。parent_id は既定の parent-1
- **親機の地点のセンサを GPIO 直結に切り替えた**(par2 と同じシールド。消費を減らすため、USB の ESP32 は使わない)。
  `[local] type = "gpio"`、`node = 11`、`trig = 23`、`echo = 24`。`sudo /opt/tanbo/venv/bin/pip install "/opt/tanbo[gpio]"` で gpiod を入れた。
  シールドを付けたあと node 11 は 7/7 で測れた(近くで人が動くと値の幅が広がる)
- **XBee 11 をルータにした**(`xbee_lab.py setup --role router`)。元の設定: CE=01、OI 062D、CH 18、JV=01、NJ=FE(現地のネットワークのコーディネータ)。
  書き換え後 CE=00、JV=00、NJ=FF。par2 の XBee 12 のネットワークに参加した

### 子機の移行
- `xbee_lab.py child-setup` に **NR0(今のネットワークから抜ける)** を足した。JV=0 は覚えているネットワークに戻るので、抜けさせないと
  もう無い現地のネットワーク(062D)に居続ける。透過モードでは AP=1 を反映する前に NR0 を送る
- node 2(透過モード、JV=1、NI `cyuukei1`)と node 3(API、JV=1、AO=1)を書き換えた。node 2 は v2.2.1 で 12 のネットワークから応答した。
  node 3 は基板の故障で修理中
- node 1 は XBee の接触不良で TX_FAIL になっていた(挿し直して復帰)。電源を入れて 13 秒で応答(JV=0 で覚えているネットワークに戻る)

### 表示用の画面(GAS v2.3.0)
- `gas/Dashboard.html` と Code.gs の dashData / dashSetAssign / dashSetLinks。「アクセス: 自分のみ」のデプロイで、持ち主だけが開ける
- 本番で、分担の変更(node 3・4 → 測らない、理由「手動(画面)」)と親機のリンクの保存ができた
- 最初の版は表が空になった: google.script.run で null の項目が落ちて `toFixed` でエラー → null / undefined の両方で動くように直した
- 「親機」シートの parent-1 の列は古い版の日時の書式が残っていて、"2/3" や数値が日付で読めた → 画面側で元の値に戻す。新しい版で書き直されて直った
- GAS の更新で `setup` を実行すると、シートにないノードの行(INITIAL_ASSIGN の 4 → parent-1)が足される。空欄の行を残しておけば足されない

### par2 の省電力
- `systemctl set-default multi-user.target`(デスクトップなし)、`systemctl disable --now bluetooth`。見込みで 0.3〜0.5 W 減

### 現地への設置(par2 + 子機)
- 親機は par2 だけ(親機用の電池が 24 Ah の 1 個)。p3 は研究室に置いて電源を切った
- par2 を旧 node 4 の地点に置き、子機と通信を確立してから各地点へ運んだ
  - **南側(設置予定 A・B)は届かなかった**
  - 旧 node 2 の地点(par2 から北へ約 86 m)の **node 1 は 3 時間で OK 34/82 回(約 4 割)**。失敗の多くは TIMEOUT(40 回、REQ は届くが応答が戻らない)、
    TX_FAIL(0x24)が 8 回。夕方に 4 回続けて TIMEOUT、そのあと 17:30〜18:20 は 6 回続けて OK と、時間帯で大きく変わる
  - node 2 は par2 のすぐ脇に置いた(置いてから全部 OK)。node 0 は持ち帰った
- 届かない原因の見立て: アンテナが地面に近い(86 m でフレネルゾーンの半径が中央で約 1.6 m)、親機の XBee が Pi・通信端末の近くにある。
  対策の候補: アンテナを 1〜2 m に上げる、親機の XBee を USB 延長で離す、子機を中継に置く、外付けアンテナの XBee

### 親機の再送
- `[xbee] retries`(既定 1、0〜5): TIMEOUT / TX_FAIL のとき同じサイクルの中で送り直す。前の REQ への応答が遅れて届いたらそれを採用する
- テストは par2 で 39 件すべて通った(WSL が無いので、`/tmp` にコードを送って par2 の venv で実行)。par2 に入れて 17:33 に再起動

### 電波の記録(計画 docs/plan_link_quality.md の 1)
- 再送の既定を 2 にした(設定に書かなくても 2)
- 計測の行に `tries`(送った REQ の回数)、`tx_retries`(最後の REQ の Transmit Status の送信やり直し回数)、
  `rssi_up`(応答直後の親機の XBee の DB = 帰り)、`rssi_down`(配送できたときに子機の XBee の DB をリモート AT で = 行き)。dBm の負の整数
- 既存の DB には起動時に `ALTER TABLE` で列を足す。操作画面は列がある DB だけ読む。GAS v2.4.0 は data_ と「最新」の末尾に列を足す
- テスト: par2 の `/tmp` で 42 件すべて通過
- par2 に入れて 19:05 に再起動。19:10 の初めての値:
  node 1(約 86 m)rssi_up −47 / **rssi_down −100 dBm**、node 2(par2 の脇)−47 / −39 dBm。どちらも 1 回目で OK、tx_retries 0
  - node 1 の行きの −100 dBm は XBee 3 の受信感度(約 −103 dBm)のすぐ上。**余裕が 3 dB ほどしかない** → 時間帯で届いたり届かなかったりする理由に合う
  - node 1 の帰りが −47 dBm と強いのは、応答が par2 の脇の node 2 を中継して届いている(DB は最後の 1 区間)とみられる。要確認

## 2026-10-25 雨と水位、堰の操作(par2、現地)

- par2 は 10-23 13:47 の起動から止まらずに動いている(24 Ah の電池、雨の日を含めて)
- 三島の雨(気象庁)と重ねた結果の詳細は [plan_weir_site.md](plan_weir_site.md) の「背景」。要点:
  - node 1 は雨のない間 83〜84 cm で安定(1 回の中の幅 約 2 µs)。10-24 の小雨(計 11 mm)で 12:30 に −12 cm、10-25 朝(9〜10 時 11.5 mm)で 10:00 に −35 cm
  - **10-25 11:00 に 10 分で node 1 +36 cm・node 2 約 +10 cm(水面が下がった。node 1 は 10:50 の 70.16 → 11:00 の 106.27 cm、雨の前より 28 cm 低い所で落ち着く)** → 親機のすぐ下流にある手動の堰を、降雨に備えて開けたと判断(ユーザー)。
    そのあとの強い雨(1 時間 31.5 mm)でも node 1 は −3 cm だけ
  - 堰のすぐ上流の node 2・node 10 は、11:00 以降 1 回の中の幅が 750〜1,000 µs に広がった(流れが速くなり水面が波立った)
  - node 10 は 10-24 の雨から値が飛ぶ(水滴の疑い)。node 2 には 57.4 cm の決まった反射が混じる
- 地点の構成: 親機より上流は 1 本。**親機のすぐ下流の堰で 2 本に分かれ**、片方が南の 2 点(設置予定 A・B)へ。もう一方は今は測らない。親機の地点は堰の監視も兼ねる
- 通信: 10-23 19 時以降、node 1 は 269/269 OK(送り直し 1 回)。帰りの RSSI の中央値 −96 dBm、行き −95 dBm(最初の −47 dBm は node 2 経由だった)
- 次の計画: [plan_weir_site.md](plan_weir_site.md)(データの扱い、現地の確認、センサの改善、堰の両側を測る、カメラ、雨のときの周期)

## 2026-10-26 par2 が電池切れで停止(明け方)

- **最後のハートビート 10-26 01:50:03**(01:50 の計測は node 1・2・10 とも OK)。02:00 の計測は届いていない → 01:51〜02:00 の間に止まった。
  10-23 13:47 の起動から**約 60 時間**
- 天気: 三島の日照は 10-23 が 2.4 時間(設置後は 0.3 時間ほど)、10-24・10-25 はゼロ。10-25 は 1 日で約 75 mm の雨。10-26 も雨の予報
- 10-25 23 時の見込み(電圧は測っていない): 残り 55〜240 Wh、止まるのは悪い場合で 10-26 夜〜10-27 明け方、真ん中で 10-28〜29。**実際は悪い場合より約 1 日早かった**
- 逆算: 60 時間で約 230 Wh を使い(4 W 前後)、ソーラーが 80〜160 Wh とすると、**電池から取り出せたのは 70〜150 Wh**。
  24 Ah(満充電 288 Wh)の 3〜5 割で低電圧で切れた → **この電池はかなり劣化している**(p3 で 2 回空になっている。p3 が夜明け前に止まっていたのも同じ理由とみられる)
- 影響: 子機は値をためないので、止まっている間は全ノードが欠測。日が当たって電圧が戻れば自動で再起動するはずだが、曇りが続くと戻っては落ちるを繰り返すおそれ
- 次: 研究室の 56 Ah の電池を満充電にして入れ替える(node 2・node 10 の静水管と向きの直しも一緒に)。24 Ah の電池は持ち帰って容量を測る(満充電 → 決まった負荷で放電)。
  INA219 で電圧を記録する(推測ではなく、残りの量と止まる時刻が分かる)

### 親機の地点の 2 機(node 2・node 10)が不安定な理由(10-25 夜の値から)
- 値が決まった距離の間を飛び移る(node 2: 57.1〜57.4 / 66〜68 / 75〜77 / 84〜85.5 cm、node 10: 36.6 / 38.9〜40 / 43.4 / 50.5〜53.9 / 57.2 / 76.3 cm)。
  1 回の中の幅も 1,000〜1,600 µs → 水面ではなく、堰や水路の構造物の反射が混じっている。堰を開けて水面が下がり波立ったため、近くの構造物の強い反射を拾うとみられる
- node 1 は 112.1 → 113.8 cm とゆっくりなめらかに下がった(1 回の中の幅は数 µs)→ 堰を開けたあとに水位が引いていく動き。「node 1 のセンサが動いた」の疑いは取り下げ、堰の操作の見立てを裏付ける
- 対策: par2 の地点の 2 機を静水管(穴をあけた塩ビ管を水中まで下ろし、管の中の水面を測る)にする。少なくとも構造物が音の広がりに入らない向きに直す

## 2026-10-28 par2 が復旧

- **10-28 10:08 に起動**(uptime から。ログの最初の時刻が 10-26 01:49 なのは、RTC がなく前回止まる直前の時刻から始まるため)。止まっていたのは 10-26 01:55 ごろから **約 56 時間**
- 三島の日照: 10-26 は 0 時間(雨 55.5 mm)、**10-27 は 0.8 時間だけ**(12〜13 時)、10-28 は 7 時から晴れで 10 時までに約 2.1 時間。
  まとまった日差しは 10-28 の朝が最初で、日が出て約 3 時間で起動した(現地は観測所から離れているので、10-27 の現地の天気は分からない)
- 起動後の電圧不足の記録はない(`throttled=0x0`)。ログは再起動で消える設定なので、10:08 より前に起動しかけて落ちたかは分からない
- 復旧に時間がかかる原因の候補: 充電コントローラーが負荷をつなぎ直す電圧(12.5 V 前後のことが多い)まで弱い光では上がらない、
  深い放電による電池のへたり(充電を受け入れにくい)、起動直後の電圧低下で落ちる繰り返し、パネルの向き・影・汚れ。
  どれかは電池の電圧の記録があれば見分けられる
- 発注に足したもの(Vault の「物品と発注」): パネル側の INA228(実際の発電量)。電池側の INA219、照度センサと合わせて電力の収支を直接測る

## 2026-10-30 子機 2 台が測れていない(Claude Code、操作画面の API から読み取り)

- SSH には入らず、Tailscale 経由で操作画面の `/api/overview`・`/api/history` を読んだだけ(操作はしていない)。11:45 時点
- **par2 は正常**: 10-28 10:08 の起動から止まらずに動いている(uptime 約 49.5 時間)。時刻同期済み、CPU 43℃、XBee AI=0。
  送信も正常(未送信 0、最後の送信成功 11:40)。分担表は GAS から `[1, 2]`。node 10(GPIO)は 10-28 から 299/299 OK(11:40 に 87.96 cm)

### node 1(約 86 m 北): 10-28 14:30 から TIMEOUT が続く
- 10-28 10:08〜14:20 はほぼ毎回 1 回目で OK(114 cm 前後、行き・帰りとも −92〜−94 dBm で安定)。**14:30 から急に TIMEOUT**(以後 268 回、3 回送っても応答なし)
- その間も REQ の配送は成功(tx_status 0)し、リモート AT で子機の XBee の DB も読める(10-30 11:40 に −91 dBm)
  → **無線は行き帰りとも通っていて、子機の XBee は生きているが、ESP32 が答えていない**。電波が弱って途切れた形ではない
- ファームは REQ が 6 時間来ないと再起動するが、約 45 時間たっても戻らない
- 10-29 03:20 と 07:50〜08:20 は TX_FAIL(子機の XBee にも届かない)。夜明け前なので、子機の電池が弱っている可能性
  (10-24〜27 の雨で子機もほとんど充電できていないはず)
- 原因の候補: XBee と ESP32 の間の配線(TX/RX)の接触不良(10-23 にも node 1 は XBee の接触不良があった)、ESP32 が止まっている(固まった・電源不足)、電池の低下

### node 2(par2 の脇): 10-28 から NO_ECHO だけ(299/299)
- 電波は強く(帰り −48 / 行き −40 dBm)、ESP32 も応答している(fw 2.2.1)が、**HC-SR04 のエコーが毎回 0/7**
- 最後に測れたのは par2 が止まる直前の 10-26 01:50(85.87 cm)。止まっていた間の大雨(10-25 約 75 mm、10-26 55.5 mm)のあとから反応しない
- 原因の候補: センサに水が入った・送受信部の結露、コネクタ・ケーブルの浸水や腐食、センサの 5 V が出ていない

### 次にやること
- 現地: node 1 は子機の電池の電圧、XBee と ESP32 の配線の挿し直し、電源の入れ直し。node 2 はセンサの濡れ・コネクタを見て、予備の HC-SR04 があれば交換
  (10-26 に決めた静水管への付け替えも一緒に)
- 遠隔: par2 に SSH で入れれば、`xbee_lab.py` のリモート AT で node 1 の XBee の電源電圧(`%V`)を読んで、電池の低下かどうかを確かめられる

## 2026-11-20 現地で電池交換、子機が 2 台ともネットワークにいない(Claude Code、SSH で読み取り)

- ユーザーが現地で電池を交換: **par2 を 56 Ah の電池に替えた**(10-30 に研究室で充電後 2 日置いて 13.1 V)。子機 1 は電池が残っていた、子機 2 は切れていたので交換。XBee の LED は光っていた(どの LED か・点滅かは未確認)
- **par2 は 11 月に 4 回止まっていた**(夜に電池が切れ、朝の日差しで戻る)。boot_id ごとの health の最初と最後(RTC がないので起動直後の時刻はずれる):
  10-28 10:08〜11-01 04:30 → 止まる(約 2 日)→ 11-03 10:20〜11-04 22:40 → 約 2.5 日 → 11-07 10:00〜11-09 20:00 → 約 3.5 日 →
  11-13 10:00〜11-15 02:00 ごろ → **約 5 日止まって、11-20 09:50 ごろ(電池交換)に起動**。今日 11:42 にサービスを起動し直した
- node 10(GPIO)は動いている間はずっと OK(14:00 に 76.4 cm)
- node 2: 11 月初めは NO_ECHO(電波は −48 / −40 dBm)、**11-09 17:00 から TX_FAIL 0x24**(電池切れとみられる)。電池交換のあとも 0x24 のまま
- node 1: 11 月は帰り −97〜−100 dBm と 10 月(−92〜−96)より弱く、TIMEOUT が多い中でときどき OK(87〜89 cm)。11-15 からは 0x24 か TIMEOUT(リモート AT の DB も取れない)
- 14:13〜14:16 にサービスを止めて XBee 12 を確認(`xbee_lab.py info`、venv は `/opt/tanbo/venv/bin/python`):
  **CH 0x16 / OI 0934 で元のネットワークのまま**、AI=00、NJ=FF、%V 3.32 V。→ コーディネータがネットワークを作り直した、という疑いは外れ
- ところが**ネットワークの探索(ND、15 秒)で見つかった機器は 0 台**。par2 の脇の node 2(以前 −40 dBm)も見つからない
  → 子機の XBee は電源が入っていないか、**ネットワークに入れていない**(0x24 = アドレスが見つからない、と合う)
- 原因の候補: 電池が切れていく間の電圧低下で XBee が覚えていたネットワークの情報を失った(JV=0 なので自分から入り直さない)、
  電池の電圧が足りず再起動を繰り返している、充電コントローラーの負荷出力が切れたまま、電池交換のときの配線・XBee の挿さり

### 次にやること(次の現地)
- ASSOC の LED が点滅(参加済み)か点きっぱなし(未参加)かを見る。子機の電池の電圧と XBee の 3.3 V を測る
- par2 のサービスを止めて子機の電源を入れ直し、ND で参加するか確かめる。入らなければ XBee を持ち帰って `child-setup` し直す
- par2 の電源: 56 Ah に替えたので、これで夜を越せるかを health の boot_id(途中で再起動していないか)で見ていく。
  電池の電圧と発電量の記録(INA219 / INA228)はまだないので、付けば止まる前の電圧の下がり方が分かる

## 2026-11-18〜20 p3(研究室)で温度計と電池の電圧計を試す(Claude Code、SSH で読み取り)

配線は [plan_wiring.md](plan_wiring.md)。p3 の計測サービスは試験の間 `disable --now`(本番のシートに研究室の値を入れないため)。

### DS18B20(Grove の防水プローブ、BCM 4)
- `/boot/firmware/config.txt` の末尾(`[all]`)に `dtoverlay=w1-gpio,gpiopin=4` を足して再起動(ユーザー)→ `/sys/bus/w1/devices/` に `28-` のデバイスが 1 つ出た
- 手で握った直後 32.9 ℃ → 置いて 28.4 ℃。保冷剤に挟むと 1 秒に約 0.2 ℃ずつ下がり、最低 0.4 ℃。取り出すと室温へなめらかに戻る(3 分で 18.7 ℃、まだ上昇中)。
  読み失敗(85 ℃・−127 ℃)は 1 回もなし。分解能 0.0625 ℃
- 2026-11-20 の再起動の直後、1 回目だけ **85.000 ℃**(変換前の決まった値)、そのあと 22.6 ℃で安定。`env.py` はこの 85 ℃を捨てる
- 室温の比較(2026-11-20 16:48): DS18B20 **22.94 ℃**、壁掛けのアナログの温度計で「23 ℃弱」→ 差は 0.1 ℃程度で、仕様(±0.5 ℃)の範囲。アナログの目盛りの読みが粗いので、これ以上の精度は言えない。0 ℃の確認(氷水)はしていない

### INA219(電圧計として LOAD+ を測る、0x40)
- p3 の I2C は以前から `dtoverlay=i2c-gpio,bus=1,i2c_gpio_sda=2,i2c_gpio_scl=3,i2c_gpio_delay_us=50`(ソフトの I2C、物理 3 / 5、バス 1)。
  `/dev/i2c-1` があり、p3 ユーザーは i2c グループ。i2c-tools は入っていないので、Python(ioctl)で読んだ
- バス 1 で見つかったのは 0x40 だけ。設定レジスタ 0x399f(工場出荷のまま)
- バス電圧 **12.504〜12.508 V**(5 回)、シャントの差 ±0.03 mV(Vin+ と Vin− の短絡どおり)。親機のコード `sysinfo.ina219_bus_voltage(1, 0x40)` で 12.512 V
- **テスターで電池の端子を測ると 12.55 V** → INA219 は **約 0.04 V 低く**出る(0.3 %)。
  コントローラーの中の LOAD のスイッチの落ちと、INA219・テスターの誤差(INA219 のバス電圧は ±0.5 % 程度)の範囲。
  Pi の GND の浮きで高めに出る心配は、この電流では見えなかった。残量の目安(0.1 V ≒ 1 割)には補正なしで使える
- 残り: `/etc/tanbo/parent.toml` の `[health]` に `ina219_bus = 1`、`ina219_addr = 0x40` を書く(sudo)

### 雨量計(DFRobot SEN0575 のリードスイッチを BCM 22 に直結、2026-11-20)
- ますから出ている RJ のプラグ(中の線は 2 本)を切り、線 A → 物理 15(BCM 22)、線 B → 物理 14(GND)。研究室なので保護の部品(10 kΩ・1 kΩ・0.1 µF)は入れず、
  内蔵のプルアップだけ。起動前の BCM 22 は入力・プルダウン(`pinctrl get 22` で `ip pd | lo`)だったが、要求のときにプルアップにすれば開いた状態で High
- 生のエッジを 3 分見た(gpiod 2.5、両エッジ、チャタリング除去なし): 手で倒した 14 回がすべて 1 回ずつ。
  **接点が閉じている時間 85〜117 ms**、閉じた瞬間に **1 ms 以内に 2〜3 回跳ねる**(立ち下がり 41 回のうち 27 回が跳ね)。触っていない間の誤反応なし
  → `debounce_ms = 5`(既定)で跳ねは消え、転倒は捨てない。5〜20 ms のどれでもよい
- リポジトリの `env.py` の `RainCounter`(チャタリング除去 5 ms、`min_gap_s = 0.5`)を p3 の `/tmp` で単体で動かし、**数えながら 10 回倒して 10 回**。
  `take()` は `tips=10 window=150.0 s total=10 rain=2.7960 mm`。転倒ごとに `rain tip #N` のログ
- p3 は起動直後に Tailscale が戻るまで数分かかることがあり、その間は研究室の LAN 経由で SSH した
- 残り: 決まった量の水を注いで 1 転倒の雨量(0.2796 mm)を確かめる。現地用の保護の部品を入れた形でも数えられるか

### 電圧不足(get_throttled)の確認(2026-11-20 17 時ごろ)
- **p3(研究室、充電コントローラーの USB から給電、子機用の新しい 7.2 Ah の電池): `throttled=0x50000`**。起動から 20 分のあいだに電圧不足と速度の制限が起きていた
  (今まさに起きている印はなし)。電池は 12.50 V で十分あったので、コントローラーの USB(5 V・最大 2 A 程度)が Pi 4 + 通信端末を支えきれない瞬間があるとみられる。
  「電源と電力収支」の方針(USB で 0x0 以外が出たら LOAD + DC-DC に変える)に当たる。週末は電池を外した(空のまま放置して電池を傷めないため)
- **par2(現地): `0x0`**(ユーザーが SSH で確認。11:48 ごろの起動から約 5 時間、電圧不足なし)。par2 の給電が USB か DC-DC かは未記入
- par2 はパスワードで入る設定なので、Claude Code からは SSH で入れない(操作画面の API は Tailscale 経由で読める)
- **p3 の電圧不足の原因の候補**: センサの消費は合わせて 0.1 W 未満で関係ない。研究室で拾った通信用らしい細い USB ケーブルを使っていた(1 A で 0.4 V 前後落ち、4.63 V の境目に届く)。
  **本番(現地)に出すまでに、太く短い USB-A → USB-C(3A 対応)のケーブルに替えて `get_throttled` が 0x0 になるかを確かめる**。それでも出るならコントローラーの USB の力不足として DC-DC(12 V → USB-C 5 V 3 A)に替える

## 2026-11-24 雨と水位(node 10)、三島のアメダスと突き合わせ(Claude Code、tambo_data2 とアメダスから)

- 雨(気象庁 三島の 10 分値。今日の分は `bosai/amedas` の地点 50206): 11-17 49 mm、11-18 17 mm、11-19〜23 0 mm、**11-24 は 11:50 から(13:20 までで 6.0 mm)**
- **11-17〜18 の雨(66 mm)は水位の記録がない**: par2 は 11-15〜11-20 10:00 止まっていた。p3 は研究室(node 11 は NO_ECHO)
- **11-24 の雨で node 10 が 10〜20 分で反応**: 三島の雨は 11:40〜11:50 の区間から(10 分値の時刻は区間の終わり)。
  node 10 は 11:50 の 72.96 cm から 12:00 に縮み始め、**12:40 に 68.03 cm(生の値。雨の前より約 5 cm 水面が高い)**。この間の三島の雨は 4.0 mm(約 1.3 cm/mm)。
  そのあと弱い雨が続いても戻り、13:30 に 70.5 cm
  - 1 回の測定の 7 回がすべて有効、エコーの最小〜最大の幅は最大 29 µs(約 0.5 cm)、値はなめらか → 10 月のような水滴で値が飛ぶ形ではなく、水位の変化とみる
  - 三島は現場から約 3 km。短い雨は時刻と量がずれうる。par2 の雨量計が付けば現地の雨で比べ直す
- 雨のない 11-20〜23 にも、node 10 は約 75.5 → 72.5 cm(気温で補正した値)とゆっくり水面が上がった。11-21 の夕方に約 1 cm の段差。原因は未確認(上流からの水・堰の操作など)
- 気温の補正(実際の距離 = Dist20 × √((273.15 + T) / 293.15)、T は三島の気温で代用)で、node 10 の 1 日の上下の幅は 11-22 が 1.8 → 0.9 cm、11-23 が 3.3 → 1.5 cm。
  上下の多くは音速の温度の影響とみられる。フードの中の温度とは違うので、補正はおおよそ
- node 2 はずっと TX_FAIL、node 1 は 11-22〜23 に 36 回だけ OK(約 84〜86 cm)。11-20 の「子機が 2 台ともネットワークにいない」のまま
- 図とスクリプト: `analysis/tambo_data2/out/compare_jma_nov.png`、`analysis/tambo_data2/scripts/compare_jma_nov.py`

## 2026-12-01 par2 は止まっていなかった、止まっていたのは GAS への送信(Claude Code、操作画面の API・アメダス・Apps Script の実行数・Gmail から)

表示画面で par2 が 11-25 の夜から止まって見え、12-01 の昼に「復活」したように見えた件。SSH には入らず、Tailscale 経由で `/api/overview`・`/api/history` を読んだだけ(14:10 時点)。

- **par2 は 11-20 11:48 の起動から一度も止まっていない**(boot_id がずっと同じ、起動からの時間 11.1 日)。node 10 の計測は 11-20〜12-01 のどの日も 144/144 回そろっていて、15 分を超える抜けはない
- **止まっていたのは GAS への送信**: 11-26 0:00 ごろから 12-01 13:20 まで、GAS が毎回 `ok: false` で
  「リクエストされたドキュメントにアクセスする権限がありません。」を返していた(health の upload_err。親機のログでは文字化けしている)
  - Code.gs の doPost の中の `SpreadsheetApp.openById(tambo_data2)` が、デプロイした人(USER_DEPLOYING)の権限で失敗したときのメッセージ
  - 12-01 13:20 の時点で未送信は計測 2,406 行、health 801 行(801 × 10 分 = 11-26 0:00 から)。
    手元の写し(`analysis/tambo_data2/raw/nov/`、11-26 10:41 と 11:35 に取ったもの)も 11-25 23:40 の行で終わっていて、時刻が合う
  - **13:20〜13:30 の間に通るようになり、ためていた分を一度に送れた**(14:10 に未送信 0)。store-and-forward のおかげで欠測はないはず
  - GAS は送信が通ったときにしか親機からの連絡を記録しないので、表示画面では par2 が止まったように見えていた
  - **原因: Google アカウントの保存容量が上限を超えて、スプレッドシートを編集できなくなっていた**(同日、Chrome で Apps Script の実行数と Gmail を見て特定)
    - 11-25 23:42 に Google AI Ultra のお試し期間が終わり(Google One のメール)、保存容量が 20 TB → 無料の 15 GB に戻った。使っている量は 350.5 GB。
      容量を超えると「ドキュメント、スプレッドシート、スライドなどの編集と新規作成」ができなくなる。
      GAS はアカウントの持ち主の権限で tambo_data2 に書くので、書き込みが止まった(エラーの文は「権限がない」で、容量のことは出ない)
    - 12-01 13:11 に Google AI Pro(5 TB)を契約(Google Play の注文のメール)→ 容量が戻った
    - Apps Script の実行数(受信用はデプロイのバージョン 5): 失敗している間、親機は約 15 分ごとに送り直していた。**13:10:13 の doPost は失敗(契約の前)、
      13:25:21〜13:26:02 の 7 回で、ためていた分をまとめて送れた**。13:27:55 に checkStale が「復旧しました」のメール(最新のハートビート 13:20:07)
    - 途絶えたときも、11-26 0:27 に checkStale の「parent-2 からの送信が途絶えています」のメールが届いていた(未読のまま)
    - 匿名の doPost の実行には Cloud のログが残らない(「この実行に関するログはありません」)。原因はメールの時刻との一致で特定した
  - **教訓**: 計測の記録は、アカウントの保存容量とサブスクリプションに依存している。5 TB のプランが切れると同じことが起きる。
    親機はためて後から送るので計測は欠けないが、GAS への送信が長く止まると、表示画面でも警告メールでも「親機が止まった」と見分けがつかない。
    対策の候補: 途絶えのメールが来たら、まず操作画面の upload_error を見る(親機が動いているかと、GAS が弾いているかを分けられる)。
    tambo_data2 と GAS を、容量に余裕のある専用の Google アカウントに移す
- **電池とソーラー**(電圧は測っていないので、電力の収支からの推定): 3.5〜4 W として 11 日で 900〜1,000 Wh を使っていて、56 Ah(満充電 約 670 Wh)だけでは足りない量
  → **ソーラーから充電できている**。三島の日照は 11-20〜23 が 8.5〜9.6 時間、11-24 は 0 時間(雨 35.5 mm)、11-25〜27 が 7.8〜9.5 時間、
  11-28 は 0.4 時間(雨 12 mm)、11-29〜30 が 9.3〜9.4 時間。日が当たらなかったのは 1 日ずつだけで、雨や曇りが 2〜3 日続いたときはまだ試されていない。
  最低気温は 1.4〜5 ℃の日が多い
  - 11 月前半の 4 回の停止は、劣化した 24 Ah の電池の頃で、日照ゼロの日のあとだった
- **node 10(GPIO の HC-SR04)が 11-24 の 22 時ごろからほぼ NO_ECHO**: 11-25・11-29・11-30 は 1 日中、ほかの日も一部の時間だけ測れた。
  12-01 12:40 から急に測れるようになり、77 cm 前後。11-24 の 19:40〜21:30 は、1 回の中の幅が 800〜2,000 µs に広がる回が混じってから止まった(その日の雨のあと)。
  止まるのと戻るのが急に切り替わり、時間帯や気温とは関係がなさそう → センサの濡れや結露、コネクタの接触を現地で見る
- **node 1 は、測れるのがほぼ 9〜15 時だけ**(11-20〜12-01 で 140/1,608 回)。ほかは TIMEOUT と TX_FAIL。
  子機の ESP32 は 11-21 22:40 から動き続けている(child_uptime 9.6 日)ので電源切れではなく、電波の余裕がないほう(12-01 14:10 に帰り −100 / 行き −98 dBm)が疑わしい
- node 2 は今も TX_FAIL(0x24)。最後に測れたのは 10-26 01:50
- 天気: 気象庁 三島(47657)の日別の値
