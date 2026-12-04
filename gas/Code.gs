/**
 * 田んぼダム 水位計測 — 受信用 GAS
 *
 * 書き込み先: スプレッドシート「tambo_data2」(SPREADSHEET_ID)。
 * tambo_data2 にバインドしても、単体の Apps Script プロジェクトでも動く。
 * 別のファイルに切り替えるときはスクリプトプロパティ SPREADSHEET_ID で上書きする。
 *
 * 親機(tanbo-parent v2)から JSON を POST で受け取り、月別シートに書き込む。
 *
 *   POST body: { token, parent_id, db_uuid, fw, local_node, kind: "m" | "h", rows: [ {id, ...}, ... ] }
 *   response : { ok: true, hwm: <受理済み最大 id>, added: <今回追加した行数>,
 *                assign: { "<node>": "<parent_id>", ... } }
 *
 * 重複排除: (db_uuid, kind) ごとに受理済みの最大 id(高水位線)をスクリプトプロパティに持ち、
 *           それ以下の id は捨てる。親機は返ってきた hwm までを送信済みにする。
 *
 * 分担表(親機が 2 台以上のとき): 「分担」シートの「ノード → 担当親機」を、すべての応答で返す。
 *   親機は自分の担当のノードだけを測る。GAS が返すのは分担表だけで、親機への命令は送らない。
 *   checkStale() は、ハートビートが FAILOVER_MIN 分(既定 30)途絶えた親機の担当(その親機の地点のノードを除く)を
 *   動いている親機へ移し、メールで知らせる。止まっていた親機が戻っても自動では戻さない(シートを手で書き換える)。
 *
 * v2.7.0: 列を見出しの名前で書く・読む(親機に項目を足しても GAS は直さない)、アメダスの 10 分値(fetchAmedas / backfillAmedas)、
 *   ノードの台帳・イベントのシート、10 分の表(buildView、温度補正)、Drive への CSV の書き出し(exportArchive、正本)。
 *   グラフは 10 分の表から期間の行だけを読む。
 *
 * 初回: エディタで setup() を1回実行 → ログに出る TOKEN を親機の設定に書く → ウェブアプリとしてデプロイ
 *       (実行ユーザー: 自分、アクセス: 全員)
 *
 * 表示用の画面(Dashboard.html): 同じプロジェクトをもう 1 つ「アクセス: 自分のみ」でデプロイし、その URL を開く。
 *   持ち主が開いたときだけ画面を出す(それ以外は今までどおりバージョンの JSON)。最新の状態・親機の状態・過去のデータのグラフ(dashHistory)を見て、分担を変えられる。
 *   親機の操作画面へのリンクはスクリプトプロパティ PARENT_LINKS に置く(公開リポジトリにホスト名を書かないため)。画面から編集できる。
 */

const VERSION = '2.7.0';
const SPREADSHEET_ID = '1UDnr3DmX6d8fwvJzFMTeNSNxzkm9DyW7RCXji2xLfSQ';   // tambo_data2
const TZ = 'Asia/Tokyo';
const SHEET_LATEST = '最新';
const SHEET_PARENT = '親機';
const SHEET_ASSIGN = '分担';
const SHEET_HELP = '説明';
const DEFAULT_STALE_MIN = 40;      // 親機からのハートビートがこれ以上途絶えたらメール
const DEFAULT_FAILOVER_MIN = 30;   // これ以上途絶えた親機の担当を、動いている親機へ移す
const DEFAULT_PARENT = 'parent-1';

// 分担シートが無いときの初期値(setup で作る)。親機の地点のノードは、その親機に固定。担当親機が空の行はどの親機も測らない
const INITIAL_ASSIGN = [
  [0, '', '子機。設置場所が決まったら担当親機を書く'],
  [2, 'parent-1', '初期値'],
  [4, 'parent-1', '初期値(par2 に置き換える予定)'],
  [10, 'parent-2', '親機の地点(固定)'],
  [11, 'parent-1', '親機の地点(固定)'],
];

/*
 * 月別シートの列の定義: { k: キー, h: シートの見出し, src: 親機の行のキー(k と違うときだけ), f: 変換 }。
 * - キーは親機(SQLite)の列名にそろえる。書き出すファイル(CSV)の列名はキー、シートの見出しは今までの名前のまま
 * - 書くとき・読むときは見出しの名前で列を探す(列の位置に頼らない)。定義の列が見出しに無ければ末尾に足す
 * - 定義に無いキーが親機から届いたら、そのキーを見出しにして末尾に足す(親機にセンサを足しても GAS は直さなくてよい)
 * - 列は末尾にだけ足す(既存の月別シートの列の位置を変えない)
 * - data_ の見出しには Tries が 2 つある(n_try と tries)。見出しの名前で探すときは、同じ名前を定義の順に割り当てる
 */
const MEAS_COLS = [
  { k: 'ts', h: 'Timestamp', f: 'date' }, { k: 'cycle_ts', h: 'CycleTime', f: 'date' },
  { k: 'node', h: 'Node' }, { k: 'status', h: 'Status' }, { k: 'dist_cm', h: 'Dist20_cm' },
  { k: 'med_us', h: 'EchoMed_us' }, { k: 'min_us', h: 'EchoMin_us' }, { k: 'max_us', h: 'EchoMax_us' },
  { k: 'n_ok', h: 'Valid' }, { k: 'n_try', h: 'Tries' }, { k: 'seq', h: 'Seq' }, { k: 'tx_status', h: 'TxStatus' },
  { k: 'rtt_ms', h: 'RTT_ms' }, { k: 'child_uptime_s', h: 'ChildUptime_s' }, { k: 'fw', h: 'FW' },
  { k: 'synced', h: 'ClockSynced' }, { k: 'id', h: 'ParentRowId' }, { k: 'raw', h: 'Raw' }, { k: 'parent', h: 'Parent' },
  { k: 'tries', h: 'Tries' }, { k: 'tx_retries', h: 'TxRetries' }, { k: 'rssi_up', h: 'RSSI_up_dBm' },
  { k: 'rssi_down', h: 'RSSI_down_dBm' },
];
const HEALTH_COLS = [
  { k: 'ts', h: 'Timestamp', f: 'date' }, { k: 'interval_s', h: 'Interval_s' }, { k: 'cycle_ms', h: 'Cycle_ms' },
  { k: 'n_ok', h: 'OK' }, { k: 'n_nodes', h: 'Nodes' }, { k: 'queue_m', h: 'Queue_m' }, { k: 'queue_h', h: 'Queue_h' },
  { k: 'batt_v', h: 'Batt_V' }, { k: 'modem_sig', h: 'ModemSig_pct' }, { k: 'xbee_ai', h: 'XBeeAI' },
  { k: 'cpu_temp', h: 'CPU_C' }, { k: 'load1', h: 'Load1' }, { k: 'mem_avail_mb', h: 'MemAvail_MB' },
  { k: 'disk_free_mb', h: 'DiskFree_MB' }, { k: 'uptime_h', h: 'Uptime_h', src: 'uptime_s', f: 'hours' },
  { k: 'synced', h: 'ClockSynced' }, { k: 'upload_err', h: 'UploadErr' }, { k: 'fw', h: 'FW' },
  { k: 'boot_id', h: 'BootId' }, { k: 'id', h: 'ParentRowId' }, { k: 'parent', h: 'Parent' },
  // 雨量・気温(v2.5.0)。雨量計・温度計のない親機では空
  { k: 'rain_tips', h: 'Rain_tips' }, { k: 'rain_mm', h: 'Rain_mm' }, { k: 'rain_window_s', h: 'RainWindow_s' },
  { k: 'rain_total', h: 'RainTotal_tips' }, { k: 'air_c', h: 'Air_C' }, { k: 'box_c', h: 'Box_C' },
];
// アメダス(気象庁)の 10 分値。時刻は 10 分の区間の終わり(JST)。気温・湿度はその時刻の値、雨量・日照は区間の合計
const AMEDAS_COLS = [
  { k: 'ts', h: 'Timestamp', f: 'date' }, { k: 'point', h: 'Point' }, { k: 'temp_c', h: 'Temp_C' },
  { k: 'prec_mm', h: 'Prec10m_mm' }, { k: 'sun_min', h: 'Sun10m_min' }, { k: 'humidity', h: 'Humidity_pct' },
  { k: 'wind_ms', h: 'Wind_ms' }, { k: 'qc', h: 'QC' }, { k: 'source', h: 'Source' },
];
const MEAS_HEADER = MEAS_COLS.map(function (c) { return c.h; });
const HEALTH_HEADER = HEALTH_COLS.map(function (c) { return c.h; });
const AMEDAS_HEADER = AMEDAS_COLS.map(function (c) { return c.h; });
// 親機の行に入っていても月別シートに書かないキー(mac は子機の XBee のアドレス、boot_id は health_ にある)
const IGNORE_KEYS = { m: { mac: true, boot_id: true }, h: {} };
const MAX_AUTO_COLS = 40;   // 定義に無いキーから足す列の上限(1 枚のシートあたり)
// 月別シートの接頭辞 → 列の定義・書き出すファイルの接頭辞
const TABLES = {
  data_: { cols: MEAS_COLS, file: 'meas_' },
  health_: { cols: HEALTH_COLS, file: 'health_' },
  amedas_: { cols: AMEDAS_COLS, file: 'amedas_' },
  view_: { cols: [{ k: 'ts', h: 'ts', f: 'date' }], file: 'view_' },
};
const LATEST_HEADER = [
  'Node', '最終受信', 'Status', 'Dist20_cm', 'EchoMed_us', 'Valid/Tries', '最終OK時刻',
  '最終OK距離_cm', '連続失敗', 'FW', '親機', 'RSSI_up_dBm', 'RSSI_down_dBm',
];
const ASSIGN_HEADER = ['Node', '担当親機', '変更日時', '理由'];
const OK_STATUSES = { OK: true, OK_V1: true };

// ------------------------------------------------------------------ entry points

