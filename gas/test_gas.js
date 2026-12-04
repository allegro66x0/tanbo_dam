// Code.gs を Node 上の簡易 Apps Script モックで検証する。 node gas/test_gas.js
'use strict';
const fs = require('fs');
const vm = require('vm');
const assert = require('assert');

function makeEnv() {
  const props = {};
  const mails = [];
  const sheets = {};
  let tz = 'America/New_York';

  class Range {
    constructor(sh, r, c, nr, nc) { Object.assign(this, { sh, r, c, nr, nc }); }
    setValues(v) {
      assert.strictEqual(v.length, this.nr, 'row count');
      v.forEach((row, i) => {
        assert.strictEqual(row.length, this.nc, 'col count');
        if (this.r + i > this.sh.maxRows) throw new Error('outside the dimensions of the sheet');
        this.sh.data[this.r + i - 1] = this.sh.data[this.r + i - 1] || [];
        row.forEach((x, j) => {
          const auto = typeof x === 'string' && /^\d{1,2}\/\d{1,2}$/.test(x) && this.sh.fmtOf(this.r + i, this.c + j) !== '@';
          this.sh.data[this.r + i - 1][this.c + j - 1] = auto
            ? new Date(Date.UTC(2026, Number(x.split('/')[0]) - 1, Number(x.split('/')[1])) - 9 * 3600000) : x;
        });
      });
      return this;
    }
    getValues() {
      const out = [];
      for (let i = 0; i < this.nr; i++) {
        const row = this.sh.data[this.r + i - 1] || [];
        out.push(Array.from({ length: this.nc }, (_, j) => {
          const x = row[this.c + j - 1] ?? '';
          const fmt = this.sh.fmtOf(this.r + i, this.c + j) || '';
          // シリアル値 → スプレッドシートのタイムゾーン(JST)の 0 時の Date
          return (typeof x === 'number' && fmt.includes('yyyy'))
            ? new Date(Date.UTC(1899, 11, 30) + x * 86400000 - 9 * 3600000) : x;
        }));
      }
      return out;
    }
    setNumberFormat(f) {
      const whole = this.r === 1 && this.nr >= this.sh.maxRows;   // 'A:B' のような列全体
      for (let j = 0; j < this.nc; j++) {
        if (whole) this.sh.fmt[this.c + j] = f;
        else for (let i = 0; i < this.nr; i++) this.sh.cfmt[(this.r + i) + ':' + (this.c + j)] = f;
      }
      return this;
    }
    setFontWeight() { return this; }
    clearFormat() {
      for (let j = 0; j < this.nc; j++) {
        delete this.sh.fmt[this.c + j];
        for (let i = 0; i < this.nr; i++) delete this.sh.cfmt[(this.r + i) + ':' + (this.c + j)];
      }
      return this;
    }
    clearContent() {
      for (let i = 0; i < this.nr; i++) {
        const row = this.sh.data[this.r + i - 1];
        if (row) for (let j = 0; j < this.nc; j++) row[this.c + j - 1] = '';
      }
      while (this.sh.data.length && this.sh.data[this.sh.data.length - 1].every((x) => x === '')) this.sh.data.pop();
      return this;
    }
  }
  class Sheet {
    constructor(name) { this.name = name; this.data = []; this.maxRows = 1000; this.fmt = {}; this.cfmt = {}; }
    fmtOf(r, c) { const k = r + ':' + c; return k in this.cfmt ? this.cfmt[k] : this.fmt[c]; }
    getName() { return this.name; }
    clear() { this.data = []; }
    getRange(r, c, nr, nc) {
      if (typeof r === 'string') {   // 'A:B'(列全体)や 'B3:Z30'
        const m = r.match(/^([A-Z])(\d*):([A-Z])(\d*)$/);
        const c1 = m[1].charCodeAt(0) - 64;
        const nc2 = m[3].charCodeAt(0) - 64 - c1 + 1;
        if (!m[2]) return new Range(this, 1, c1, this.maxRows, nc2);
        return new Range(this, Number(m[2]), c1, Number(m[4]) - Number(m[2]) + 1, nc2);
      }
      return new Range(this, r, c, nr || 1, nc || 1);
    }
    getLastRow() { return this.data.length; }
    getLastColumn() { return this.data.reduce((m, r) => Math.max(m, (r || []).length), 0); }
    getMaxRows() { return this.maxRows; }
    insertRowsAfter(_, n) { this.maxRows += n; }
    setFrozenRows() {}
  }
  const triggers = [];
  const fetched = [];
  const drive = { files: {}, folder: null };
  const driveFolder = {
    getId: () => 'FOLDER1',
    getFilesByName: (n) => {
      let done = !(n in drive.files);
      return { hasNext: () => !done, next: () => { done = true; return { setContent: (t) => { drive.files[n] = t; } }; } };
    },
    createFile: (n, t) => { drive.files[n] = t; },
  };
  const order = ['シート1'];
  sheets['シート1'] = new Sheet('シート1');
  const opened = [];
  let active = null;
  const ss = {
    getName: () => 'tambo_data2',
    getSheets: () => order.map((n) => sheets[n]),
    deleteSheet: (sh) => { delete sheets[sh.name]; order.splice(order.indexOf(sh.name), 1); },
    setActiveSheet: (sh) => { active = sh; },
    moveActiveSheet: (pos) => { order.splice(order.indexOf(active.name), 1); order.splice(pos - 1, 0, active.name); },
    getSheetByName: (n) => sheets[n] || null,
    insertSheet: (n) => { order.push(n); return (sheets[n] = new Sheet(n)); },
    setSpreadsheetTimeZone: (t) => { tz = t; },
    getUrl: () => 'https://example/ss',
  };
  const ctx = {
    console,
    SpreadsheetApp: { openById: (id) => { opened.push(id); return ss; } },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (k in props ? props[k] : null),
        setProperty: (k, v) => { props[k] = String(v); },
        getProperties: () => ({ ...props }),
      }),
    },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
    ContentService: {
      MimeType: { JSON: 'json' },
      createTextOutput: (s) => ({ body: s, setMimeType() { return this; } }),
    },
    Utilities: {
      formatDate: (d, zone, fmt) => {
        const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
          timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
          hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
        }).formatToParts(d).map((x) => [x.type, x.value]));
        if (fmt === 'M/d') return Number(p.month) + '/' + Number(p.day);
        return fmt.replace('yyyy', p.year).replace('MM', p.month).replace('dd', p.day)
          .replace('HH', p.hour).replace('mm', p.minute).replace('ss', p.second);
      },
      getUuid: () => '11111111-2222-3333-4444-555555555555',
    },
    MailApp: { sendEmail: (to, subj) => mails.push([to, subj]) },
    Session: {
      getEffectiveUser: () => ({ getEmail: () => 'me@example.com' }),
      getActiveUser: () => ({ getEmail: () => env.activeUser }),
    },
    HtmlService: {
      createHtmlOutputFromFile: (f) => ({
        file: f, setTitle() { return this; }, addMetaTag() { return this; },
      }),
    },
    ScriptApp: {
      getProjectTriggers: () => triggers.map((t) => ({ getHandlerFunction: () => t.fn })),
      deleteTrigger: (t) => { const i = triggers.findIndex((x) => x.fn === t.getHandlerFunction()); if (i >= 0) triggers.splice(i, 1); },
      newTrigger: (fn) => {
        const t = { fn };
        return {
          timeBased() { return this; }, everyMinutes(n) { t.every = n + 'm'; return this; },
          everyHours(n) { t.every = n + 'h'; return this; }, everyDays(n) { t.every = n + 'd'; return this; },
          atHour(h) { t.at = h; return this; }, create() { triggers.push(t); },
        };
      },
    },
    UrlFetchApp: {
      fetchAll: (reqs) => reqs.map((r) => {
        fetched.push(r.url);
        const hit = env.web(r.url);
        return { getResponseCode: () => (hit === null ? 404 : 200), getContentText: () => hit || '' };
      }),
    },
    DriveApp: {
      createFolder: (name) => { drive.folder = name; return driveFolder; },
      getFolderById: () => driveFolder,
    },
    Date, JSON, Math, Number, String, Array, Object,
  };
  const env = { ctx, props, sheets, mails, order, opened, getTz: () => tz, activeUser: '', triggers, fetched, drive, web: () => null };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(__dirname + '/Code.gs', 'utf8'), ctx);
  return env;
}

