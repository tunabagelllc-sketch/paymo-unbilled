// Fake Google Apps Script services, enough to run loader.gs + app.js end to end in Node.
const fs = require('fs'), vm = require('vm'), crypto = require('crypto'), path = require('path');
const ROOT = process.argv[2] || require('path').join(__dirname, '..');

function asSheets(v) {
  if (typeof v !== 'string') return v;
  if (v[0] === "'") return v.slice(1);
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return new Date(v + 'T05:00:00Z');
  if (/^\d{4}-\d{2}$/.test(v)) return new Date(v + '-01T05:00:00Z');
  return v;
}
let trigSeq = 0;
function makeEnv(opts) {
  opts = opts || {};
  const sheets = {};             // name -> array of rows
  const mails = [], triggers = [], props = {}, cache = {};
  const fetchLog = [];
  function Sheet(name) {
    const self = {
      _name: name,
      getName: () => name,
      getLastRow: () => { const d = sheets[name]; let n = d.length; while (n && d[n - 1].every(v => v === '')) n--; return n; },
      getLastColumn: () => Math.max(0, ...sheets[name].map(r => { let n = r.length; while (n && r[n - 1] === '') n--; return n; })),
      getRange: (r, c, nr, nc) => ({
        getValues: () => { const out = []; for (let i = 0; i < (nr || 1); i++) { const row = sheets[name][r - 1 + i] || []; const o = []; for (let j = 0; j < (nc || 1); j++) o.push(row[c - 1 + j] === undefined ? '' : row[c - 1 + j]); out.push(o); } return out; },
        setValues: (vals) => { vals.forEach((row, i) => { const ri = r - 1 + i; while (sheets[name].length <= ri) sheets[name].push([]); row.forEach((v, j) => { sheets[name][ri][c - 1 + j] = asSheets(v); }); }); return { setFontWeight: () => {} }; },
        setFontWeight: () => {},
        clearContent: () => { for (let i = 0; i < (nr || 1); i++) { const row = sheets[name][r - 1 + i]; if (row) for (let j = 0; j < (nc || 1); j++) row[c - 1 + j] = ''; } }
      }),
      appendRow: (row) => { const n = self.getLastRow(); sheets[name].splice(n, 0, row.map(asSheets)); },
      deleteRow: (r) => { sheets[name].splice(r - 1, 1); },
      deleteRows: (r, n) => { sheets[name].splice(r - 1, n); },
      clear: () => { sheets[name] = []; },
      setFrozenRows: () => {}
    };
    return self;
  }
  const ss = {
    getId: () => 'SHEET123',
    getSheetByName: (n) => sheets[n] ? Sheet(n) : null,
    insertSheet: (n) => { sheets[n] = []; return Sheet(n); },
    getSheets: () => Object.keys(sheets).map(Sheet),
    deleteSheet: (s) => { delete sheets[s._name]; }
  };
  const toBytes = (buf) => Array.from(buf).map(b => b > 127 ? b - 256 : b);
  const fromBytes = (arr) => Buffer.from(arr.map(b => b & 255));
  const Utilities = {
    DigestAlgorithm: { SHA_256: 'sha256', MD5: 'md5' }, Charset: { UTF_8: 'utf8' },
    computeDigest: (alg, s) => toBytes(crypto.createHash(alg).update(String(s), 'utf8').digest()),
    base64EncodeWebSafe: (b) => fromBytes(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'),
    base64Encode: (b) => (typeof b === 'string' ? Buffer.from(b, 'utf8') : fromBytes(b)).toString('base64'),
    getUuid: () => crypto.randomUUID(),
    formatDate: (d, tz, f) => {
      if (f === 'yyyy-MM-dd') return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
      return d.toLocaleString('en-US', { timeZone: tz });
    },
    sleep: () => {}
  };
  const mkCache = () => ({
    get: (k) => { const e = cache[k]; return e && e.exp > Date.now() ? e.v : null; },
    put: (k, v, s) => { cache[k] = { v: String(v), exp: Date.now() + (s || 600) * 1000 }; },
    putAll: (o, s) => Object.keys(o).forEach(k => { cache[k] = { v: String(o[k]), exp: Date.now() + (s || 600) * 1000 }; }),
    getAll: (keys) => { const o = {}; keys.forEach(k => { const e = cache[k]; if (e && e.exp > Date.now()) o[k] = e.v; }); return o; },
    remove: (k) => { delete cache[k]; }
  });
  const resp = (code, text, h) => ({ getResponseCode: () => code, getContentText: () => text, getHeaders: () => h || {} });
  function fetch(url, o) {
    fetchLog.push(url);
    if (url.indexOf('raw.githubusercontent.com') >= 0) {
      if (opts.githubDown) throw new Error('DNS error');
      const f = url.split('/main/')[1].split('?')[0];
      const p = path.join(opts.srcDir || ROOT, f);
      return fs.existsSync(p) ? resp(200, fs.readFileSync(p, 'utf8')) : resp(404, '');
    }
    if (url.indexOf('app.paymoapp.com/api/') >= 0) {
      const auth = (o && o.headers && o.headers.Authorization) || '';
      const key = Buffer.from(auth.replace('Basic ', ''), 'base64').toString().split(':')[0];
      if (!opts.paymo || key !== opts.paymo.key) return resp(401, '{"message":"Unauthorized"}');
      if (opts.paymo.limitOnce && !opts.paymo._limited) { opts.paymo._limited = true; return resp(429, '', { 'Retry-After': '1' }); }
      const u = new URL(url), path = u.pathname.replace('/api/', ''), where = u.searchParams.get('where') || '';
      fetchLog.push('PAYMO ' + path + ' ' + where);
      const out = opts.paymo.handle(path, where);
      if (out && out.__status) return resp(out.__status, 'bad request');
      return resp(200, JSON.stringify(out));
    }
    return resp(404, '');
  }
  const ctx = {
    console, JSON, URL, Buffer, Math, Date, Number, String, Array, Object, Error, isNaN, RegExp, Infinity,
    SpreadsheetApp: { getActive: () => ss, openById: () => ss },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: k => props[k] === undefined ? null : props[k], setProperty: (k, v) => { props[k] = String(v); },
      setProperties: (o) => Object.assign(props, o), deleteProperty: k => { delete props[k]; } }) },
    CacheService: { getScriptCache: mkCache },
    LockService: { getScriptLock: () => ({ waitLock: () => {}, tryLock: () => true, releaseLock: () => {} }) },
    Utilities,
    MailApp: { sendEmail: (o) => mails.push(o), getRemainingDailyQuota: () => 100 },
    UrlFetchApp: { fetch, fetchAll: (reqs) => reqs.map(r => fetch(r.url)) },
    ScriptApp: { getProjectTriggers: () => triggers.slice(), deleteTrigger: (t) => triggers.splice(triggers.indexOf(t), 1),
      newTrigger: (fn) => { const b = { timeBased: () => b, everyMinutes: (n) => { b.n = n; return b; }, everyHours: (n) => { b.h = n; return b; }, after: (ms) => { b.after = ms; return b; }, create: () => { const t = { getHandlerFunction: () => fn, n: b.n, h: b.h, after: b.after, getUniqueId: () => 'trig' + (++trigSeq) }; const id = t.getUniqueId(); t.getUniqueId = () => id; triggers.push(t); return t; } }; return b; },
      getService: () => ({ getUrl: () => 'https://script.google.com/macros/s/TEST/exec' }) },
    Session: { getEffectiveUser: () => ({ getEmail: () => 'tunabagelllc@gmail.com' }) },
    HtmlService: { createHtmlOutput: (h) => { const o = { html: h, setTitle: () => o, addMetaTag: () => o, setXFrameOptionsMode: () => o, setFaviconUrl: (u) => { o.favicon = u; return o; } }; return o; }, XFrameOptionsMode: { DEFAULT: 'D' } },
    ContentService: { createTextOutput: (t) => { const o = { text: t, setMimeType: () => o }; return o; }, MimeType: { JSON: 'json' } },
    Logger: { log: () => {} }
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'loader.gs'), 'utf8'), ctx, { filename: 'loader.gs' });
  return { ctx, sheets, mails, triggers, props, cache, fetchLog, opts };
}
module.exports = { makeEnv };