function doPost(e) {
  let body;
  try {
    body = JSON.parse(e.postData.contents);
  } catch (err) {
    return json_({ ok: false, error: 'invalid JSON' });
  }
  const props = PropertiesService.getScriptProperties();
  const token = props.getProperty('TOKEN');
  if (!token || body.token !== token) {
    return json_({ ok: false, error: 'bad token' });
  }
  if (!body.db_uuid || !/^[0-9a-f]{8,64}$/.test(String(body.db_uuid))) {
    return json_({ ok: false, error: 'bad db_uuid' });
  }
  if (body.kind !== 'm' && body.kind !== 'h') {
    return json_({ ok: false, error: 'bad kind' });
  }
  if (!Array.isArray(body.rows)) {
    return json_({ ok: false, error: 'rows must be an array' });
  }
  const pid = String(body.parent_id || DEFAULT_PARENT);
  if (!/^[A-Za-z0-9_-]{1,32}$/.test(pid)) {
    return json_({ ok: false, error: 'bad parent_id' });
  }

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) {
    return json_({ ok: false, error: 'lock timeout' });
  }
  try {
    const key = 'hwm_' + body.db_uuid + '_' + body.kind;
    let hwm = Number(props.getProperty(key) || 0);
    const rows = body.rows
      .filter(function (r) { return r && Number.isInteger(r.id) && r.id > hwm; })
      .sort(function (a, b) { return a.id - b.id; });

    const ss = ss_();
    if (rows.length) {
      if (body.kind === 'm') {
        writeMonthly_(ss, 'data_', MEAS_COLS, rows, pid, IGNORE_KEYS.m);
        updateLatest_(ss, rows, pid);
      } else {
        writeMonthly_(ss, 'health_', HEALTH_COLS, rows, pid, IGNORE_KEYS.h);
        updateParent_(ss, rows[rows.length - 1], body, pid);
        props.setProperty('hb_' + pid, String(rows[rows.length - 1].ts));
      }
      hwm = rows[rows.length - 1].id;
      props.setProperty(key, String(hwm));
    }
    if (Number.isInteger(body.local_node)) {
      props.setProperty('local_' + pid, String(body.local_node));
    }
    props.setProperty('last_post_ts', String(Date.now() / 1000));
    return json_({ ok: true, hwm: hwm, added: rows.length, assign: readAssign_(ss) });
  } catch (err) {
    console.error(err && err.stack || err);
    return json_({ ok: false, error: String(err && err.message || err) });
  } finally {
    lock.releaseLock();
  }
}

function doGet() {
  if (!isOwner_()) {
    return json_({ ok: true, version: VERSION });
  }
  return HtmlService.createHtmlOutputFromFile('Dashboard')
    .setTitle('田んぼダム 計測状況')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

// ------------------------------------------------------------------ writers

function ss_() {
  const id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID') || SPREADSHEET_ID;
  return SpreadsheetApp.openById(id);
}

function toDate_(ts) {
  return (ts === null || ts === undefined) ? '' : new Date(ts * 1000);
}

function v_(x) {
  return (x === null || x === undefined) ? '' : x;
}

/**
 * シートの Node 列の値をノード番号にする。日時の書式が付いたセルは getValues() で Date になる
 * (v2.1 までは「最新」の A 列に日時の書式が付いていた)ので、シリアル値に戻す。
 * Date はスプレッドシートのタイムゾーンの 0 時なので、±12 時間以内のずれは四捨五入で消える。
 */
function nodeNum_(v) {
  if (v instanceof Date) return Math.round((v.getTime() - Date.UTC(1899, 11, 30)) / 86400000) + 0;   // + 0: node 0 が -0 にならないように
  if (v === '' || v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isInteger(n) ? n : null;
}

/**
 * 見出しの行 → 列ごとのキー(見出しが空の列は null)。
 * 定義の見出しは定義の順に割り当てる(同じ名前が 2 つあっても、前から順に)。定義に無い見出しは、その見出しをキーにする。
 */
function headerKeys_(header, cols) {
  const keys = header.map(function () { return null; });
  cols.forEach(function (c) {
    for (let i = 0; i < header.length; i++) {
      if (keys[i] === null && String(header[i]) === c.h) { keys[i] = c.k; return; }
    }
  });
  header.forEach(function (h, i) {
    if (keys[i] === null && String(h) !== '') keys[i] = String(h);
  });
  return keys;
}

function readHeader_(sh) {
  const w = sh.getLastColumn();
  return w ? sh.getRange(1, 1, 1, w).getValues()[0] : [];
}

/**
 * シートの見出しをそろえる: 定義の列で見出しに無いもの、定義に無いキー(extra)を末尾に足す。
 * 列ごとのキーの配列を返す。
 */
function ensureColumns_(sh, cols, extra) {
  const header = readHeader_(sh);
  let keys = headerKeys_(header, cols);
  const have = {};
  keys.forEach(function (k) { if (k !== null) have[k] = true; });
  const add = [];
  cols.forEach(function (c) { if (!have[c.k]) { add.push(c.h); have[c.k] = true; } });
  const auto = keys.length - cols.length;   // すでに足した、定義に無い列のおおよその数
  (extra || []).forEach(function (k) {
    if (!have[k] && add.length + Math.max(auto, 0) < MAX_AUTO_COLS) { add.push(k); have[k] = true; }
  });
  if (add.length) {
    // 見出しの途中に空きがあっても、末尾(今の見出しの右)に足す
    let last = header.length;
    while (last > 0 && String(header[last - 1]) === '') last--;
    sh.getRange(1, last + 1, 1, add.length).setValues([add]).setFontWeight('bold');
    keys = headerKeys_(readHeader_(sh), cols);
  }
  return keys;
}

/** 親機の行(dict)の値を、列の定義に従ってセルの値にする。 */
function cellOf_(r, key, def, pid) {
  if (key === 'parent') return pid;
  const x = r[def && def.src ? def.src : key];
  if (def && def.f === 'date') return toDate_(x);
  if (def && def.f === 'hours') return (x === null || x === undefined) ? '' : Math.round(x / 36) / 100;
  if (x !== null && typeof x === 'object') return JSON.stringify(x);
  return v_(x);
}

/** 定義に無いキー: 名前が正しいものだけ(英小文字・数字・_)。 */
function extraKeys_(rows, cols, ignore) {
  const known = { parent: true };
  cols.forEach(function (c) { known[c.src || c.k] = true; known[c.k] = true; });
  const out = [];
  const seen = {};
  rows.forEach(function (r) {
    Object.keys(r).forEach(function (k) {
      if (known[k] || (ignore && ignore[k]) || seen[k]) return;
      seen[k] = true;
      if (/^[a-z][a-z0-9_]{0,39}$/.test(k)) out.push(k);
    });
  });
  return out.sort();
}

/** 行を記録時刻(JST)の年月ごとのシートへ、見出しの名前に合わせてまとめて書く。 */
function writeMonthly_(ss, prefix, cols, rows, pid, ignore) {
  const groups = {};
  const order = [];
  rows.forEach(function (r) {
    const month = Utilities.formatDate(new Date(r.ts * 1000), TZ, 'yyyy-MM');
    if (!groups[month]) {
      groups[month] = [];
      order.push(month);
    }
    groups[month].push(r);
  });
  const defOf = {};
  cols.forEach(function (c) { defOf[c.k] = c; });
  order.forEach(function (month) {
    const sh = getOrCreateSheet_(ss, prefix + month, cols.map(function (c) { return c.h; }));
    const keys = ensureColumns_(sh, cols, extraKeys_(groups[month], cols, ignore));
    appendValues_(sh, groups[month].map(function (r) {
      return keys.map(function (k) { return k === null ? '' : cellOf_(r, k, defOf[k], pid); });
    }));
  });
}

/**
 * シートの 2 行目以降から、指定したキーの列だけを読む。{ n: 行数, cols: { key: [値…] } }。
 * 見出しに無いキーは空の配列。first / count で読む行を絞れる(1 から数えたデータの行)。
 */
function readColumns_(sh, cols, want, first, count) {
  const out = { n: 0, cols: {} };
  want.forEach(function (k) { out.cols[k] = []; });
  if (!sh || sh.getLastRow() < 2) return out;
  const keys = headerKeys_(readHeader_(sh), cols);
  const start = Math.max(first || 1, 1);
  const n = Math.min(count === undefined ? Infinity : count, sh.getLastRow() - start);
  if (!(n > 0)) return out;
  out.n = n;
  const idx = want.map(function (k) { return keys.indexOf(k); });
  // 近い列はまとめて 1 回で読む(離れた列を 1 回で読むと、間の列の分だけ遅い)
  const cs = idx.filter(function (i) { return i >= 0; }).sort(function (a, b) { return a - b; });
  const runs = [];
  cs.forEach(function (i) {
    const r = runs[runs.length - 1];
    if (r && i - r[1] <= 2) r[1] = i; else runs.push([i, i]);
  });
  const got = {};
  runs.forEach(function (r) {
    const v = sh.getRange(start + 1, r[0] + 1, n, r[1] - r[0] + 1).getValues();
    for (let c = r[0]; c <= r[1]; c++) got[c] = v.map(function (row) { return row[c - r[0]]; });
  });
  want.forEach(function (k, j) {
    out.cols[k] = idx[j] >= 0 ? got[idx[j]] : new Array(n).fill('');
  });
  return out;
}

function getOrCreateSheet_(ss, name, header) {
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, header.length).setValues([header]).setFontWeight('bold');
    sh.setFrozenRows(1);
    if (header[0] === 'Timestamp') {   // 月別シートの Timestamp(と data_ の CycleTime)だけ日時の書式
      sh.getRange(header[1] === 'CycleTime' ? 'A:B' : 'A:A').setNumberFormat('yyyy-mm-dd hh:mm:ss');
    } else if (header[0] === 'Node') {
      sh.getRange('A:A').setNumberFormat('0');
    }
  } else if (sh.getRange(1, header.length).getValues()[0][0] === '') {
    // 列を末尾に足した版の前に作ったシート: 見出しだけ足す(既存の行はそのまま)
    sh.getRange(1, 1, 1, header.length).setValues([header]).setFontWeight('bold');
  }
  return sh;
}

function appendValues_(sh, values) {
  if (!values.length) return;
  const start = sh.getLastRow() + 1;
  const need = start + values.length - 1 - sh.getMaxRows();
  if (need > 0) {
    sh.insertRowsAfter(sh.getMaxRows(), need + 500);
  }
  sh.getRange(start, 1, values.length, values[0].length).setValues(values);
}