function post(env, body) {
  const out = env.ctx.doPost({ postData: { contents: JSON.stringify(body) } });
  return JSON.parse(out.body);
}

const payloads = JSON.parse(fs.readFileSync(__dirname + '/test_payloads.json', 'utf8'));
const env = makeEnv();
env.ctx.setup();
assert.strictEqual(env.getTz(), 'Asia/Tokyo');
assert.deepStrictEqual(env.order, ['最新', '親機', '分担', 'ノード', 'イベント', '説明']);  // 空のシート1は削除
assert.strictEqual(env.opened[0], '1UDnr3DmX6d8fwvJzFMTeNSNxzkm9DyW7RCXji2xLfSQ');
assert.ok(env.sheets['説明'].data.length > 10);
env.ctx.setup();                                                      // 2回目も安全
assert.deepStrictEqual(env.order, ['最新', '親機', '分担', 'ノード', 'イベント', '説明']);
const token = env.props.TOKEN;
assert.ok(token && token.length === 32);

// 認証と入力検証
assert.deepStrictEqual(post(env, { ...payloads[0], token: 'x' }), { ok: false, error: 'bad token' });
assert.strictEqual(post(env, { ...payloads[0], token, kind: 'z' }).error, 'bad kind');
assert.strictEqual(post(env, { ...payloads[0], token, db_uuid: '../x' }).error, 'bad db_uuid');
assert.strictEqual(JSON.parse(env.ctx.doPost({ postData: { contents: '{' } }).body).error, 'invalid JSON');

// 実際の親機 payload(health → measurements)
for (const p of payloads) {
  const r = post(env, { ...p, token });
  assert.ok(r.ok, JSON.stringify(r));
  assert.strictEqual(r.added, p.rows.length);
  assert.strictEqual(r.hwm, p.rows[p.rows.length - 1].id);
}
const meas = payloads.find((p) => p.kind === 'm');
const month = env.ctx.Utilities.formatDate(new Date(meas.rows[0].ts * 1000), 'Asia/Tokyo', 'yyyy-MM');
const data = env.sheets['data_' + month];
assert.ok(data, 'monthly data sheet');
assert.strictEqual(data.getLastRow(), 1 + meas.rows.length);
assert.deepStrictEqual(data.data[0].slice(0, 5), ['Timestamp', 'CycleTime', 'Node', 'Status', 'Dist20_cm']);
const row1 = data.data[1];
assert.ok(row1[0] instanceof Date);
assert.strictEqual(row1[2], 0);
assert.strictEqual(row1[3], 'OK');
assert.strictEqual(row1[4], 60.1);
assert.strictEqual(row1[16], 1);
assert.strictEqual(row1[18], 'parent-1');                          // 記録した親機

// 再送(同じ行)は追加されない
const again = post(env, { ...meas, token });
assert.deepStrictEqual([again.ok, again.added], [true, 0]);
assert.strictEqual(data.getLastRow(), 1 + meas.rows.length);

// 一部だけ新しい行を含む再送
const extra = { ...meas.rows[0], id: meas.rows[meas.rows.length - 1].id + 1, status: 'TIMEOUT',
  dist_cm: null, med_us: null, n_ok: null, n_try: null };
const r2 = post(env, { ...meas, token, rows: meas.rows.concat([extra]) });
assert.deepStrictEqual([r2.added, r2.hwm], [1, extra.id]);

// 「最新」シート: ノード0は最新が TIMEOUT、最終OK距離は保持、連続失敗 1
const latest = env.sheets['最新'];
const n0 = latest.data.find((r) => r[0] === 0);
assert.strictEqual(n0[2], 'TIMEOUT');
assert.strictEqual(n0[7], 60.1);
assert.strictEqual(n0[8], 1);
const n2 = latest.data.find((r) => r[0] === 2);
assert.strictEqual(n2[2], 'TX_FAIL');
assert.strictEqual(n2[8], 2);       // 2サイクル連続失敗
assert.strictEqual(n2[6], '');      // 一度も OK なし
// ノード順に並ぶ
assert.deepStrictEqual(latest.data.slice(1).map((r) => r[0]), [0, 1, 2, 3, 4, 5]);

// 別 DB(親機の SD を作り直した場合)は id が 1 からでも受け付ける
const r3 = post(env, { ...meas, token, db_uuid: 'abcdef0123456789' });
assert.strictEqual(r3.added, meas.rows.length);

// 月またぎ: 2行が別シートへ
const t1 = Date.UTC(2026, 9, 31, 14, 59, 0) / 1000;   // JST 10/31 23:59
const t2 = t1 + 120;                                   // JST 11/01 00:01
const r4 = post(env, { ...meas, token, db_uuid: 'feedfeedfeed', rows: [
  { ...meas.rows[0], id: 1, ts: t1 }, { ...meas.rows[0], id: 2, ts: t2 }] });
assert.strictEqual(r4.added, 2);
assert.ok(env.sheets['data_2026-10'] && env.sheets['data_2026-11']);

// 行数が足りなくなったら拡張する
const big = [];
for (let i = 1; i <= 1200; i++) big.push({ ...meas.rows[0], id: i, ts: t2 + i });
const r5 = post(env, { ...meas, token, db_uuid: 'b16b16b16b16', rows: big });
assert.strictEqual(r5.added, 1200);
assert.ok(env.sheets['data_2026-11'].getMaxRows() >= 1202);

// 親機シートとアラート
const health = payloads.find((p) => p.kind === 'h');
const parent = env.sheets['親機'];
assert.strictEqual(parent.data[1][0], '最終ハートビート');
env.props['hb_parent-1'] = String(Date.now() / 1000 - 3600);
env.ctx.checkStale();
env.ctx.checkStale();
assert.strictEqual(env.mails.length, 1);
assert.ok(env.mails[0][1].includes('途絶'));
post(env, { ...health, token, rows: [{ ...health.rows[0], id: 99, ts: Date.now() / 1000 }] });
env.ctx.checkStale();
assert.strictEqual(env.mails.length, 2);
assert.ok(env.mails[1][1].includes('復旧'));

assert.strictEqual(JSON.parse(env.ctx.doGet().body).ok, true);
// 月別シートは説明シートの後ろに並ぶ
assert.deepStrictEqual(env.order.slice(0, 6), ['最新', '親機', '分担', 'ノード', 'イベント', '説明']);
// SPREADSHEET_ID プロパティで書き込み先を上書きできる
env.props.SPREADSHEET_ID = 'other';
post(env, { ...health, token, rows: [{ ...health.rows[0], id: 100, ts: Date.now() / 1000 }] });
assert.strictEqual(env.opened[env.opened.length - 1], 'other');