/** 「最新」シート: ノードごとに1行。最新状態と最後に OK だった時刻・距離、連続失敗回数。 */
function updateLatest_(ss, rows, pid) {
  const sh = getOrCreateSheet_(ss, SHEET_LATEST, LATEST_HEADER);
  const n = Math.max(sh.getLastRow() - 1, 0);
  const cur = n ? sh.getRange(2, 1, n, LATEST_HEADER.length).getValues() : [];
  const byNode = {};
  cur.forEach(function (row) {
    const node = nodeNum_(row[0]);
    if (node !== null) {   // 同じノードの行が重なっていたら(v2.1 の不具合)最後の行を残す
      row[0] = node;
      // v2.2.1 までは "7/7" が日付(7 月 7 日)に自動変換されていた → 元の "有効/試行" に戻す
      if (row[5] instanceof Date) row[5] = Utilities.formatDate(row[5], TZ, 'M/d');
      byNode[node] = row;
    }
  });

  rows.forEach(function (r) {
    const prev = byNode[r.node] || [r.node, '', '', '', '', '', '', '', 0, '', '', '', ''];
    const ok = OK_STATUSES[r.status] === true;
    byNode[r.node] = [
      r.node, toDate_(r.ts), r.status, v_(r.dist_cm), v_(r.med_us),
      (r.n_try === null || r.n_try === undefined) ? '' : r.n_ok + '/' + r.n_try,
      ok ? toDate_(r.ts) : prev[6],
      ok ? v_(r.dist_cm) : prev[7],
      ok ? 0 : (Number(prev[8]) || 0) + 1,
      v_(r.fw) || prev[9],
      pid,
      v_(r.rssi_up), v_(r.rssi_down),
    ];
  });

  const out = Object.keys(byNode)
    .map(function (k) { return byNode[k]; })
    .sort(function (a, b) { return Number(a[0]) - Number(b[0]); });
  if (out.length) {
    if (out.length + 1 > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), out.length);
    sh.getRange(2, 6, out.length, 1).setNumberFormat('@');   // "7/7" を日付にさせない(書く前に文字列の書式)
    sh.getRange(2, 1, out.length, LATEST_HEADER.length).setValues(out);
    sh.getRange(2, 1, out.length, 1).setNumberFormat('0');
    sh.getRange(2, 2, out.length, 1).setNumberFormat('yyyy-mm-dd hh:mm:ss');
    sh.getRange(2, 7, out.length, 1).setNumberFormat('yyyy-mm-dd hh:mm:ss');
  }
  if (n > out.length) {   // 重なっていた行をまとめた分、下に残った古い行を消す
    sh.getRange(2 + out.length, 1, n - out.length, LATEST_HEADER.length).clearContent();
  }
}

/** 「親機」シート: 親機ごとに 1 列。最新のハートビートを縦に並べる。 */
function updateParent_(ss, h, body, pid) {
  const sh = getOrCreateSheet_(ss, SHEET_PARENT, ['項目', DEFAULT_PARENT]);
  const width = Math.max(sh.getLastColumn(), 2);
  const head = sh.getRange(1, 1, 1, width).getValues()[0];
  if (head[1] === '値') {   // 親機 1 台の版で作ったシート: その列は parent-1 のもの
    head[1] = DEFAULT_PARENT;
    sh.getRange(1, 2).setValues([[DEFAULT_PARENT]]);
  }
  let col = head.indexOf(pid) + 1;
  if (col < 1) {
    col = head.filter(function (x) { return x !== ''; }).length + 1;
    sh.getRange(1, col).setValues([[pid]]).setFontWeight('bold');
  }
  const kv = [
    ['最終ハートビート', toDate_(h.ts)],
    ['親機ID', v_(body.parent_id)],
    ['親機FW', v_(body.fw)],
    ['周期_s', v_(h.interval_s)],
    ['前回サイクル OK/全体', v_(h.n_ok) + '/' + v_(h.n_nodes)],
    ['未送信(計測)', v_(h.queue_m)],
    ['バッテリー_V', v_(h.batt_v)],
    ['電波品質_%', v_(h.modem_sig)],
    ['XBee AI', v_(h.xbee_ai)],
    ['CPU温度_C', v_(h.cpu_temp)],
    ['ディスク空き_MB', v_(h.disk_free_mb)],
    ['稼働時間_h', (h.uptime_s === null || h.uptime_s === undefined) ? '' : Math.round(h.uptime_s / 36) / 100],
    ['時刻同期', v_(h.synced)],
    ['送信エラー', v_(h.upload_err)],
    ['気温_C', v_(h.air_c)],
    ['雨量_mm(直近の区間)', v_(h.rain_mm)],
  ];
  // 書く前に書式を決める: 最終ハートビートは日時、ほかは文字列("1/12" を日付にさせない、数値を日付で表示させない)
  sh.getRange(2, col).setNumberFormat('yyyy-mm-dd hh:mm:ss');
  sh.getRange(3, col, kv.length - 1, 1).setNumberFormat('@');
  sh.getRange(2, 1, kv.length, 1).setValues(kv.map(function (x) { return [x[0]]; }));
  sh.getRange(2, col, kv.length, 1).setValues(kv.map(function (x) { return [x[1]]; }));
}

// ------------------------------------------------------------------ assignment

/** 「分担」シートを {node(文字列): parent_id} で返す。担当が空の行は無視する。 */
function readAssign_(ss) {
  const sh = ss.getSheetByName(SHEET_ASSIGN);
  const out = {};
  if (!sh || sh.getLastRow() < 2) return out;
  sh.getRange(2, 1, sh.getLastRow() - 1, 2).getValues().forEach(function (row) {
    const node = nodeNum_(row[0]);
    const pid = String(row[1]).trim();
    if (node !== null && pid) out[String(node)] = pid;
  });
  return out;
}

/** 親機ごとの最終ハートビート(epoch 秒)。 */
function heartbeats_(props) {
  const all = props.getProperties ? props.getProperties() : {};
  const out = {};
  Object.keys(all).forEach(function (k) {
    if (k.indexOf('hb_') === 0) out[k.slice(3)] = Number(all[k]);
  });
  return out;
}

/** 途絶えた親機 dead の担当(その親機の地点のノードを除く)を、動いている親機へ移す。移したノードの一覧を返す。 */
function failover_(ss, props, dead, hbs, failoverMin) {
  const now = Date.now() / 1000;
  const alive = Object.keys(hbs)
    .filter(function (p) { return p !== dead && (now - hbs[p]) / 60 <= failoverMin; })
    .sort(function (a, b) { return hbs[b] - hbs[a]; });
  if (!alive.length) return { to: null, nodes: [] };
  const to = alive[0];
  const local = props.getProperty('local_' + dead);
  const sh = ss.getSheetByName(SHEET_ASSIGN);
  if (!sh || sh.getLastRow() < 2) return { to: to, nodes: [] };
  const n = sh.getLastRow() - 1;
  const rows = sh.getRange(2, 1, n, ASSIGN_HEADER.length).getValues();
  const lastStr = Utilities.formatDate(new Date(hbs[dead] * 1000), TZ, 'MM-dd HH:mm');
  const moved = [];
  rows.forEach(function (row) {
    const node = nodeNum_(row[0]);
    if (node !== null) row[0] = node;
    if (String(row[1]).trim() === dead && String(node) !== String(local)) {
      row[1] = to;
      row[2] = new Date();
      row[3] = '自動: ' + dead + ' 途絶(最終 ' + lastStr + ')→ ' + to;
      moved.push(row[0]);
    }
  });
  if (moved.length) {
    sh.getRange(2, 1, n, ASSIGN_HEADER.length).setValues(rows);
    sh.getRange(2, 3, n, 1).setNumberFormat('yyyy-mm-dd hh:mm:ss');
  }
  return { to: to, nodes: moved };
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

// ------------------------------------------------------------------ dashboard(表示用の画面)

/** スクリプトの持ち主が開いているか。「アクセス: 全員」のデプロイに匿名で来たときは ActiveUser が空になる。 */
function isOwner_() {
  try {
    const who = Session.getActiveUser().getEmail();
    return !!who && who === Session.getEffectiveUser().getEmail();
  } catch (err) {
    return false;
  }
}

function requireOwner_() {
  if (!isOwner_()) throw new Error('この操作はスクリプトの持ち主だけができます');
}

/** 画面に渡す値。google.script.run は Date を渡せないので epoch ミリ秒にする。 */
function ms_(d) {
  return d instanceof Date ? d.getTime() : null;
}

function num_(x) {
  return (x === '' || x === null || x === undefined || isNaN(Number(x))) ? null : Number(x);
}

function readLinks_(props) {
  try {
    const o = JSON.parse(props.getProperty('PARENT_LINKS') || '{}');
    return (o && typeof o === 'object') ? o : {};
  } catch (err) {
    return {};
  }
}

/** 画面の表示に使う値をまとめて返す(google.script.run から呼ぶ)。 */
function dashData() {
  requireOwner_();
  const ss = ss_();
  const props = PropertiesService.getScriptProperties();

  const nodes = [];
  const lt = ss.getSheetByName(SHEET_LATEST);
  if (lt && lt.getLastRow() >= 2) {
    lt.getRange(2, 1, lt.getLastRow() - 1, LATEST_HEADER.length).getValues().forEach(function (r) {
      const node = nodeNum_(r[0]);
      if (node === null) return;
      nodes.push({
        node: node, ts: ms_(r[1]), status: String(r[2]), dist: num_(r[3]), med: num_(r[4]),
        valid: r[5] instanceof Date ? Utilities.formatDate(r[5], TZ, 'M/d') : String(r[5]),
        okTs: ms_(r[6]), okDist: num_(r[7]), fails: Number(r[8]) || 0, fw: String(r[9]), parent: String(r[10]),
        rssiUp: num_(r[11]), rssiDown: num_(r[12]),
      });
    });
  }

  const assign = [];
  const as = ss.getSheetByName(SHEET_ASSIGN);
  if (as && as.getLastRow() >= 2) {
    as.getRange(2, 1, as.getLastRow() - 1, ASSIGN_HEADER.length).getValues().forEach(function (r) {
      const node = nodeNum_(r[0]);
      if (node === null) return;
      assign.push({ node: node, parent: String(r[1]).trim(), changed: ms_(r[2]), reason: String(r[3]) });
    });
  }

  // 親機: 「親機」シートの列(項目 → 値)と、ハートビート・地点のノード・担当を移したかのプロパティ
  const parents = {};
  const ps = ss.getSheetByName(SHEET_PARENT);
  if (ps && ps.getLastRow() >= 2 && ps.getLastColumn() >= 2) {
    const v = ps.getRange(1, 1, ps.getLastRow(), ps.getLastColumn()).getValues();
    for (let c = 1; c < v[0].length; c++) {
      const pid = String(v[0][c]).trim();
      if (!pid) continue;
      const items = {};
      for (let r = 1; r < v.length; r++) {
        const k = String(v[r][0]);
        const x = v[r][c];
        if (!k) continue;
        if (k === '最終ハートビート') {
          items[k] = ms_(x);
        } else if (x instanceof Date) {
          // v2.2.1 までに作った列は日時の書式が付いていて、"2/3" や数値が日付で読める → 元の値に戻す
          items[k] = k.indexOf('/') >= 0 ? Utilities.formatDate(x, TZ, 'M/d')
            : Math.round((x.getTime() - (Date.UTC(1899, 11, 30) - 9 * 3600000)) / 864000) / 100;
        } else {
          items[k] = v_(x);
        }
      }
      parents[pid] = { items: items };
    }
  }
  const hbs = heartbeats_(props);
  Object.keys(hbs).forEach(function (pid) {
    parents[pid] = parents[pid] || { items: {} };
  });
  Object.keys(parents).forEach(function (pid) {
    const local = props.getProperty('local_' + pid);
    parents[pid].hb = hbs[pid] ? hbs[pid] * 1000 : null;
    parents[pid].localNode = local === null ? null : Number(local);
    parents[pid].failedOver = props.getProperty('failover_' + pid) === '1';
  });

  return {
    version: VERSION, now: Date.now(), sheetUrl: ss.getUrl(),
    nodes: nodes, assign: assign, parents: parents, links: readLinks_(props),
    staleMin: Number(props.getProperty('STALE_MIN') || DEFAULT_STALE_MIN),
    failoverMin: Number(props.getProperty('FAILOVER_MIN') || DEFAULT_FAILOVER_MIN),
  };
}

/** 画面から分担を変える。pid が空なら「どの親機も測らない」。行が無いノードは末尾に足す。 */
function dashSetAssign(node, pid, reason) {
  requireOwner_();
  node = Number(node);
  pid = String(pid || '').trim();
  if (!Number.isInteger(node) || node < 0 || node > 999) throw new Error('ノード番号が正しくありません');
  if (pid && !/^[A-Za-z0-9_-]{1,32}$/.test(pid)) throw new Error('親機 ID が正しくありません');
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) throw new Error('ほかの書き込みと重なりました。もう一度試してください');
  try {
    const sh = getOrCreateSheet_(ss_(), SHEET_ASSIGN, ASSIGN_HEADER);
    const n = Math.max(sh.getLastRow() - 1, 0);
    let row = -1;
    if (n) {
      sh.getRange(2, 1, n, 1).getValues().forEach(function (r, i) {
        if (nodeNum_(r[0]) === node) row = i + 2;
      });
    }
    if (row < 0) row = sh.getLastRow() + 1;
    if (row > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), 10);
    const why = '手動(画面)' + (reason ? ': ' + String(reason).slice(0, 100) : '');
    sh.getRange(row, 2).setNumberFormat('@');   // 担当親機は文字列
    sh.getRange(row, 1, 1, ASSIGN_HEADER.length).setValues([[node, pid, new Date(), why]]);
    sh.getRange(row, 1).setNumberFormat('0');
    sh.getRange(row, 3).setNumberFormat('yyyy-mm-dd hh:mm:ss');
  } finally {
    lock.releaseLock();
  }
  return dashData();
}