// ---------------------------------------------------------------- 分担表(親機 2 台)
{
  const e = makeEnv();
  e.ctx.setup();
  const tok = e.props.TOKEN;
  const assignSh = e.sheets['分担'];
  assert.deepStrictEqual(assignSh.data.slice(1).map((r) => [r[0], r[1]]),
    [[0, ''], [2, 'parent-1'], [4, 'parent-1'], [10, 'parent-2'], [11, 'parent-1']]);
  const now = Date.now() / 1000;
  const hrow = (id, ts) => ({ ...health.rows[0], id, ts });
  // 応答には毎回分担表が入る
  const a1 = post(e, { ...health, token: tok, parent_id: 'parent-1', local_node: 11, db_uuid: 'aaaa0001', rows: [hrow(1, now)] });
  assert.deepStrictEqual(a1.assign, { 2: 'parent-1', 4: 'parent-1', 10: 'parent-2', 11: 'parent-1' });
  const a2 = post(e, { ...health, token: tok, parent_id: 'parent-2', local_node: 10, db_uuid: 'bbbb0001', rows: [hrow(1, now)] });
  assert.deepStrictEqual(a2.assign, a1.assign);
  assert.strictEqual(e.props.local_parent_1, undefined);
  assert.strictEqual(e.props['local_parent-1'], '11');
  assert.strictEqual(post(e, { ...health, token: tok, parent_id: 'bad id!', rows: [] }).error, 'bad parent_id');
  // 親機シートは親機ごとに 1 列
  const ps = e.sheets['親機'];
  assert.deepStrictEqual(ps.data[0].slice(0, 3), ['項目', 'parent-1', 'parent-2']);
  assert.ok(ps.data[1][1] instanceof Date && ps.data[1][2] instanceof Date);
  // 手で書き換えた分担はそのまま返る
  assignSh.data[2][1] = 'parent-2';
  assert.strictEqual(post(e, { ...health, token: tok, parent_id: 'parent-2', db_uuid: 'bbbb0001', rows: [] }).assign['2'], 'parent-2');
  assignSh.data[2][1] = 'parent-1';

  // parent-1 が 60 分途絶 → 地点(11)以外の担当を parent-2 へ。メール 1 通(移した)+ 途絶 1 通
  e.props['hb_parent-1'] = String(now - 3600);
  e.ctx.checkStale();
  assert.deepStrictEqual(assignSh.data.slice(1).map((r) => [r[0], r[1]]),
    [[0, ''], [2, 'parent-2'], [4, 'parent-2'], [10, 'parent-2'], [11, 'parent-1']]);   // 担当が空の行は動かさない
  assert.ok(String(assignSh.data[2][3]).startsWith('自動: parent-1 途絶'));
  assert.ok(e.mails.some((m) => m[1].includes('parent-1 の担当を parent-2 に移しました')));
  assert.ok(e.mails.some((m) => m[1].includes('parent-1 からの送信が途絶えています')));
  const nMails = e.mails.length;
  e.ctx.checkStale();                                    // 2 回目は何もしない
  assert.strictEqual(e.mails.length, nMails);
  // parent-1 が戻っても、担当は自動では戻らない
  post(e, { ...health, token: tok, parent_id: 'parent-1', db_uuid: 'aaaa0001', rows: [hrow(2, Date.now() / 1000)] });
  e.ctx.checkStale();
  assert.strictEqual(assignSh.data[2][1], 'parent-2');
  assert.ok(e.mails[e.mails.length - 1][1].includes('parent-1 からの送信が復旧しました'));
  assert.strictEqual(e.props['failover_parent-1'], '0');

  // 動いている親機がいなければ移さない
  const f = makeEnv();
  f.ctx.setup();
  f.props['hb_parent-1'] = String(now - 3600);
  f.ctx.checkStale();
  assert.strictEqual(f.sheets['分担'].data[2][1], 'parent-1');

  // 列を足す前に作った月別シートには、見出しだけ足す
  const g = makeEnv();
  g.ctx.setup();
  const month2 = g.ctx.Utilities.formatDate(new Date(meas.rows[0].ts * 1000), 'Asia/Tokyo', 'yyyy-MM');
  const old = g.ctx.SpreadsheetApp.openById('x').insertSheet('data_' + month2);
  old.data.push(['Timestamp', 'CycleTime', 'Node', 'Status', 'Dist20_cm', 'EchoMed_us', 'EchoMin_us',
    'EchoMax_us', 'Valid', 'Tries', 'Seq', 'TxStatus', 'RTT_ms', 'ChildUptime_s', 'FW',
    'ClockSynced', 'ParentRowId', 'Raw']);
  old.data.push(['x']);
  post(g, { ...meas, token: g.props.TOKEN });
  assert.strictEqual(old.data[0][18], 'Parent');
  assert.strictEqual(old.data[1][0], 'x');
  assert.strictEqual(old.data[2][18], 'parent-1');
  // 旧形式の親機シート(項目 / 値)は parent-1 の列として引き継ぐ
  const ps2 = g.sheets['親機'];
  ps2.data[0] = ['項目', '値'];
  post(g, { ...health, token: g.props.TOKEN, parent_id: 'parent-2', db_uuid: 'cccc0001', rows: [hrow(1, now)] });
  assert.deepStrictEqual(ps2.data[0].slice(0, 3), ['項目', 'parent-1', 'parent-2']);
}

// ---------------------------------------------------------------- Node 列に日時の書式が付いていた旧シート(v2.1 の不具合)
{
  const e = makeEnv();
  e.ctx.setup();
  const tok = e.props.TOKEN;
  const lt = e.sheets['最新'];
  const as = e.sheets['分担'];
  assert.strictEqual(lt.fmt[1], '0');                    // 新しく作るシートの Node 列は数値の書式
  assert.strictEqual(as.fmt[1], '0');
  // 旧版の状態を作る: Node 列が日時の書式で、ノード 2 の行が 2 つある
  lt.fmt[1] = 'yyyy-mm-dd hh:mm:ss';
  as.fmt[1] = 'yyyy-mm-dd hh:mm:ss';
  lt.data.push([2, 'x', 'TX_FAIL', '', '', '', '', '', 3, '', ''], [2, 'y', 'TX_FAIL', '', '', '', '', '', 5, '', '']);
  // 日付で読めても分担表のノード番号は正しい
  const res = post(e, { ...meas, token: tok, rows: [{ ...meas.rows[0], id: 1, node: 2, status: 'TX_FAIL' }] });
  assert.deepStrictEqual(res.assign, { 2: 'parent-1', 4: 'parent-1', 10: 'parent-2', 11: 'parent-1' });
  // 「最新」は 1 ノード 1 行にまとまり、連続失敗は最後の行(5)から続く
  const rows2 = lt.data.slice(1).filter((r) => r.some((x) => x !== ''));
  assert.strictEqual(rows2.length, 1);
  assert.strictEqual(rows2[0][0], 2);
  assert.strictEqual(rows2[0][8], 6);
  // setup をもう一度走らせると書式が直る
  e.ctx.setup();
  assert.strictEqual(lt.fmt[1], '0');
  assert.strictEqual(as.fmt[1], '0');
  // 途絶時の移動も、日付で読めた Node 列のまま正しく動く
  as.fmt[1] = 'yyyy-mm-dd hh:mm:ss';
  const now2 = Date.now() / 1000;
  e.props['hb_parent-1'] = String(now2 - 3600);
  e.props['hb_parent-2'] = String(now2);
  e.props['local_parent-1'] = '11';
  e.ctx.checkStale();
  as.fmt[1] = '0';
  assert.deepStrictEqual(as.data.slice(1).map((r) => [r[0], r[1]]),
    [[0, ''], [2, 'parent-2'], [4, 'parent-2'], [10, 'parent-2'], [11, 'parent-1']]);
}