/** 親機の操作画面へのリンク { parent_id: { name, url } } を保存する。url が空の親機は消す。 */
function dashSetLinks(links) {
  requireOwner_();
  const out = {};
  Object.keys(links || {}).forEach(function (pid) {
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(pid)) throw new Error('親機 ID が正しくありません: ' + pid);
    const name = String(links[pid].name || '').trim().slice(0, 32);
    const url = String(links[pid].url || '').trim();
    if (!url) return;
    if (!/^https?:\/\/[^\s"'<>]{1,200}$/.test(url)) throw new Error('URL が正しくありません: ' + url);
    out[pid] = { name: name, url: url };
  });
  PropertiesService.getScriptProperties().setProperty('PARENT_LINKS', JSON.stringify(out));
  return dashData();
}

// ------------------------------------------------------------------ dashboard: 過去のデータ(グラフ)

const HIST_MAX_DAYS = 120;
const HIST_TARGET_POINTS = 800;                                  // 1 本の線あたりの点の数の目安
const HIST_BUCKETS_MIN = [10, 20, 30, 60, 120, 180, 360, 720, 1440];

/** [startMs, endMs) にかかる月(JST)の 'yyyy-MM' を古い順に返す。 */
function monthsBetween_(startMs, endMs) {
  const out = [];
  let m = Utilities.formatDate(new Date(startMs), TZ, 'yyyy-MM');
  const last = Utilities.formatDate(new Date(endMs - 1), TZ, 'yyyy-MM');
  for (let i = 0; i < 24; i++) {
    out.push(m);
    if (m === last) break;
    let y = Number(m.slice(0, 4)), mo = Number(m.slice(5, 7)) + 1;
    if (mo > 12) { mo = 1; y += 1; }
    m = y + '-' + (mo < 10 ? '0' : '') + mo;
  }
  return out;
}

function round1_(x) {
  return Math.round(x * 10) / 10;
}

/**
 * 画面のグラフ用: 期間 [endMs - days, endMs) の距離(ノードごと)と、雨量・温度(親機ごと・アメダス)。
 * 長い期間は時間の区切り(bucketMin)ごとにまとめる。距離の点は [区切りの始まり ms, 平均, 最小, 最大, OK 数, 失敗数]。
 * 10 分の表(view_YYYY-MM)から、期間にかかる行だけを読む(行の番号が時刻から決まる)。
 * 10 分の表がまだ無い月は、生の記録(data_ / health_)から読む(温度補正とアメダスは無し)。
 * 返す値: series(20℃換算)、seriesC(温度補正)、tsrc(ノードごとの補正に使った温度の元の回数)、
 *         env(親機ごと: rain 合計・air / box 平均)、amedas(temp 平均・rain 合計)
 */
function dashHistory(days, endMs) {
  requireOwner_();
  days = Number(days);
  if (!(days > 0)) days = 7;
  days = Math.min(days, HIST_MAX_DAYS);
  const now = Date.now();
  endMs = Number(endMs) > 0 ? Math.min(Number(endMs), now) : now;
  const startMs = endMs - days * 86400000;
  let bucketMin = HIST_BUCKETS_MIN[HIST_BUCKETS_MIN.length - 1];
  for (let i = 0; i < HIST_BUCKETS_MIN.length; i++) {
    if ((endMs - startMs) / (HIST_BUCKETS_MIN[i] * 60000) <= HIST_TARGET_POINTS) { bucketMin = HIST_BUCKETS_MIN[i]; break; }
  }
  const bucketMs = bucketMin * 60000;
  // 区切りは JST の 0 時にそろえる(1 日の区切りが日付と合うように)
  const bucketOf = function (t) { return Math.floor((t + JST_MS) / bucketMs) * bucketMs - JST_MS; };

  const ss = ss_();
  const H = { dist: {}, distC: {}, tsrc: {}, env: {}, am: {} };
  const distAcc = function (o, node, b, d, ok) {
    const byB = o[node] = o[node] || {};
    const a = byB[b] = byB[b] || [0, Infinity, -Infinity, 0, 0];
    if (ok && d !== null) { a[0] += d; a[1] = Math.min(a[1], d); a[2] = Math.max(a[2], d); a[3] += 1; } else a[4] += 1;
  };
  const envAcc = function (pid, b, k, x) {   // k: 0 雨量, 2 外気, 4 箱
    const byB = H.env[pid] = H.env[pid] || {};
    const a = byB[b] = byB[b] || [0, 0, 0, 0, 0, 0];
    a[k] += x; a[k + 1] += 1;
  };
  const amAcc = function (b, k, x) {         // k: 0 雨量, 2 気温
    const a = H.am[b] = H.am[b] || [0, 0, 0, 0];
    a[k] += x; a[k + 1] += 1;
  };

  monthsBetween_(startMs, endMs).forEach(function (m) {
    const vs = ss.getSheetByName('view_' + m);
    if (vs && vs.getLastRow() >= 2) historyFromView_(vs, m, startMs, endMs, bucketOf, distAcc, envAcc, amAcc, H);
    else historyFromRaw_(ss, m, startMs, endMs, bucketOf, distAcc, envAcc, H);
  });

  const toSeries = function (o) {
    const out = {};
    Object.keys(o).forEach(function (node) {
      out[node] = Object.keys(o[node]).map(Number).sort(function (a, b) { return a - b; }).map(function (b) {
        const a = o[node][b];
        return a[3] ? [b, round1_(a[0] / a[3]), round1_(a[1]), round1_(a[2]), a[3], a[4]] : [b, null, null, null, 0, a[4]];
      });
    });
    return out;
  };
  const pick = function (byB, k, mean, scale) {   // scale: 10 なら 0.1 まで、100 なら 0.01 まで
    return Object.keys(byB).map(Number).sort(function (a, b) { return a - b; })
      .filter(function (b) { return byB[b][k + 1] > 0; }).map(function (b) {
        const a = byB[b];
        return [b, Math.round((mean ? a[k] / a[k + 1] : a[k]) * scale) / scale];
      });
  };
  const env = {};
  Object.keys(H.env).forEach(function (pid) {
    env[pid] = { rain: pick(H.env[pid], 0, false, 100), air: pick(H.env[pid], 2, true, 10), box: pick(H.env[pid], 4, true, 10) };
  });
  return {
    start: startMs, end: endMs, now: now, days: days, bucketMin: bucketMin,
    series: toSeries(H.dist), seriesC: toSeries(H.distC), tsrc: H.tsrc, env: env,
    amedas: { temp: pick(H.am, 2, true, 10), rain: pick(H.am, 0, false, 100) },
  };
}

/** 10 分の表から、期間にかかる行だけを読んで足し込む。 */
function historyFromView_(sh, month, startMs, endMs, bucketOf, distAcc, envAcc, amAcc, H) {
  const t0 = monthStartMs_(month);
  const s0 = Math.max(Math.ceil((startMs - t0) / SLOT_MS), 0);
  const s1 = Math.min(Math.ceil((endMs - t0) / SLOT_MS), sh.getLastRow() - 1);   // [s0, s1)
  if (s1 <= s0) return;
  const header = readHeader_(sh).map(String);
  const v = sh.getRange(s0 + 2, 1, s1 - s0, header.length).getValues();
  const cols = [];
  header.forEach(function (h, j) {
    let m;
    if ((m = /^dist20_n(\d+)$/.exec(h))) cols.push(['d20', m[1], j]);
    else if ((m = /^dist_n(\d+)$/.exec(h))) cols.push(['dc', m[1], j]);
    else if ((m = /^status_n(\d+)$/.exec(h))) cols.push(['st', m[1], j]);
    else if ((m = /^tsrc_n(\d+)$/.exec(h))) cols.push(['src', m[1], j]);
    else if ((m = /^(rain_mm|air_c|box_c)@(.+)$/.exec(h))) cols.push([m[1], m[2], j]);
    else if (h === 'amedas_temp_c' || h === 'amedas_prec_mm') cols.push([h, '', j]);
  });
  v.forEach(function (row, i) {
    const t = t0 + (s0 + i) * SLOT_MS;
    if (t < startMs || t >= endMs) return;
    const b = bucketOf(t);
    const st = {};
    cols.forEach(function (c) { if (c[0] === 'st') st[c[1]] = String(row[c[2]]); });
    cols.forEach(function (c) {
      const x = row[c[2]];
      const n = num_(x);
      switch (c[0]) {
        case 'd20': if (st[c[1]]) distAcc(H.dist, c[1], b, n, st[c[1]] === 'OK'); break;
        case 'dc': if (st[c[1]]) distAcc(H.distC, c[1], b, n, st[c[1]] === 'OK' && n !== null); break;
        case 'src':
          if (x !== '') { const o = H.tsrc[c[1]] = H.tsrc[c[1]] || {}; o[x] = (o[x] || 0) + 1; }
          break;
        case 'rain_mm': if (n !== null) envAcc(c[1], b, 0, n); break;
        case 'air_c': if (n !== null) envAcc(c[1], b, 2, n); break;
        case 'box_c': if (n !== null) envAcc(c[1], b, 4, n); break;
        case 'amedas_prec_mm': if (n !== null) amAcc(b, 0, n); break;
        case 'amedas_temp_c': if (n !== null) amAcc(b, 2, n); break;
      }
    });
  });
}

/** 10 分の表が無い月: 生の記録から(距離は 20℃換算だけ)。 */
function historyFromRaw_(ss, m, startMs, endMs, bucketOf, distAcc, envAcc, H) {
  const dm = readColumns_(ss.getSheetByName('data_' + m), MEAS_COLS, ['ts', 'node', 'status', 'dist_cm']);
  for (let i = 0; i < dm.n; i++) {
    const t = dm.cols.ts[i] instanceof Date ? dm.cols.ts[i].getTime() : null;
    if (t === null || t < startMs || t >= endMs) continue;
    const node = nodeNum_(dm.cols.node[i]);
    if (node === null) continue;
    distAcc(H.dist, node, bucketOf(t), num_(dm.cols.dist_cm[i]), OK_STATUSES[String(dm.cols.status[i])] === true);
  }
  const hm = readColumns_(ss.getSheetByName('health_' + m), HEALTH_COLS, ['ts', 'parent', 'rain_mm', 'air_c', 'box_c']);
  for (let i = 0; i < hm.n; i++) {
    const t = hm.cols.ts[i] instanceof Date ? hm.cols.ts[i].getTime() : null;
    if (t === null || t < startMs || t >= endMs) continue;
    const pid = String(hm.cols.parent[i] || DEFAULT_PARENT).trim();
    const b = bucketOf(t);
    [['rain_mm', 0], ['air_c', 2], ['box_c', 4]].forEach(function (p) {
      const x = num_(hm.cols[p[0]][i]);
      if (x !== null) envAcc(pid, b, p[1], x);
    });
  }
}

// ------------------------------------------------------------------ アメダス(気象庁)

const AMEDAS_POINT = '50206';                                   // bosai のアメダスの地点番号(三島)
const AMEDAS_ETRN = { prec_no: '50', block_no: '47657' };      // 過去の気象データ(etrn)の番号(三島)
const AMEDAS_RT_DAYS = 9;                                       // bosai の JSON は 10 日前くらいまで取れる
const AMEDAS_SINCE = '2026-10-01';                              // backfillAmedas() で埋め始める日(JST)
const JST_MS = 9 * 3600000;
const SLOT_MS = 600000;                                         // 10 分

function pad2_(n) { return (n < 10 ? '0' : '') + n; }

/** epoch ms → JST の年月日時分。 */
function jstParts_(ms) {
  const d = new Date(ms + JST_MS);
  return { y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes() };
}

/** 'YYYY-MM' の 1 日 0 時(JST)の epoch ms。 */
function monthStartMs_(month) {
  return Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1, 1) - JST_MS;
}