// ---------------------------------------------------------------- 日時でない列の書式(v2.2.2)
{
  const e = makeEnv();
  e.ctx.setup();
  const tok = e.props.TOKEN;
  post(e, { ...health, token: tok });
  post(e, { ...meas, token: tok });
  const lt = e.sheets['最新'];
  const okRow = lt.data.slice(1).find((r) => r[2] === 'OK');
  assert.strictEqual(typeof okRow[5], 'string');           // "7/7" が日付にならない
  assert.ok(/^\d+\/\d+$/.test(okRow[5]));
  const hmonth = e.ctx.Utilities.formatDate(new Date(health.rows[0].ts * 1000), 'Asia/Tokyo', 'yyyy-MM');
  const hs = e.sheets['health_' + hmonth];
  assert.ok(!String(hs.fmt[2] || '').includes('yyyy'));    // health_ の Interval_s は日時の書式にしない
  assert.ok(String(hs.fmt[1]).includes('yyyy'));
  const dmonth = e.ctx.Utilities.formatDate(new Date(meas.rows[0].ts * 1000), 'Asia/Tokyo', 'yyyy-MM');
  assert.ok(String(e.sheets['data_' + dmonth].fmt[2]).includes('yyyy'));   // data_ の CycleTime は日時
  // 旧版の状態: 日付になってしまった Valid/Tries、日時の書式の health_ B 列・親機シートの値の列 → setup と次の書き込みで直る
  okRow[5] = new Date(Date.UTC(2026, 6, 7) - 9 * 3600000);
  lt.fmt[6] = 'yyyy/mm/dd';
  hs.fmt[2] = 'yyyy-mm-dd hh:mm:ss';
  e.sheets['親機'].fmt[2] = 'yyyy-mm-dd hh:mm:ss';
  e.ctx.setup();
  assert.strictEqual(hs.fmt[2], '0');
  assert.strictEqual(e.sheets['親機'].fmtOf(5, 2), '@');           // 周期_s など
  assert.ok(String(e.sheets['親機'].fmtOf(2, 2)).includes('yyyy'));  // 最終ハートビート
  // 親機シートの "1/12"(前回サイクル OK/全体)が日付にならない
  e.sheets['親機'].cfmt = {};   // setup で付けた書式がなくても、書き込むときに付ける
  post(e, { ...health, token: tok, rows: [{ ...health.rows[0], id: 50, ts: Date.now() / 1000, n_ok: 1, n_nodes: 12 }] });
  const okAll = e.sheets['親機'].data.find((r) => r[0] === '前回サイクル OK/全体');
  assert.strictEqual(okAll[1], '1/12');
  assert.strictEqual(lt.fmt[6], '@');
  post(e, { ...meas, token: tok, rows: [{ ...meas.rows[0], id: 999, node: 99, status: 'TIMEOUT' }] });
  const fixed = lt.data.slice(1).find((r) => r[0] === okRow[0]);
  assert.strictEqual(fixed[5], '7/7');
}

// ---------------------------------------------------------------- 既存の分担シートには、無いノードの行だけ足す
{
  const e = makeEnv();
  e.ctx.setup();
  const as = e.sheets['分担'];
  as.data = as.data.filter((r) => r[0] !== 0);          // node 0 を足す前の版で作ったシート
  as.data[1][1] = 'parent-2';                           // 手で書き換えた担当
  e.ctx.setup();
  assert.deepStrictEqual(as.data.slice(1).map((r) => [r[0], r[1]]),
    [[2, 'parent-2'], [4, 'parent-1'], [10, 'parent-2'], [11, 'parent-1'], [0, '']]);
  e.ctx.setup();                                        // 何度実行しても増えない
  assert.strictEqual(as.data.length, 6);
}

// ---------------------------------------------------------------- 表示用の画面(持ち主だけ)
{
  const e = makeEnv();
  e.ctx.setup();
  const tok = e.props.TOKEN;
  const now = Date.now() / 1000;
  post(e, { ...health, token: tok, parent_id: 'parent-1', local_node: 11, db_uuid: 'aaaa0001',
    rows: [{ ...health.rows[0], id: 1, ts: now }] });
  post(e, { ...health, token: tok, parent_id: 'parent-2', local_node: 10, db_uuid: 'bbbb0001',
    rows: [{ ...health.rows[0], id: 1, ts: now }] });
  post(e, { ...meas, token: tok });

  // 匿名(「アクセス: 全員」のデプロイ)には今までどおり JSON、画面の関数は使えない
  assert.strictEqual(JSON.parse(e.ctx.doGet().body).ok, true);
  assert.throws(() => e.ctx.dashData(), /持ち主/);
  assert.throws(() => e.ctx.dashSetAssign(2, 'parent-2', ''), /持ち主/);
  e.activeUser = 'other@example.com';
  assert.throws(() => e.ctx.dashData(), /持ち主/);

  // 持ち主には画面
  e.activeUser = 'me@example.com';
  assert.strictEqual(e.ctx.doGet().file, 'Dashboard');
  const raw = e.ctx.dashData();
  // google.script.run は Date を渡せない → どこにも Date が入っていない(vm の Date も見分けるため toString で判定)
  const hasDate = (x) => Object.prototype.toString.call(x) === '[object Date]' ||
    (x !== null && typeof x === 'object' && Object.values(x).some(hasDate));
  assert.ok(!hasDate(raw));
  const plain = (x) => JSON.parse(JSON.stringify(x));   // google.script.run と同じく JSON を通す
  const d = plain(raw);
  assert.deepStrictEqual(d.nodes.map((n) => n.node), [0, 1, 2, 3, 4, 5]);
  const dn0 = d.nodes.find((n) => n.node === 0);
  assert.strictEqual(dn0.status, 'OK');
  assert.strictEqual(dn0.dist, 60.1);
  assert.ok(typeof dn0.ts === 'number' && /^\d+\/\d+$/.test(dn0.valid));
  assert.deepStrictEqual(Object.keys(d.parents).sort(), ['parent-1', 'parent-2']);
  assert.strictEqual(d.parents['parent-1'].localNode, 11);
  assert.ok(Math.abs(d.parents['parent-2'].hb - now * 1000) < 2000);
  assert.ok(typeof d.parents['parent-1'].items['最終ハートビート'] === 'number');
  // v2.2.1 までに作った親機の列: 日時の書式で "2/3" や数値が日付で読める → 元の値に戻して渡す
  {
    const ps = e.sheets['親機'];
    const row = (label) => ps.data.find((r) => r[0] === label);
    const saved = [row('前回サイクル OK/全体')[1], row('CPU温度_C')[1]];
    row('前回サイクル OK/全体')[1] = new Date(Date.UTC(2026, 1, 3) - 9 * 3600000);           // 2/3
    row('CPU温度_C')[1] = new Date(Date.UTC(1900, 1, 9, 21, 36) - 9 * 3600000);              // シリアル値 41.9
    const it = plain(e.ctx.dashData()).parents['parent-1'].items;
    assert.strictEqual(it['前回サイクル OK/全体'], '2/3');
    assert.strictEqual(it['CPU温度_C'], 41.9);
    row('前回サイクル OK/全体')[1] = saved[0];
    row('CPU温度_C')[1] = saved[1];
  }
  assert.deepStrictEqual(d.assign.map((a) => [a.node, a.parent]),
    [[0, ''], [2, 'parent-1'], [4, 'parent-1'], [10, 'parent-2'], [11, 'parent-1']]);

  // 分担を変える: 既存の行は書き換え、無いノードは末尾に足す。空欄は「測らない」
  const as = e.sheets['分担'];
  e.ctx.dashSetAssign(2, 'parent-2', 'par2 の設置');
  const r2 = as.data.find((r) => r[0] === 2);
  assert.strictEqual(r2[1], 'parent-2');
  assert.ok(r2[2] instanceof Date);
  assert.strictEqual(r2[3], '手動(画面): par2 の設置');
  const d2 = plain(e.ctx.dashSetAssign(3, 'parent-1', ''));
  assert.deepStrictEqual(plain(as.data[as.data.length - 1].slice(0, 2)), [3, 'parent-1']);
  assert.ok(d2.assign.some((a) => a.node === 3 && a.parent === 'parent-1'));
  e.ctx.dashSetAssign(4, '', '');
  assert.strictEqual(as.data.find((r) => r[0] === 4)[1], '');
  assert.strictEqual(as.data.length, 7);                 // 2・4 は書き換え、3 だけ増えた
  // 親機が受け取る分担表にも反映される(空欄の 4 は入らない)
  assert.deepStrictEqual(post(e, { ...health, token: tok, db_uuid: 'aaaa0001', rows: [] }).assign,
    { 2: 'parent-2', 3: 'parent-1', 10: 'parent-2', 11: 'parent-1' });
  assert.throws(() => e.ctx.dashSetAssign(2, 'bad id!', ''), /親機 ID/);
  assert.throws(() => e.ctx.dashSetAssign(-1, 'parent-1', ''), /ノード番号/);
  assert.throws(() => e.ctx.dashSetAssign('x', 'parent-1', ''), /ノード番号/);

  // 親機の操作画面へのリンク: スクリプトプロパティに置く。URL が空の親機は消す
  const d3 = plain(e.ctx.dashSetLinks({ 'parent-1': { name: 'p3', url: 'http://parent-1.example:8080/' },
    'parent-2': { name: 'par2', url: '' } }));
  assert.deepStrictEqual(d3.links, { 'parent-1': { name: 'p3', url: 'http://parent-1.example:8080/' } });
  assert.deepStrictEqual(JSON.parse(e.props.PARENT_LINKS), d3.links);
  assert.throws(() => e.ctx.dashSetLinks({ 'parent-1': { name: 'x', url: 'javascript:alert(1)' } }), /URL/);
  assert.throws(() => e.ctx.dashSetLinks({ 'bad id!': { name: 'x', url: 'http://a/' } }), /親機 ID/);
  e.props.PARENT_LINKS = '{broken';
  assert.deepStrictEqual(plain(e.ctx.dashData().links), {});
}
// ---------------------------------------------------------------- 電波の記録(v2.4.0)
{
  const e = makeEnv();
  e.ctx.setup();
  const tok = e.props.TOKEN;
  const r0 = { ...meas.rows[0], id: 1, node: 1, tries: 2, tx_retries: 1, rssi_up: -71, rssi_down: -68 };
  const r1 = { ...meas.rows[0], id: 2, node: 2 };   // 列を足す前の親機(電波の項目なし)
  assert.ok(post(e, { ...meas, token: tok, db_uuid: 'dddd0001', rows: [r0, r1] }).ok);
  const month3 = e.ctx.Utilities.formatDate(new Date(r0.ts * 1000), 'Asia/Tokyo', 'yyyy-MM');
  const ds = e.sheets['data_' + month3];
  assert.deepStrictEqual(ds.data[0].slice(19), ['Tries', 'TxRetries', 'RSSI_up_dBm', 'RSSI_down_dBm']);
  const row1 = ds.data.find((r) => r[2] === 1);
  assert.deepStrictEqual(row1.slice(18), ['parent-1', 2, 1, -71, -68]);
  assert.deepStrictEqual(ds.data.find((r) => r[2] === 2).slice(19), ['', '', '', '']);
  const lt = e.sheets['最新'];
  assert.deepStrictEqual(lt.data[0].slice(11), ['RSSI_up_dBm', 'RSSI_down_dBm']);
  assert.deepStrictEqual(lt.data.find((r) => r[0] === 1).slice(11), [-71, -68]);
  // 画面: ノードに rssiUp / rssiDown(無ければ null)
  e.activeUser = 'me@example.com';
  const nodes = JSON.parse(JSON.stringify(e.ctx.dashData().nodes));
  assert.deepStrictEqual([nodes.find((n) => n.node === 1).rssiUp, nodes.find((n) => n.node === 1).rssiDown], [-71, -68]);
  assert.strictEqual(nodes.find((n) => n.node === 2).rssiUp, null);
  // 列を足す前に作った「最新」(11 列)にも、見出しと値が足される
  const g = makeEnv();
  g.ctx.setup();
  const lt2 = g.sheets['最新'];
  lt2.data[0] = lt2.data[0].slice(0, 11);
  post(g, { ...meas, token: g.props.TOKEN, db_uuid: 'eeee0001', rows: [r0] });
  assert.deepStrictEqual(lt2.data[0].slice(11), ['RSSI_up_dBm', 'RSSI_down_dBm']);
}
// ---------------------------------------------------------------- 雨量・気温(v2.5.0)
{
  const e = makeEnv();
  e.ctx.setup();
  const tok = e.props.TOKEN;
  const now = Date.now() / 1000;
  const h1 = { ...health.rows[0], id: 1, ts: now, rain_tips: 3, rain_mm: 0.8388, rain_window_s: 600.2,
    rain_total: 12, air_c: 14.5, box_c: null };
  const h2 = { ...health.rows[0], id: 2, ts: now + 1 };   // 列を足す前の親機(雨量計・温度計なし)
  assert.ok(post(e, { ...health, token: tok, db_uuid: 'ffff0001', rows: [h1, h2] }).ok);
  const hm = e.ctx.Utilities.formatDate(new Date(now * 1000), 'Asia/Tokyo', 'yyyy-MM');
  const hs = e.sheets['health_' + hm];
  assert.deepStrictEqual(hs.data[0].slice(21), ['Rain_tips', 'Rain_mm', 'RainWindow_s', 'RainTotal_tips', 'Air_C', 'Box_C']);
  assert.deepStrictEqual(hs.data[1].slice(20), ['parent-1', 3, 0.8388, 600.2, 12, 14.5, '']);
  assert.deepStrictEqual(hs.data[2].slice(21), ['', '', '', '', '', '']);
  // 「親機」シートは最後の行(h2)の値: 空
  const ps = e.sheets['親機'];
  const label = (k) => ps.data.find((r) => r[0] === k);
  assert.ok(label('気温_C') && label('雨量_mm(直近の区間)'));
  post(e, { ...health, token: tok, db_uuid: 'ffff0001', rows: [{ ...h1, id: 3, ts: now + 2 }] });
  assert.strictEqual(label('気温_C')[1], 14.5);
  assert.strictEqual(label('雨量_mm(直近の区間)')[1], 0.8388);
  // 列を足す前に作った health_ シート(21 列)にも見出しが足される
  const g = makeEnv();
  g.ctx.setup();
  post(g, { ...health, token: g.props.TOKEN, db_uuid: 'ffff0002', rows: [h2] });
  const gs = g.sheets['health_' + hm];
  gs.data[0] = gs.data[0].slice(0, 21);
  post(g, { ...health, token: g.props.TOKEN, db_uuid: 'ffff0002', rows: [{ ...h1, id: 5 }] });
  assert.deepStrictEqual(gs.data[0].slice(21), ['Rain_tips', 'Rain_mm', 'RainWindow_s', 'RainTotal_tips', 'Air_C', 'Box_C']);
  assert.strictEqual(gs.data[gs.data.length - 1][25], 14.5);   // Air_C
}
// ---------------------------------------------------------------- 過去のデータ(グラフ、v2.6.0)
{
  const e = makeEnv();
  e.ctx.setup();
  const tok = e.props.TOKEN;
  const base = meas.rows[0];
  // 2026-10-31 23:00 JST から 10 分ごとに 3 時間(月をまたぐ)。node 2 は 1 回失敗、node 4 は 0 時台に測れなかった
  const t0 = Date.UTC(2026, 9, 31, 14, 0) / 1000;
  const rows = [];
  let id = 1;
  for (let k = 0; k < 18; k++) {
    const ts = t0 + k * 600;
    rows.push({ ...base, id: id++, ts, node: 2, status: k === 3 ? 'NO_ECHO' : 'OK', dist_cm: k === 3 ? null : 50 + k });
    const miss = k >= 6 && k < 12;
    rows.push({ ...base, id: id++, ts, node: 4, status: miss ? 'TIMEOUT' : 'OK', dist_cm: miss ? null : 30 });
  }
  assert.ok(post(e, { ...meas, token: tok, db_uuid: 'abcd0001', rows }).ok);
  const hrows = [];
  for (let k = 0; k < 18; k++) {
    hrows.push({ ...health.rows[0], id: k + 1, ts: t0 + k * 600 + 5, rain_mm: k < 6 ? 0.28 : 0, air_c: 10 + k / 10, box_c: k % 2 ? 20 : null });
  }
  assert.ok(post(e, { ...health, token: tok, parent_id: 'parent-2', db_uuid: 'abcd0002', rows: hrows }).ok);
  assert.ok(e.sheets['data_2026-10'] && e.sheets['data_2026-11']);

  assert.throws(() => e.ctx.dashHistory(1, 0), /持ち主/);
  e.activeUser = 'me@example.com';
  const end = (t0 + 3 * 3600) * 1000;
  const plain = (x) => JSON.parse(JSON.stringify(x));

  // 1 日: 10 分ごと(そのまま)
  const d1 = plain(e.ctx.dashHistory(1, end));
  assert.strictEqual(d1.bucketMin, 10);
  assert.strictEqual(d1.end, end);
  assert.strictEqual(d1.start, end - 86400000);
  assert.strictEqual(d1.series[2].length, 18);
  assert.deepStrictEqual(d1.series[2][0], [t0 * 1000, 50, 50, 50, 1, 0]);
  assert.deepStrictEqual(d1.series[2][3], [(t0 + 1800) * 1000, null, null, null, 0, 1]);   // 失敗だけの区切り
  assert.strictEqual(d1.series[4].filter((p) => p[1] === null).length, 6);
  assert.deepStrictEqual(Object.keys(d1.env), ['parent-2']);
  assert.strictEqual(d1.env['parent-2'].rain.length, 18);
  assert.strictEqual(d1.env['parent-2'].rain[0][1], 0.28);
  assert.strictEqual(d1.env['parent-2'].box.length, 9);                                  // 空の Box_C は点にしない
  assert.ok(!('batt' in d1.env['parent-2']));

  // 30 日: 1 時間ごと。区切りは JST の正時にそろう。平均・最小・最大、雨量は合計
  const d30 = plain(e.ctx.dashHistory(30, end));
  assert.strictEqual(d30.bucketMin, 60);
  const s2 = d30.series[2];
  assert.deepStrictEqual(s2.map((p) => p[0]), [t0 * 1000, (t0 + 3600) * 1000, (t0 + 7200) * 1000]);
  assert.deepStrictEqual(s2[0], [t0 * 1000, 52.4, 50, 55, 5, 1]);                        // 50,51,52,54,55
  assert.deepStrictEqual(s2[1], [(t0 + 3600) * 1000, 58.5, 56, 61, 6, 0]);
  assert.deepStrictEqual(d30.series[4][1], [(t0 + 3600) * 1000, null, null, null, 0, 6]);
  assert.deepStrictEqual(d30.env['parent-2'].rain.map((p) => p[1]), [1.68, 0, 0]);
  assert.strictEqual(d30.env['parent-2'].air[0][1], 10.3);

  // 期間の外は入らない。期間は 120 日まで、終わりは今より先にならない
  const early = plain(e.ctx.dashHistory(1, (t0 + 3600) * 1000));
  assert.strictEqual(early.series[2].length, 6);
  const far = plain(e.ctx.dashHistory(1000, 0));
  assert.strictEqual(far.days, 120);
  assert.ok(far.end <= Date.now() && far.end > Date.now() - 60000);
  assert.strictEqual(far.bucketMin, 360);
  assert.ok(plain(e.ctx.dashHistory('x', 0)).days === 7);
}
console.log('GAS tests passed');
// ---------------------------------------------------------------- 見出しの名前で書く・定義に無い列を足す(v2.7.0)
{
  const e = makeEnv();
  e.ctx.setup();
  const tok = e.props.TOKEN;
  const now = Date.now() / 1000;
  const hm = e.ctx.Utilities.formatDate(new Date(now * 1000), 'Asia/Tokyo', 'yyyy-MM');
  // 親機に項目(lux)を足しても GAS は直さなくてよい。名前の正しくないキーは足さない
  const h1 = { ...health.rows[0], id: 1, ts: now, lux: 1234, 'Bad-Key': 1 };
  const h2 = { ...health.rows[0], id: 2, ts: now + 1 };
  assert.ok(post(e, { ...health, token: tok, db_uuid: 'aaaa0701', rows: [h1, h2] }).ok);
  const hs = e.sheets['health_' + hm];
  assert.strictEqual(hs.data[0][27], 'lux');
  assert.ok(!hs.data[0].includes('Bad-Key'));
  assert.strictEqual(hs.data[1][27], 1234);
  assert.strictEqual(hs.data[2][27], '');
  // 計測の mac・boot_id はシートに書かない(健全性の行にある)
  assert.ok(post(e, { ...meas, token: tok, db_uuid: 'aaaa0702', rows: [{ ...meas.rows[0], id: 1, ts: now }] }).ok);
  const ds = e.sheets['data_' + hm];
  assert.ok(!ds.data[0].includes('mac') && !ds.data[0].includes('boot_id'));
  // 列の並びが違うシートにも、見出しの名前で書く(Tries が 2 つあっても順に割り当てる)
  ds.data[0] = ds.data[0].slice();
  const old = ds.data[0];
  [old[9], old[19]] = [old[19], old[9]];   // 名前は同じ Tries なので入れ替えても同じ見出し
  [old[4], old[5]] = [old[5], old[4]];     // Dist20_cm と EchoMed_us を入れ替え
  assert.ok(post(e, { ...meas, token: tok, db_uuid: 'aaaa0702', rows: [{ ...meas.rows[0], id: 2, ts: now, dist_cm: 77.7, med_us: 4520, n_try: 7, tries: 2 }] }).ok);
  const last = ds.data[ds.data.length - 1];
  assert.strictEqual(last[old.indexOf('Dist20_cm')], 77.7);
  assert.strictEqual(last[old.indexOf('EchoMed_us')], 4520);
  assert.strictEqual(last[9], 7);    // 前の Tries = n_try
  assert.strictEqual(last[19], 2);   // 後ろの Tries = tries
  const keys = e.ctx.headerKeys_(['Timestamp', 'Tries', 'X', '', 'Tries'], require('vm').runInContext('MEAS_COLS', e.ctx));
  assert.deepStrictEqual(Array.from(keys), ['ts', 'n_try', 'X', null, 'tries']);
}
// ---------------------------------------------------------------- アメダス(v2.7.0)
{
  const e = makeEnv();
  e.ctx.setup();
  assert.deepStrictEqual(e.triggers.map((t) => [t.fn, t.every || '', t.at === undefined ? '' : t.at]),
    [['checkStale', '10m', ''], ['fetchAmedas', '1h', ''], ['backfillAmedas', '1d', 4], ['buildView', '30m', ''], ['exportArchive', '1d', 3]]);
  e.ctx.setup();
  assert.strictEqual(e.triggers.length, 5);   // 2 回目も増えない
  // bosai: 3 時間ごとのファイルに 10 分値
  e.web = (url) => {
    const m = /point\/50206\/(\d{4})(\d{2})(\d{2})_(\d{2})\.json$/.exec(url);
    if (!m) return null;
    const out = {};
    for (const mi of [10, 20]) {
      const key = m[1] + m[2] + m[3] + m[4] + String(mi).padStart(2, '0') + '00';
      out[key] = { temp: [12.3, mi === 20 ? 1 : 0], precipitation10m: [0.5, 0], sun10m: [3, 0], humidity: [80, 0], wind: [1.2, 0] };
    }
    return JSON.stringify(out);
  };
  const n1 = e.ctx.fetchAmedas();
  assert.ok(n1 >= 120, String(n1));                                 // 9 日 × 8 ファイル × 2 行(先の時刻は書かない)
  assert.ok(e.fetched.length >= 72 && e.fetched.length <= 74);
  assert.ok(Number(e.props.amedas_last) <= Date.now());
  const am = Object.keys(e.sheets).filter((k) => k.startsWith('amedas_')).sort();
  assert.ok(am.length >= 1);
  const sh = e.sheets[am[am.length - 1]];
  assert.deepStrictEqual(sh.data[0].slice(0, 4), ['Timestamp', 'Point', 'Temp_C', 'Prec10m_mm']);
  const r = sh.data[1];
  assert.ok(r[0] instanceof Date);
  assert.deepStrictEqual(r.slice(1, 7), ['50206', 12.3, 0.5, 3, 80, 1.2]);
  assert.ok(sh.data.some((x) => x[7] === 'temp:1'));                // 品質の印
  assert.ok(sh.data.slice(1).every((x) => x[8] === 'bosai'));
  // 2 回目: 同じ時刻は書かない
  e.fetched.length = 0;
  assert.strictEqual(e.ctx.fetchAmedas(), 0);
  assert.ok(e.fetched.length <= 3);                                 // 前回の最後から読み直すだけ

  // etrn(過去の気象データ): 1 日 1 ページ。'--' は 0、')' は品質の印、24:00 は次の日の 0 時、空欄は空
  const g = makeEnv();
  g.ctx.setup();
  g.props.AMEDAS_SINCE = '2026-11-20';
  const row = (hm, p, t, sun) => '<tr class="mtx" style="text-align:right;"><td style="white-space:nowrap">' + hm + '</td>' +
    '<td class="data_0_0">1020.0</td><td class="data_0_0">1022.0</td><td class="data_0_0">' + p + '</td><td class="data_0_0">' + t + '</td>' +
    '<td class="data_0_0">60</td><td class="data_0_0">1.5</td><td class="data_0_0" style="text-align:center">西</td>' +
    '<td class="data_0_0">3.0</td><td class="data_0_0" style="text-align:center">西</td><td class="data_0_0">' + sun + '</td></tr>';
  g.web = (url) => /10min_s1\.php\?prec_no=50&block_no=47657&year=2026&month=11&day=20&/.test(url)
    ? '<table>' + row('00:10', '--', '5.0 )', '') + row('00:20', '0.5', '×', '--') + row('24:00', '1.0', '3.0', '') + '</table>'
    : (/10min_s1\.php/.test(url) ? '<table></table>' : null);
  g.ctx.backfillAmedas();
  assert.ok(g.fetched.length >= 10 && g.fetched.length <= 40);
  assert.ok(g.fetched[0].includes('year=2026&month=11&day=20&'));
  const a11 = g.sheets['amedas_2026-11'];
  assert.strictEqual(a11.data.length, 4);                           // 見出し + 3 行
  const t = (x) => x[0].getTime();
  assert.strictEqual(t(a11.data[1]), Date.UTC(2026, 10, 19, 15, 10));
  assert.deepStrictEqual(a11.data[1].slice(2, 5), [5, 0, '']);       // 気温 5.0(印付き)、'--' は 0、空欄は空
  assert.strictEqual(a11.data[1][7], 'temp:)');
  assert.strictEqual(a11.data[2][2], '');                            // '×' は欠測
  assert.strictEqual(a11.data[2][4], 0);                             // 日照の '--' は 0
  assert.strictEqual(t(a11.data[3]), Date.UTC(2026, 10, 20, 15, 0)); // 24:00 = 21 日 0 時
  assert.strictEqual(a11.data[3][8], 'etrn');
  g.ctx.backfillAmedas();                                            // 2 回目: 同じ時刻は書かない
  assert.strictEqual(a11.data.length, 4);
}
// ---------------------------------------------------------------- 10 分の表・温度補正・グラフ・書き出し(v2.7.0)
{
  const e = makeEnv();
  e.ctx.setup();
  const tok = e.props.TOKEN;
  const t0 = Date.UTC(2026, 10, 10, 0, 0) / 1000;   // 2026-11-10 09:00 JST
  const base = meas.rows[0];
  const mrows = [];
  let id = 1;
  for (let k = 0; k < 12; k++) {
    const cyc = t0 + k * 600;
    mrows.push({ ...base, id: id++, ts: cyc + 3, cycle_ts: cyc, node: 2, status: 'OK', dist_cm: 100 });
    mrows.push({ ...base, id: id++, ts: cyc + 4, cycle_ts: cyc, node: 5, status: k === 4 ? 'NO_ECHO' : 'OK', dist_cm: k === 4 ? null : 50 });
  }
  mrows.push({ ...base, id: id++, ts: t0 + 63, cycle_ts: t0 + 60, node: 2, status: 'OK', dist_cm: 102 });   // 確認の 60 秒周期: 同じ区切りは平均
  assert.ok(post(e, { ...meas, token: tok, parent_id: 'parent-2', db_uuid: 'bbbb0701', rows: mrows }).ok);
  const h2 = [], h1 = [];
  for (let k = 0; k < 12; k++) {
    h2.push({ ...health.rows[0], id: k + 1, ts: t0 + k * 600 + 20, rain_mm: k === 1 ? 0.28 : 0, air_c: k < 6 ? 20 : null, box_c: 25 });
    h1.push({ ...health.rows[0], id: k + 1, ts: t0 + k * 600 + 25, air_c: null });
  }
  assert.ok(post(e, { ...health, token: tok, parent_id: 'parent-2', db_uuid: 'bbbb0702', rows: h2 }).ok);
  assert.ok(post(e, { ...health, token: tok, parent_id: 'parent-1', db_uuid: 'bbbb0703', rows: h1 }).ok);
  const arows = [];
  for (let k = 0; k < 12; k++) {
    if (k === 8 || k === 9) continue;   // bosai で欠けた区切り
    arows.push({ ts: t0 + k * 600, point: '50206', temp_c: k === 10 ? 13 : 10, prec_mm: k === 1 ? 0.5 : 0, sun_min: 0, humidity: 90, wind_ms: 1, qc: '', source: 'bosai' });
  }
  assert.strictEqual(e.ctx.writeAmedas_(e.ctx.ss_(), arows), 10);
  // 台帳: node 5 はアメダスで補正する
  const ns = e.sheets['ノード'];
  assert.deepStrictEqual(ns.data[0], ['Node', '地点', '温度の元', '表示', 'センサの高さ_m', 'メモ']);
  assert.deepStrictEqual(ns.data.slice(1).map((r) => r[0]), [0, 2, 4, 10, 11]);
  ns.data.push([5, '試験', 'amedas', '', '', '']);

  assert.ok(e.ctx.buildView() >= 1);
  const vs = e.sheets['view_2026-11'];
  const H = vs.data[0];
  assert.deepStrictEqual(H.slice(0, 4), ['ts', 'amedas_temp_c', 'amedas_prec_mm', 'amedas_sun_min']);
  assert.deepStrictEqual(H.slice(4), ['air_c@parent-1', 'box_c@parent-1', 'rain_mm@parent-1', 'air_c@parent-2', 'box_c@parent-2', 'rain_mm@parent-2',
    'status_n2', 'dist20_n2', 'dist_n2', 'tsrc_n2', 'status_n5', 'dist20_n5', 'dist_n5', 'tsrc_n5']);
  assert.strictEqual(vs.data.length, 1 + 30 * 144);                 // 11 月は 1 か月分(行の番号 = 時刻)
  const slot0 = (t0 * 1000 - (Date.UTC(2026, 10, 1) - 9 * 3600000)) / 600000;
  const at = (k, name) => vs.data[1 + slot0 + k][H.indexOf(name)];
  assert.strictEqual(vs.data[1 + slot0][0].getTime(), t0 * 1000);
  assert.strictEqual(at(0, 'dist20_n2'), 101);                       // 100 と 102 の平均
  assert.strictEqual(at(0, 'tsrc_n2'), 'parent-2');                 // 気温のある親機
  assert.strictEqual(at(0, 'dist_n2'), Math.round(101 * (331.3 + 0.606 * 20) / 343.4 * 100) / 100);
  assert.strictEqual(at(7, 'tsrc_n2'), 'amedas');                   // 親機の気温が無い → アメダス
  assert.strictEqual(at(7, 'dist_n2'), Math.round(100 * (331.3 + 0.606 * 10) / 343.4 * 100) / 100);
  assert.strictEqual(at(0, 'tsrc_n5'), 'amedas');                   // 台帳で amedas
  assert.deepStrictEqual([at(4, 'status_n5'), at(4, 'dist20_n5'), at(4, 'dist_n5'), at(4, 'tsrc_n5')], ['NO_ECHO', '', '', '']);
  // アメダスの欠け(k=8・9): 前後(k=7 の 10℃、k=10 の 13℃)から直線で補う
  assert.strictEqual(at(8, 'amedas_temp_c'), '');
  assert.strictEqual(at(8, 'tsrc_n2'), 'amedas_interp');
  assert.strictEqual(at(8, 'dist_n2'), Math.round(100 * (331.3 + 0.606 * 11) / 343.4 * 100) / 100);
  assert.strictEqual(at(9, 'dist_n2'), Math.round(100 * (331.3 + 0.606 * 12) / 343.4 * 100) / 100);
  assert.strictEqual(at(1, 'rain_mm@parent-2'), 0.28);
  assert.strictEqual(at(1, 'rain_mm@parent-1'), '');                // 雨量計のない親機は空
  assert.strictEqual(at(1, 'amedas_prec_mm'), 0.5);
  assert.strictEqual(at(-1, 'status_n2'), '');                      // 記録の無い区切り
  // 元のシートが変わっていない月は作り直さない(今の月は毎回)
  const props = e.props;
  assert.ok(props['view_sig_2026-11']);
  vs.data[1][1] = 'x';
  e.ctx.buildView();
  assert.strictEqual(vs.data[1][1], 'x');

  // グラフ: 10 分の表から
  e.activeUser = 'me@example.com';
  const plain = (x) => JSON.parse(JSON.stringify(x));
  const end = (t0 + 12 * 600) * 1000;
  const d = plain(e.ctx.dashHistory(1, end));
  assert.strictEqual(d.bucketMin, 10);
  assert.deepStrictEqual(d.series[2][0], [t0 * 1000, 101, 101, 101, 1, 0]);
  assert.strictEqual(d.seriesC[2][0][1], 101);
  assert.strictEqual(d.seriesC[2][7][1], 98.2);
  assert.deepStrictEqual(d.series[5][4], [(t0 + 2400) * 1000, null, null, null, 0, 1]);
  assert.deepStrictEqual(d.tsrc, { 2: { 'parent-2': 6, amedas: 4, amedas_interp: 2 }, 5: { amedas: 9, amedas_interp: 2 } });
  assert.strictEqual(d.amedas.temp.length, 10);
  assert.strictEqual(d.amedas.rain[1][1], 0.5);
  assert.strictEqual(d.env['parent-2'].air.length, 6);
  assert.deepStrictEqual(Object.keys(d.env), ['parent-2']);              // 値の無い親機(温度計・雨量計なし)は出さない
  const d30 = plain(e.ctx.dashHistory(30, end));
  assert.strictEqual(d30.bucketMin, 60);
  assert.deepStrictEqual(d30.series[2][0].slice(1), [100.2, 100, 101, 6, 0]);

  // 書き出し: Drive の tanbo_archive に CSV
  const n = e.ctx.exportArchive();
  assert.strictEqual(e.drive.folder, 'tanbo_archive');
  assert.strictEqual(e.props.ARCHIVE_FOLDER_ID, 'FOLDER1');
  const files = Object.keys(e.drive.files).sort();
  ['meas_2026-11.csv', 'health_2026-11.csv', 'amedas_2026-11.csv', 'view_2026-11.csv', 'nodes.csv', 'events.csv', 'columns.csv']
    .forEach((f) => assert.ok(files.includes(f), f));
  assert.strictEqual(n, files.length - 1);
  const mcsv = e.drive.files['meas_2026-11.csv'].split('\n');
  assert.ok(mcsv[0].startsWith('ts,cycle_ts,node,status,dist_cm,med_us,'));
  assert.ok(mcsv[1].startsWith('2026-11-10T09:00:03+09:00,2026-11-10T09:00:00+09:00,2,OK,100,'));
  assert.strictEqual(mcsv.length, 2 + mrows.length);                 // 見出し + 行 + 最後の改行
  assert.ok(mcsv.indexOf('2026-11-10T09:01:03+09:00') < 0);
  const order = mcsv.slice(1, -1).map((l) => l.slice(0, 25));
  assert.deepStrictEqual(order, order.slice().sort());               // 時刻の順
  const hcsv = e.drive.files['health_2026-11.csv'].split('\n');
  assert.ok(hcsv[0].includes(',uptime_h,') && hcsv[0].includes(',parent,') && hcsv[0].endsWith(',air_c,box_c'));
  assert.ok(e.drive.files['columns.csv'].includes('meas,dist_cm,Dist20_cm'));
  assert.ok(e.drive.files['nodes.csv'].startsWith('node,name,temp_from,show,sensor_elev_m,note\n'));
  assert.ok(e.drive.files['view_2026-11.csv'].split('\n')[0].startsWith('ts,amedas_temp_c,'));
  // 値に , や " があっても CSV が崩れない
  assert.strictEqual(e.ctx.csvCell_('a,"b"'), '"a,""b"""');
  // 2 回目: 行の増えていない月別の記録は書き直さない(台帳・イベント・10 分の表は毎回)
  assert.strictEqual(e.ctx.exportArchive(), 3);
}
console.log('GAS v2.7.0 tests passed');