function nextMonth_(month) {
  let y = Number(month.slice(0, 4)), mo = Number(month.slice(5, 7)) + 1;
  if (mo > 12) { mo = 1; y += 1; }
  return y + '-' + pad2_(mo);
}

/** bosai の時刻のキー 'YYYYMMDDhhmmss'(JST)→ epoch ms。 */
function jmaKeyMs_(k) {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})\d{2}$/.exec(k);
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) - JST_MS : null;
}

function amedasFromBosai_(ms, o, point) {
  const val = function (name) { return o[name] && o[name][0] !== null && o[name][0] !== undefined ? o[name][0] : null; };
  const qc = [];
  [['temp', 'temp'], ['precipitation10m', 'prec'], ['sun10m', 'sun'], ['humidity', 'hum'], ['wind', 'wind']].forEach(function (p) {
    const f = o[p[0]] ? o[p[0]][1] : null;
    if (f !== null && f !== undefined && f !== 0) qc.push(p[1] + ':' + f);
  });
  return { ts: ms / 1000, point: point, temp_c: val('temp'), prec_mm: val('precipitation10m'), sun_min: val('sun10m'),
    humidity: val('humidity'), wind_ms: val('wind'), qc: qc.join(' '), source: 'bosai' };
}

/** アメダスの行を月別シート(amedas_YYYY-MM)へ。シートにもうある時刻は書かない。書いた行の数を返す。 */
function writeAmedas_(ss, rows) {
  const now = Date.now();
  const byMonth = {};
  rows.forEach(function (r) {
    if (r.ts * 1000 > now) return;
    const m = Utilities.formatDate(new Date(r.ts * 1000), TZ, 'yyyy-MM');
    (byMonth[m] = byMonth[m] || []).push(r);
  });
  let n = 0;
  Object.keys(byMonth).sort().forEach(function (m) {
    const have = {};
    readColumns_(ss.getSheetByName('amedas_' + m), AMEDAS_COLS, ['ts']).cols.ts.forEach(function (t) {
      if (t instanceof Date) have[t.getTime()] = true;
    });
    const add = [];
    byMonth[m].sort(function (a, b) { return a.ts - b.ts; }).forEach(function (r) {
      const ms = r.ts * 1000;
      if (have[ms]) return;
      have[ms] = true;
      add.push(r);
    });
    if (add.length) {
      writeMonthly_(ss, 'amedas_', AMEDAS_COLS, add, '', {});
      n += add.length;
    }
  });
  return n;
}

/**
 * 時間主導トリガー(1 時間ごと)から呼ばれる。気象庁の bosai の JSON(3 時間ごとのファイルに 10 分値)から、
 * まだ書いていない時刻を amedas_YYYY-MM に足す。止まっていても 9 日前までなら次の実行で埋まる。
 */
function fetchAmedas() {
  const props = PropertiesService.getScriptProperties();
  const point = props.getProperty('AMEDAS_POINT') || AMEDAS_POINT;
  const now = Date.now();
  const last = Number(props.getProperty('amedas_last') || 0);
  // 前回の最後の 3 時間は読み直す(あとから出た値を拾う。重なった時刻は書かない)
  const from = Math.max(last - 3 * 3600000, now - AMEDAS_RT_DAYS * 86400000);
  const H3 = 3 * 3600000;
  const reqs = [];
  for (let t = Math.floor((from + JST_MS) / H3) * H3 - JST_MS; t <= now; t += H3) {
    const p = jstParts_(t);
    reqs.push({
      url: 'https://www.jma.go.jp/bosai/amedas/data/point/' + point + '/' + p.y + pad2_(p.mo) + pad2_(p.d) + '_' + pad2_(p.h) + '.json',
      muteHttpExceptions: true,
    });
  }
  const rows = [];
  UrlFetchApp.fetchAll(reqs).forEach(function (res) {
    if (res.getResponseCode() !== 200) return;
    let obj;
    try { obj = JSON.parse(res.getContentText()); } catch (err) { return; }
    Object.keys(obj || {}).forEach(function (k) {
      const ms = jmaKeyMs_(k);
      if (ms !== null) rows.push(amedasFromBosai_(ms, obj[k], point));
    });
  });
  const n = writeAmedas_(ss_(), rows);
  const maxMs = rows.reduce(function (m, r) { return Math.max(m, r.ts * 1000); }, last);
  if (maxMs > last) props.setProperty('amedas_last', String(Math.min(maxMs, now)));
  return n;
}

/** etrn の 1 セル: '--'(現象なし)は zeroDash なら 0。値の後ろの ')' ']'(準正常値など)は外して印を返す。 */
function etrnNum_(s, zeroDash) {
  s = String(s).replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim();
  let flag = '';
  if (s && (s.slice(-1) === ')' || s.slice(-1) === ']')) { flag = s.slice(-1); s = s.slice(0, -1).trim(); }
  if (s === '--') return { v: zeroDash ? 0 : null, flag: flag };
  const x = Number(s);
  return { v: s !== '' && isFinite(x) ? x : null, flag: flag || (s && !isFinite(x) ? s : '') };
}

/** etrn の 10 分値のページ(1 日分)の HTML → アメダスの行。 */
function parseEtrn_(html, dayStartMs, point) {
  const out = [];
  const reRow = /<tr class="mtx" style="text-align:right;">([\s\S]*?)<\/tr>/g;
  let m;
  while ((m = reRow.exec(html)) !== null) {
    const tds = [];
    const reTd = /<td[^>]*>([\s\S]*?)<\/td>/g;
    let t;
    while ((t = reTd.exec(m[1])) !== null) tds.push(t[1]);
    const hm = /(\d{1,2}):(\d{2})/.exec(tds[0] || '');
    if (!hm || tds.length < 7) continue;
    const ms = dayStartMs + (Number(hm[1]) * 60 + Number(hm[2])) * 60000;
    const prec = etrnNum_(tds[3], true), temp = etrnNum_(tds[4]), hum = etrnNum_(tds[5]), wind = etrnNum_(tds[6]);
    const sun = tds.length > 10 ? etrnNum_(tds[10], true) : { v: null, flag: '' };
    const qc = [['prec', prec], ['temp', temp], ['hum', hum], ['wind', wind], ['sun', sun]]
      .filter(function (p) { return p[1].flag; }).map(function (p) { return p[0] + ':' + p[1].flag; });
    out.push({ ts: ms / 1000, point: point, temp_c: temp.v, prec_mm: prec.v, sun_min: sun.v, humidity: hum.v,
      wind_ms: wind.v, qc: qc.join(' '), source: 'etrn' });
  }
  return out;
}

/**
 * 欠けた日を気象庁の「過去の気象データ」(etrn、1 日 1 ページ)で埋める。毎朝のトリガーと、エディタから。
 * AMEDAS_SINCE(またはスクリプトプロパティ AMEDAS_SINCE)から昨日まで、144 行そろっていない日だけを読む。1 回に 40 日まで。
 * bosai の 3 時間ごとのファイルは、あとから見ても中身が欠けていることがある(2026-12-04 に確認。例: 11-30 の 12 時のファイルが 1 件だけ)。
 * etrn は前の日の分までそろうので、bosai で欠けた時刻はここで埋まる(すでにある時刻は書き直さない)。
 */
function backfillAmedas() {
  const props = PropertiesService.getScriptProperties();
  const since = props.getProperty('AMEDAS_SINCE') || AMEDAS_SINCE;
  const prec = props.getProperty('AMEDAS_PREC_NO') || AMEDAS_ETRN.prec_no;
  const block = props.getProperty('AMEDAS_BLOCK_NO') || AMEDAS_ETRN.block_no;
  const point = props.getProperty('AMEDAS_POINT') || AMEDAS_POINT;
  const ss = ss_();
  const today = Math.floor((Date.now() + JST_MS) / 86400000) * 86400000 - JST_MS;
  const count = {};   // その日(0 時 JST の ms)の行の数。24:00 の行は次の日の 0 時なので、前の日に数える
  let d0 = Date.UTC(Number(since.slice(0, 4)), Number(since.slice(5, 7)) - 1, Number(since.slice(8, 10))) - JST_MS;
  for (let m = since.slice(0, 7); monthStartMs_(m) < today; m = nextMonth_(m)) {
    readColumns_(ss.getSheetByName('amedas_' + m), AMEDAS_COLS, ['ts']).cols.ts.forEach(function (t) {
      if (!(t instanceof Date)) return;
      const day = Math.floor((t.getTime() - 1 + JST_MS) / 86400000) * 86400000 - JST_MS;
      count[day] = (count[day] || 0) + 1;
    });
  }
  const days = [];
  for (; d0 < today && days.length < 40; d0 += 86400000) {
    if ((count[d0] || 0) < 144) days.push(d0);
  }
  const rows = [];
  UrlFetchApp.fetchAll(days.map(function (d) {
    const p = jstParts_(d);
    return {
      url: 'https://www.data.jma.go.jp/stats/etrn/view/10min_s1.php?prec_no=' + prec + '&block_no=' + block +
        '&year=' + p.y + '&month=' + p.mo + '&day=' + p.d + '&view=',
      muteHttpExceptions: true,
    };
  })).forEach(function (res, i) {
    if (res.getResponseCode() === 200) parseEtrn_(res.getContentText(), days[i], point).forEach(function (r) { rows.push(r); });
  });
  const n = writeAmedas_(ss, rows);
  console.log('アメダス: ' + days.length + ' 日分を読んで ' + n + ' 行を足しました' + (days.length >= 40 ? '(まだ残りがあれば、もう一度実行)' : ''));
  return n;
}

// ------------------------------------------------------------------ ノードの台帳・イベント

const SHEET_NODES = 'ノード';
const SHEET_EVENTS = 'イベント';
const NODES_COLS = [
  { k: 'node', h: 'Node' }, { k: 'name', h: '地点' }, { k: 'temp_from', h: '温度の元' }, { k: 'show', h: '表示' },
  { k: 'sensor_elev_m', h: 'センサの高さ_m' }, { k: 'note', h: 'メモ' },
];
const EVENTS_COLS = [
  { k: 'start', h: '開始', f: 'date' }, { k: 'end', h: '終了', f: 'date' }, { k: 'kind', h: '種類' },
  { k: 'target', h: '対象' }, { k: 'note', h: '内容' },
];

/** 「ノード」シート → { node: { name, temp_from, show, ... } }。 */
function readNodes_(ss) {
  const t = readColumns_(ss.getSheetByName(SHEET_NODES), NODES_COLS, NODES_COLS.map(function (c) { return c.k; }));
  const out = {};
  for (let i = 0; i < t.n; i++) {
    const node = nodeNum_(t.cols.node[i]);
    if (node === null) continue;
    const o = {};
    NODES_COLS.forEach(function (c) { o[c.k] = t.cols[c.k][i]; });
    o.node = node;
    out[node] = o;
  }
  return out;
}

// ------------------------------------------------------------------ 10 分の表(view_YYYY-MM)

/*
 * 1 行 = 10 分(時刻は区切りの時刻 T。行の番号 = 月の初めからの 10 分の数 + 2)。列は:
 *   ts / amedas_temp_c / amedas_prec_mm / amedas_sun_min
 *   親機ごと: air_c@<pid> / box_c@<pid> / rain_mm@<pid>(雨量は (T-10 分, T] の合計)
 *   ノードごと: status_n<node> / dist20_n<node>(20℃換算)/ dist_n<node>(温度補正)/ tsrc_n<node>(補正に使った温度の元)
 * 計測は CycleTime(なければ Timestamp)、親機の状態は Timestamp を、いちばん近い 10 分に寄せる。同じ区切りに 2 つ以上あれば平均。
 * 温度は「ノード」シートの温度の元に従う: 親機の ID ならその親機の気温、空なら気温のある親機、どちらも無ければアメダス。
 * アメダスの欠けは前後 60 分以内から直線で補い、元を 'amedas_interp' とする。
 * 'amedas' と書けばアメダスだけ。補正の式は c = 331.3 + 0.606 T、20℃換算の距離 × c / 343.4。
 */
const SOUND_20C = 343.4;   // 親機の Dist20_cm の音速(m/s)

function soundSpeed_(t) { return 331.3 + 0.606 * t; }

function validAir_(t) { return typeof t === 'number' && isFinite(t) && t > -30 && t < 60 && t !== 85; }

function slotMs_(x) {
  return x instanceof Date ? Math.round(x.getTime() / SLOT_MS) * SLOT_MS : null;
}

function mean_(a) { return a && a.n ? a.s / a.n : null; }

function r2_(x) { return x === null ? '' : Math.round(x * 100) / 100; }

/** 1 か月分の 10 分の表を、生の記録から作り直す。 */
function buildViewMonth_(ss, month, nodesCfg) {
  const t0 = monthStartMs_(month);
  const t1 = Math.min(monthStartMs_(nextMonth_(month)), Math.floor(Date.now() / SLOT_MS) * SLOT_MS + SLOT_MS);
  const nSlot = Math.max(Math.ceil((t1 - t0) / SLOT_MS), 0);
  const slotOf = function (x) {
    const ms = slotMs_(x);
    if (ms === null || ms < t0 || ms >= t0 + nSlot * SLOT_MS) return -1;
    return (ms - t0) / SLOT_MS;
  };
  const acc = function (o, k, v) { const a = o[k] = o[k] || { s: 0, n: 0 }; a.s += v; a.n += 1; };

  // 計測
  const node = {};   // node -> slot -> { d: {s,n}, st }
  const dm = readColumns_(ss.getSheetByName('data_' + month), MEAS_COLS, ['ts', 'cycle_ts', 'node', 'status', 'dist_cm']);
  for (let i = 0; i < dm.n; i++) {
    const nd = nodeNum_(dm.cols.node[i]);
    const s = slotOf(dm.cols.cycle_ts[i] instanceof Date ? dm.cols.cycle_ts[i] : dm.cols.ts[i]);
    if (nd === null || s < 0) continue;
    const by = node[nd] = node[nd] || {};
    const c = by[s] = by[s] || { st: '' };
    const st = String(dm.cols.status[i]);
    const d = num_(dm.cols.dist_cm[i]);
    if (OK_STATUSES[st] && d !== null) { acc(c, 'd', d); c.st = 'OK'; } else if (c.st !== 'OK') c.st = st;
  }
  // 親機の地点の気温・雨量
  const env = {};    // pid -> slot -> { air, box, rain }
  const hm = readColumns_(ss.getSheetByName('health_' + month), HEALTH_COLS, ['ts', 'parent', 'rain_mm', 'air_c', 'box_c']);
  for (let i = 0; i < hm.n; i++) {
    const s = slotOf(hm.cols.ts[i]);
    if (s < 0) continue;
    const pid = String(hm.cols.parent[i] || DEFAULT_PARENT).trim();
    const by = env[pid] = env[pid] || {};
    const c = by[s] = by[s] || {};
    const air = num_(hm.cols.air_c[i]), box = num_(hm.cols.box_c[i]), rain = num_(hm.cols.rain_mm[i]);
    if (air !== null && validAir_(air)) acc(c, 'air', air);
    if (box !== null && validAir_(box)) acc(c, 'box', box);
    if (rain !== null) { c.rain = (c.rain || 0) + rain; c.hasRain = true; }
  }
  // アメダス
  const am = {};     // slot -> { t, p, sun }
  const amc = readColumns_(ss.getSheetByName('amedas_' + month), AMEDAS_COLS, ['ts', 'temp_c', 'prec_mm', 'sun_min']);
  for (let i = 0; i < amc.n; i++) {
    const s = slotOf(amc.cols.ts[i]);
    if (s < 0) continue;
    am[s] = { t: num_(amc.cols.temp_c[i]), p: num_(amc.cols.prec_mm[i]), sun: num_(amc.cols.sun_min[i]) };
  }

  // 補正に使うアメダスの気温: 欠けた区切りは前後の値(60 分以内)から直線で補う。最後の区切り(まだ取っていない)は 30 分以内の前の値
  const amT = [];   // slot -> { t, interp }
  {
    let prev = -1;
    for (let s = 0; s < nSlot; s++) {
      if (am[s] && typeof am[s].t === 'number') { amT[s] = { t: am[s].t, interp: false }; prev = s; continue; }
      let next = -1;
      for (let k = s + 1; k <= Math.min(s + 6, nSlot - 1); k++) {
        if (am[k] && typeof am[k].t === 'number') { next = k; break; }
      }
      if (prev >= 0 && next >= 0 && next - prev <= 6) {
        amT[s] = { t: am[prev].t + (am[next].t - am[prev].t) * (s - prev) / (next - prev), interp: true };
      } else if (prev >= 0 && next < 0 && s - prev <= 3) {
        amT[s] = { t: am[prev].t, interp: true };
      }
    }
  }

  const pids = Object.keys(env).sort();
  const nodes = Object.keys(node).map(Number).sort(function (a, b) { return a - b; });
  const header = ['ts', 'amedas_temp_c', 'amedas_prec_mm', 'amedas_sun_min'];
  pids.forEach(function (p) { header.push('air_c@' + p, 'box_c@' + p, 'rain_mm@' + p); });
  nodes.forEach(function (n) { header.push('status_n' + n, 'dist20_n' + n, 'dist_n' + n, 'tsrc_n' + n); });

  const values = [header];
  for (let s = 0; s < nSlot; s++) {
    const a = am[s] || {};
    const row = [new Date(t0 + s * SLOT_MS), v_(a.t), v_(a.p), v_(a.sun)];
    const airOf = {};
    pids.forEach(function (p) {
      const e = env[p][s] || {};
      airOf[p] = mean_(e.air);
      row.push(r2_(mean_(e.air)), r2_(mean_(e.box)), e.hasRain ? r2_(e.rain) : '');
    });
    nodes.forEach(function (n) {
      const c = node[n][s];
      const d20 = c ? mean_(c.d) : null;
      // 補正に使う温度
      const from = String((nodesCfg[n] && nodesCfg[n].temp_from) || '').trim();
      let temp = null, src = '';
      if (from && from !== 'amedas' && airOf[from] !== null && airOf[from] !== undefined) { temp = airOf[from]; src = from; }
      if (temp === null && !from) {
        for (let j = 0; j < pids.length; j++) {
          if (airOf[pids[j]] !== null && airOf[pids[j]] !== undefined) { temp = airOf[pids[j]]; src = pids[j]; break; }
        }
      }
      if (temp === null && amT[s]) { temp = amT[s].t; src = amT[s].interp ? 'amedas_interp' : 'amedas'; }
      const dist = (d20 !== null && temp !== null) ? d20 * soundSpeed_(temp) / SOUND_20C : null;
      row.push(c ? c.st : '', r2_(d20), r2_(dist), d20 !== null && temp !== null ? src : '');
    });
    values.push(row);
  }

  const name = 'view_' + month;
  const sh = ss.getSheetByName(name) || ss.insertSheet(name);
  sh.clear();
  if (values.length > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), values.length - sh.getMaxRows());
  sh.getRange(1, 1, values.length, header.length).setValues(values);
  sh.getRange(1, 1, 1, header.length).setFontWeight('bold');
  sh.getRange('A:A').setNumberFormat('yyyy-mm-dd hh:mm');
  sh.setFrozenRows(1);
  return nSlot;
}

/** 月ごとの元のシートの大きさ(変わったら作り直す)。 */
function viewSig_(ss, month) {
  return ['data_', 'health_', 'amedas_', 'ノード'].map(function (p) {
    const sh = ss.getSheetByName(p === 'ノード' ? SHEET_NODES : p + month);
    return sh ? sh.getLastRow() + 'x' + sh.getLastColumn() : '-';
  }).join('/');
}

/**
 * 時間主導トリガー(30 分ごと)から呼ばれる。元のシートが変わった月の 10 分の表を作り直す(1 回に 3 か月まで)。
 * 遅れて届いた計測(store-and-forward)も、その月を作り直すので入る。
 */
function buildView() {
  const ss = ss_();
  const props = PropertiesService.getScriptProperties();
  const months = {};
  ss.getSheets().forEach(function (sh) {
    const m = /^(data|health|amedas)_(\d{4}-\d{2})$/.exec(sh.getName());
    if (m) months[m[2]] = true;
  });
  const nodesCfg = readNodes_(ss);
  let done = 0;
  Object.keys(months).sort().reverse().forEach(function (m) {
    if (done >= 3) return;
    const sig = viewSig_(ss, m);
    const now = Date.now();
    const isCurrent = Utilities.formatDate(new Date(now), TZ, 'yyyy-MM') === m;
    // 今の月は、表の行が今の時刻まで延びるように毎回作り直す
    if (!isCurrent && props.getProperty('view_sig_' + m) === sig && ss.getSheetByName('view_' + m)) return;
    buildViewMonth_(ss, m, nodesCfg);
    props.setProperty('view_sig_' + m, sig);
    done++;
  });
  return done;
}

// ------------------------------------------------------------------ ファイルへの書き出し(正本)

/*
 * 毎晩、月別シートと台帳を CSV にして Drive のフォルダ(スクリプトプロパティ ARCHIVE_FOLDER_ID、
 * 無ければ「tanbo_archive」を作る)に書く。CSV がデータの正本: シートは受け口と直近の表示用。
 *   meas_YYYY-MM.csv / health_YYYY-MM.csv / amedas_YYYY-MM.csv / view_YYYY-MM.csv / nodes.csv / events.csv / columns.csv
 * 列名は親機のキー、時刻は '2026-12-04T14:30:00+09:00'。行は時刻の順。前回から変わっていないシートは書き直さない。
 */
function archiveFolder_(props) {
  const id = props.getProperty('ARCHIVE_FOLDER_ID');
  if (id) return DriveApp.getFolderById(id);
  const f = DriveApp.createFolder('tanbo_archive');
  props.setProperty('ARCHIVE_FOLDER_ID', f.getId());
  return f;
}

function isoJst_(d) {
  return new Date(d.getTime() + JST_MS).toISOString().slice(0, 19) + '+09:00';
}

function csvCell_(x) {
  if (x instanceof Date) return isoJst_(x);
  if (x === null || x === undefined) return '';
  const s = String(x);
  return /[",\r\n]/.test(s) || s !== s.trim() ? '"' + s.replace(/"/g, '""') + '"' : s;
}

/** シート全体 → CSV(列名はキー)。先頭の列が日時なら時刻の順に並べる。 */
function sheetCsv_(sh, cols) {
  const v = sh.getRange(1, 1, Math.max(sh.getLastRow(), 1), Math.max(sh.getLastColumn(), 1)).getValues();
  const keys = headerKeys_(v[0], cols);
  const use = [];
  keys.forEach(function (k, i) { if (k !== null) use.push(i); });
  const body = v.slice(1).filter(function (r) { return r.some(function (x) { return x !== ''; }); });
  if (body.length && body.every(function (r) { return r[0] instanceof Date || r[0] === ''; })) {
    body.sort(function (a, b) { return (a[0] instanceof Date ? a[0].getTime() : 0) - (b[0] instanceof Date ? b[0].getTime() : 0); });
  }
  return [use.map(function (i) { return keys[i]; }).join(',')].concat(body.map(function (r) {
    return use.map(function (i) { return csvCell_(r[i]); }).join(',');
  })).join('\n') + '\n';
}

function writeFile_(folder, name, text) {
  const it = folder.getFilesByName(name);
  if (it.hasNext()) it.next().setContent(text);
  else folder.createFile(name, text, 'text/csv');
}

/** 列の対応表(シートの見出し ↔ ファイルの列名)。 */
function columnsCsv_() {
  const lines = ['table,key,sheet_header'];
  [['meas', MEAS_COLS], ['health', HEALTH_COLS], ['amedas', AMEDAS_COLS], ['nodes', NODES_COLS], ['events', EVENTS_COLS]].forEach(function (t) {
    t[1].forEach(function (c) { lines.push([t[0], c.k, c.h].map(csvCell_).join(',')); });
  });
  return lines.join('\n') + '\n';
}

/** 時間主導トリガー(毎晩)から呼ばれる。エディタから実行してもよい。書き直したファイルの数を返す。 */
function exportArchive() {
  const ss = ss_();
  const props = PropertiesService.getScriptProperties();
  const folder = archiveFolder_(props);
  let n = 0;
  ss.getSheets().forEach(function (sh) {
    const name = sh.getName();
    let file = null, cols = null;
    const m = /^(data_|health_|amedas_|view_)(\d{4}-\d{2})$/.exec(name);
    if (m) { file = TABLES[m[1]].file + m[2] + '.csv'; cols = TABLES[m[1]].cols; }
    else if (name === SHEET_NODES) { file = 'nodes.csv'; cols = NODES_COLS; }
    else if (name === SHEET_EVENTS) { file = 'events.csv'; cols = EVENTS_COLS; }
    if (!file) return;
    const sig = sh.getLastRow() + 'x' + sh.getLastColumn();
    const key = 'exp_' + name;
    // 台帳・イベント・10 分の表は中身が書き換わるので毎回、月別の記録は行が増えたときだけ
    if (m && m[1] !== 'view_' && props.getProperty(key) === sig) return;
    writeFile_(folder, file, sheetCsv_(sh, cols));
    props.setProperty(key, sig);
    n++;
  });
  writeFile_(folder, 'columns.csv', columnsCsv_());
  return n;
}

// ------------------------------------------------------------------ alert

/**
 * 時間主導トリガー(10分ごと)から呼ばれる。親機ごとに、
 * - FAILOVER_MIN 分途絶えたら、その親機の担当を動いている親機へ移す(1 回だけ。戻すのは手動)
 * - STALE_MIN 分途絶えたら途絶のメール、戻ったら復旧のメール
 */
function checkStale() {
  const props = PropertiesService.getScriptProperties();
  const hbs = heartbeats_(props);
  const staleMin = Number(props.getProperty('STALE_MIN') || DEFAULT_STALE_MIN);
  const failoverMin = Number(props.getProperty('FAILOVER_MIN') || DEFAULT_FAILOVER_MIN);
  const to = props.getProperty('ALERT_EMAIL') || Session.getEffectiveUser().getEmail();
  const now = Date.now() / 1000;
  let ss = null;

  Object.keys(hbs).sort().forEach(function (pid) {
    const ageMin = (now - hbs[pid]) / 60;
    const lastStr = Utilities.formatDate(new Date(hbs[pid] * 1000), TZ, 'yyyy-MM-dd HH:mm:ss');
    ss = ss || ss_();

    const failed = props.getProperty('failover_' + pid) === '1';
    if (ageMin > failoverMin && !failed) {
      const r = failover_(ss, props, pid, hbs, failoverMin);
      if (r.to) {
        props.setProperty('failover_' + pid, '1');
        if (r.nodes.length) {
          MailApp.sendEmail(to, '[田んぼダム] ' + pid + ' の担当を ' + r.to + ' に移しました',
            pid + ' の最後のハートビート: ' + lastStr + '(' + Math.round(ageMin) + ' 分前)\n' +
            '移したノード: ' + r.nodes.join(', ') + '\n' +
            pid + ' が戻っても自動では戻しません。戻すときは「分担」シートの担当親機を書き換えてください。\n' +
            ss.getUrl());
        }
      }
    } else if (ageMin <= failoverMin && failed) {
      props.setProperty('failover_' + pid, '0');   // 次に途絶えたらまた移せるように(担当は戻さない)
    }

    const alerted = props.getProperty('stale_alerted_' + pid) === '1';
    if (ageMin > staleMin && !alerted) {
      MailApp.sendEmail(to, '[田んぼダム] ' + pid + ' からの送信が途絶えています',
        '最後のハートビート: ' + lastStr + '(' + Math.round(ageMin) + ' 分前)\n' +
        '電源・回線・親機サービスを確認してください。\n' + ss.getUrl());
      props.setProperty('stale_alerted_' + pid, '1');
    } else if (ageMin <= staleMin && alerted) {
      MailApp.sendEmail(to, '[田んぼダム] ' + pid + ' からの送信が復旧しました',
        '最新のハートビート: ' + lastStr + '\n' +
        '担当を移していた場合、自動では戻りません。「分担」シートを確認してください。\n' + ss.getUrl());
      props.setProperty('stale_alerted_' + pid, '0');
    }
  });
}

// ------------------------------------------------------------------ setup

/** 初回に1回だけエディタから実行する。何度実行してもよい(既存のシートとデータは消さない)。 */
function setup() {
  const ss = ss_();
  ss.setSpreadsheetTimeZone(TZ);
  getOrCreateSheet_(ss, SHEET_LATEST, LATEST_HEADER);
  getOrCreateSheet_(ss, SHEET_PARENT, ['項目', DEFAULT_PARENT]);
  {
    // 分担: シートに無いノードの行だけ初期値で足す(既にある行は書き換えない)
    const sh = getOrCreateSheet_(ss, SHEET_ASSIGN, ASSIGN_HEADER);
    const have = {};
    if (sh.getLastRow() >= 2) {
      sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues().forEach(function (r) {
        const n = nodeNum_(r[0]);
        if (n !== null) have[n] = true;
      });
    }
    const add = INITIAL_ASSIGN.filter(function (a) { return !have[a[0]]; });
    if (add.length) {
      const now = new Date();
      const start = Math.max(sh.getLastRow(), 1) + 1;
      sh.getRange(start, 1, add.length, ASSIGN_HEADER.length)
        .setValues(add.map(function (a) { return [a[0], a[1], now, a[2]]; }));
      sh.getRange(start, 3, add.length, 1).setNumberFormat('yyyy-mm-dd hh:mm:ss');
    }
  }
  // v2.1 までは新しいシートの A:B すべてに日時の書式が付いていた → 日時でない列の書式を直す
  [SHEET_LATEST, SHEET_ASSIGN].forEach(function (name) {
    const sh = ss.getSheetByName(name);
    if (sh) {
      sh.getRange('A:A').setNumberFormat('0');                                  // Node
      sh.getRange(name === SHEET_ASSIGN ? 'B:B' : 'F:F').setNumberFormat('@');  // 担当親機 / Valid/Tries
    }
  });
  {
    // ノードの台帳: 分担シートにあって台帳に無いノードの行だけ足す(既にある行は書き換えない)。温度の元が空 = 気温のある親機 → アメダス
    const sh = getOrCreateSheet_(ss, SHEET_NODES, NODES_COLS.map(function (c) { return c.h; }));
    const have = readNodes_(ss);
    const add = Object.keys(readAssign_(ss)).map(Number).concat(INITIAL_ASSIGN.map(function (a) { return a[0]; }))
      .filter(function (n, i, a) { return a.indexOf(n) === i && !have[n]; }).sort(function (a, b) { return a - b; });
    if (add.length) {
      const start = Math.max(sh.getLastRow(), 1) + 1;
      sh.getRange(start, 1, add.length, NODES_COLS.length).setValues(add.map(function (n) { return [n, '', '', '', '', '']; }));
    }
    sh.getRange('A:A').setNumberFormat('0');
    sh.getRange('C:C').setNumberFormat('@');
    const ev = getOrCreateSheet_(ss, SHEET_EVENTS, EVENTS_COLS.map(function (c) { return c.h; }));
    ev.getRange('A:B').setNumberFormat('yyyy-mm-dd hh:mm');
  }
  const parentSh = ss.getSheetByName(SHEET_PARENT);
  if (parentSh) {   // 値の列: 最終ハートビート(2 行目)は日時、ほかは文字列(書式を消すだけでは日付の表示が残った)
    parentSh.getRange('B2:Z2').setNumberFormat('yyyy-mm-dd hh:mm:ss');
    parentSh.getRange('B3:Z30').setNumberFormat('@');
  }
  ss.getSheets().forEach(function (sh) {
    if (sh.getName().indexOf('health_') === 0) sh.getRange('B:B').setNumberFormat('0');   // Interval_s
  });
  writeHelp_(ss);

  // 作成直後の空の既定シート(シート1 / Sheet1)を片付ける
  ss.getSheets().forEach(function (sh) {
    if (['シート1', 'Sheet1'].indexOf(sh.getName()) >= 0 && sh.getLastRow() === 0 &&
        ss.getSheets().length > 1) {
      ss.deleteSheet(sh);
    }
  });
  // 並び順: 最新, 親機, 分担, ノード, イベント, 説明, (月別シート…)
  [SHEET_LATEST, SHEET_PARENT, SHEET_ASSIGN, SHEET_NODES, SHEET_EVENTS, SHEET_HELP].forEach(function (name, i) {
    ss.setActiveSheet(ss.getSheetByName(name));
    ss.moveActiveSheet(i + 1);
  });

  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('TOKEN')) {
    props.setProperty('TOKEN', Utilities.getUuid().replace(/-/g, ''));
  }
  console.log('書き込み先: ' + ss.getName() + ' ' + ss.getUrl());
  console.log('TOKEN = ' + props.getProperty('TOKEN') + '  ← 親機の [upload] token に設定');

  // 時間主導トリガー: 途絶の見張り(10 分)、アメダス(1 時間)、アメダスの欠けを etrn で埋める(毎朝 4 時台)、
  // 10 分の表(30 分)、ファイルへの書き出し(毎晩 3 時台)
  const TRIGGERS = ['checkStale', 'fetchAmedas', 'backfillAmedas', 'buildView', 'exportArchive'];
  ScriptApp.getProjectTriggers()
    .filter(function (t) { return TRIGGERS.indexOf(t.getHandlerFunction()) >= 0; })
    .forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('checkStale').timeBased().everyMinutes(10).create();
  ScriptApp.newTrigger('fetchAmedas').timeBased().everyHours(1).create();
  ScriptApp.newTrigger('backfillAmedas').timeBased().everyDays(1).atHour(4).create();
  ScriptApp.newTrigger('buildView').timeBased().everyMinutes(30).create();
  ScriptApp.newTrigger('exportArchive').timeBased().everyDays(1).atHour(3).create();
  console.log('トリガーを設定しました: ' + TRIGGERS.join(', '));
}

/** 「説明」シート: 列と status の意味。setup() のたびに書き直す。 */
function writeHelp_(ss) {
  const sh = ss.getSheetByName(SHEET_HELP) || ss.insertSheet(SHEET_HELP);
  const rows = [
    ['シート / 列', '意味'],
    ['data_YYYY-MM', '計測。1ノード1サイクル1行。記録時刻(JST)の年月で分かれる'],
    ['health_YYYY-MM', '親機の状態。1サイクル1行'],
    ['最新', 'ノードごとの最新状態、最後に OK だった時刻と距離、連続失敗回数'],
    ['親機', '親機ごとに 1 列。最新のハートビート。40 分途絶えるとメール通知'],
    ['分担', 'ノードごとの担当親機。親機はここで自分の担当になっているノードだけを測る。担当親機の列は手で書き換えてよい。' +
      '親機が 30 分途絶えると、その親機の担当(親機の地点のノードを除く)を動いている親機へ自動で移す。戻すのは手動'],
    ['ノード', 'ノードの台帳。地点の名前、温度の元(温度補正に使う気温: 親機の ID / amedas / 空 = 気温のある親機、無ければアメダス)、' +
      '表示(0 でグラフに出さない)、センサの高さ。手で書き換えてよい'],
    ['イベント', '電池交換・堰の操作・センサの付け直し・研究室で動かしていた期間など。開始・終了・種類・対象(ノードや親機)・内容。解析で期間を除く・分けるのに使う'],
    ['amedas_YYYY-MM', '気象庁のアメダス(三島)の 10 分値。1 時間ごとに取る(bosai)。欠けた日は毎朝 backfillAmedas() が埋める(etrn)。時刻は 10 分の区間の終わり'],
    ['view_YYYY-MM', '10 分の表(自動で作る。手で書き換えない)。1 行 = 10 分。ノードごとの 20℃換算の距離と温度補正した距離、補正に使った温度の元、' +
      '親機ごとの気温・雨量、アメダスの気温・雨量。30 分ごとに作り直す'],
    ['ファイル(正本)', '毎晩、月別シートと台帳を CSV にして Drive の tanbo_archive に書く(meas_ / health_ / amedas_ / view_ / nodes / events / columns)。' +
      '列名は親機のキー(対応は columns.csv)。データの正本はこのファイル'],
    ['', ''],
    ['Parent / 親機', 'その行を記録した親機(parent_id)'],
    ['Timestamp', '親機が応答を受けた時刻'],
    ['CycleTime', '計測サイクルの予定時刻(全ノード共通。ノード間の比較はこちらで)'],
    ['Dist20_cm', '20℃(音速 343.4 m/s)固定の名目距離。温度補正は EchoMed_us から後処理で'],
    ['EchoMed_us / Min / Max', '有効エコー時間(往復 µs)の中央値・最小・最大。距離[cm] = us × c[m/s] / 20000'],
    ['Valid / Tries', '1回の要求でのバースト測定の有効回数 / 試行回数'],
    ['TxStatus', 'XBee の配送ステータス(10進)。0 = 成功、36 (0x24) = 宛先が見つからない(電源断・未参加)、33 (0x21) = 経路上で ACK なし など'],
    ['UploadErr', '送信エラー。NET = 回線、TIMEOUT = 時間切れ、HTTP = 4xx/5xx、RESP = JSON でない応答、GAS = 受理されず、ERR = その他'],
    ['ClockSynced', '記録時に親機の時計が NTP 同期済みだったか(1/0)'],
    ['ParentRowId', '親機 DB の行 ID(重複排除用)'],
    ['Tries', 'そのサイクルで送った REQ の回数(TIMEOUT / TX_FAIL のときの送り直しを含む)'],
    ['TxRetries', '最後の REQ の配送で XBee が送信をやり直した回数(行きの電波の苦労)'],
    ['RSSI_up_dBm', '帰り(子機 → 親機)の電波の強さ。応答を受けた直後の親機の XBee の DB。中継があれば最後の 1 区間'],
    ['RSSI_down_dBm', '行き(親機 → 子機)の電波の強さ。子機の XBee の DB をリモート AT で読んだ値。読めなければ空'],
    ['Rain_tips / Rain_mm', '(health_)前の行からこの行までの雨量計の転倒回数と雨量。雨の強さ = Rain_mm / RainWindow_s。雨量計が使えなかった区間は空'],
    ['RainWindow_s', '(health_)雨を数えた区間の長さ(秒)。周期の切り替えや起動の直後は 600 と限らない'],
    ['RainTotal_tips', '(health_)親機の起動からの転倒回数の累計。BootId が変わると 0 から'],
    ['Air_C / Box_C', '(health_)気温と箱の中の温度(DS18B20)。超音波の温度補正に使う。読めなければ空'],
    ['dist_n<ノード>', '(view_)温度補正した距離。20℃換算の距離 × (331.3 + 0.606 T) / 343.4。T は tsrc_n<ノード> の元の気温' +
      '(親機の ID = その親機の気温、amedas = アメダス、amedas_interp = アメダスの欠けを前後 60 分以内から補った値)'],
    ['Prec10m_mm / Sun10m_min', '(amedas_)10 分間の雨量と日照時間。QC は気象庁の品質の印(空 = 正常)'],
    ['', ''],
    ['OK', '正常'],
    ['NO_ECHO', '子機は応答したが有効エコーが 0 回(水面が測定範囲外、管内の障害物など)'],
    ['OK_V1 / NO_DATA', '旧ファームの子機からの応答'],
    ['TX_FAIL', '子機まで届かなかった(電源断、電波、XBee の不調)'],
    ['TIMEOUT', '子機には届いたが応答なし'],
    ['BAD_REPLY', '解析できない応答(Raw に原文)'],
    ['RADIO_ERR', '親機の XBee が使えない'],
    ['PORT_ERR', '親機の地点のセンサ(USB の ESP32、または GPIO 直結の HC-SR04)が使えない'],
  ];
  sh.clear();
  sh.getRange(1, 1, rows.length, 2).setValues(rows);
  sh.getRange(1, 1, 1, 2).setFontWeight('bold');
  sh.setFrozenRows(1);
}
