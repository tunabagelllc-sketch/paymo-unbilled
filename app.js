/**
 * Paymo Unbilled - server code. Loaded at run time by loader.gs (pasted once into Apps Script).
 * Pulls clients, projects, tasks, users, unbilled time and invoices from Paymo (expenses are left out: they're billed separately),
 * works out what's unbilled for every project and client, and keeps a billing plan (projection) per project.
 * Data lives in the bound Google Sheet; nobody needs to open it - everything is done on the website.
 *
 * Tabs (created by setup): Projects, Clients, Unbilled time, Unbilled items, Projections,
 *                          Users, Sessions, Login log, Settings, Log
 * The Projections tab is only ever written by the website. A sync never touches it.
 */
var App = (function () {
  'use strict';

  // ---------- constants ----------
  var NAME = 'Paymo Unbilled';
  var TZ = 'America/New_York';
  var PAYMO = 'https://app.paymoapp.com/api/';
  var SESSION_DAYS = 90, PIN_MINUTES = 10, PIN_TRIES = 5, PINS_PER_HOUR = 5;
  var DAY = 86400000;
  var METHODS = ['once', 'monthly', 'milestones', 'hold', 'bills'];
  var EVERY = [0, 1, 2, 3, 4, 6, 12];
  // Bump VERSION (and PAGE_VERSION in index.html) with every update, newest first in UPDATES.
  var VERSION = '1.24';
  var RULES = 9;          // bump when the unbilled math changes, so old numbers get re-synced right away
  var UPDATES = [
    ['1.24', 'Dec 2, 2026', 'Fix: the goal line shows right after an update instead of waiting for saved numbers to expire.'],
    ['1.23', 'Dec 2, 2026', 'Billed vs target: billed now fills the gray planned box for each month, with a monthly goal line ($90,000 by default, each month can have its own goal under Edit goals).'],
    ['1.22', 'Dec 2, 2026', 'Fix: this month in the forecast is what\'s still to bill (this month\'s target minus what\'s already billed on each project), so bills already invoiced aren\'t counted again. Expected bills already covered by this month\'s invoices are marked billed.'],
    ['1.21', 'Dec 1, 2026', 'Fix: the Paymo link updates right away instead of after a few minutes.'],
    ['1.20', 'Dec 1, 2026', 'Fix: project links now open the project in Paymo.'],
    ['1.19', 'Dec 1, 2026', 'Flat-rate tasks in hourly projects: every task is read from Paymo, billing on a task (by task name in the invoice line) comes off that task, and other billing on the project comes off its flat tasks. Projects show a Tasks list. Project names open the project in Paymo.'],
    ['1.18', 'Dec 1, 2026', 'Overview: "Still to bill this month" lists every project with a bill planned this month that isn\'t billed yet, with the amount left and the planned date.'],
    ['1.17', 'Dec 1, 2026', 'Refresh button at the top of every page (works in the phone app too): pulls the latest from Paymo and reloads the numbers.'],
    ['1.16', 'Dec 1, 2026', 'Draft invoices now count as billed (Paymo already marks their time as billed). Syncing no longer blocks saving plans while it talks to Paymo.'],
    ['1.15', 'Dec 1, 2026', 'Browser tab icon, and an Android app (download from the GitHub release named "android").'],
    ['1.14', 'Dec 1, 2026', 'Expenses are left out completely: they never count as unbilled, and expense lines on invoices don\'t count as billed.'],
    ['1.13', 'Dec 1, 2026', 'Forecast: the billing forecast table is first; Billed vs target is below it with a bar chart (target vs billed per month, green when hit, red when missed), from this month on.'],
    ['1.12', 'Dec 1, 2026', 'Edit or delete any single expected bill, including one month of a repeating bill (change its amount or date, or skip it). A repeating bill no longer leaves a few cents for an extra month: tiny leftovers go on the last bill.'],
    ['1.11', 'Dec 1, 2026', 'Projects opens on "Needs plan": every project with an amount no bill covers yet, partly planned ones included, showing the amount still to plan. Tabs show counts; "Not planned" is now "Needs plan" everywhere.'],
    ['1.10', 'Dec 1, 2026', 'Unmatched billing: pick projects for many lines (or a whole invoice at once) and save them together. Saving is quick; the numbers refresh from Paymo in the background about a minute later.'],
    ['1.9', 'Dec 1, 2026', 'Adding a bill starts from what isn\'t planned yet (unbilled minus the bills already there), and the plan shows planned vs not planned yet.'],
    ['1.8', 'Dec 1, 2026', 'An open page now notices a new version on its own and shows a yellow "reload" note, instead of only when it was first opened.'],
    ['1.7', 'Dec 1, 2026', 'Each project\'s plan is now a list of bills you add to one at a time: a set amount, a percent, or everything left, once or repeating (monthly, every few months) until it\'s all billed or for a number of bills. On hold is a switch.'],
    ['1.6', 'Dec 1, 2026', 'Fix: an invoice line is only matched by name to a project that already existed then (created no more than a month after the invoice), so old bills for an earlier project with the same name no longer come off a new project.'],
    ['1.5', 'Dec 1, 2026', 'Billed so far per project, from Paymo invoice lines (matched by Paymo link, project name, task name, or the client\'s only open project). Flat-rate projects subtract what was already billed. Lines that can\'t be matched wait on an Unmatched billing list.'],
    ['1.4', 'Dec 1, 2026', 'Billed vs target by month, from your Paymo invoices. A planned bill not billed by the end of its month is marked missed: the month keeps it as a missed target, and the project asks for a new date.'],
    ['1.3', 'Dec 1, 2026', 'When an update changes how unbilled is counted, the numbers re-sync from Paymo by themselves, and the page warns until they do.'],
    ['1.2', 'Dec 1, 2026', 'Version number and this list of updates, at the bottom of every page and in Settings.'],
    ['1.1', 'Dec 1, 2026', 'Only open projects show. Projects archived in Paymo are left out, with their time and expenses.'],
    ['1.0', 'Nov 30, 2026', 'First version: Paymo sync, unbilled by project and client, billing plans, forecast, PIN logins.']
  ];

  var T = {
    'Projects': ['Paymo ID', 'Name', 'Client ID', 'Client', 'Active', 'Type', 'Hourly rate', 'Flat price',
                 'Unbilled hours', 'Unbilled time', 'Unbilled flat', 'Unbilled expenses', 'Unbilled total',
                 'Oldest unbilled', 'Newest unbilled', 'Note', 'Billed so far'],
    'Clients': ['Paymo ID', 'Name', 'Active', 'Unbilled', 'Last invoice date', 'Last invoice #', 'Last invoice total',
                'Invoiced this year'],
    'Unbilled time': ['Project ID', 'Task ID', 'Task', 'User', 'Month', 'Hours', 'Rate', 'Amount'],
    'Unbilled items': ['Kind', 'Project ID', 'Client ID', 'Paymo ID', 'Name', 'Date', 'Amount'],
    'Tasks': ['Project ID', 'Task ID', 'Name', 'Kind', 'Price', 'Billed', 'Unbilled', 'Invoiced in Paymo'],
    'Invoices': ['Paymo ID', 'Number', 'Client ID', 'Client', 'Date', 'Month', 'Status', 'Billed', 'Total'],
    'Invoice lines': ['Item ID', 'Invoice ID', 'Number', 'Date', 'Month', 'Client ID', 'Client', 'Item', 'Amount', 'Project ID', 'Project', 'Task ID', 'Matched by', 'Expense'],
    'Line matches': ['Item ID', 'Project ID', 'Set by', 'Set at'],
    'Goals': ['Month', 'Goal', 'Set by', 'Set at'],
    'Targets': ['Month', 'Project ID', 'Project', 'Client ID', 'Client', 'Amount', 'Updated'],
    'Projections': ['Project ID', 'Project', 'Method', 'Date', 'Every (months)', 'Count', 'Amount', 'Milestones',
                    'Notes', 'Updated by', 'Updated at', 'Bills'],
    'Users': ['Email', 'Name', 'Role', 'Status', 'Last login', 'Requested at', 'Approved by'],
    'Sessions': ['Token hash', 'Email', 'Created', 'Last seen', 'Expires', 'Device'],
    'Login log': ['Time', 'Email', 'Event', 'Device'],
    'Settings': ['Setting', 'Value', 'What it means'],
    'Log': ['Time', 'Message']
  };
  var SETTINGS = [
    ['Forecast months', 12, 'How many months ahead the forecast shows (3 to 36).'],
    ['Old after (days)', 60, 'Flag a project when its oldest unbilled work is older than this.'],
    ['Sync every (hours)', 1, 'How often to pull from Paymo: 1, 2, 4, 6, 8 or 12.'],
    ['Paymo project link', 'https://app.paymoapp.com/#/Paymo.Projects/{id}/overview', 'Opens a project in Paymo. {id} is replaced by the project number.'],
    ['Monthly goal', 90000, 'Billing goal for each month, unless a month has its own goal.']
  ];

  // ---------- sheet helpers ----------
  function ss_() {
    var id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
    return id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActive();
  }

  function sheet_(name) {
    var ss = ss_(), sh = ss.getSheetByName(name), h = T[name];
    if (!sh) sh = ss.insertSheet(name);
    var lastCol = sh.getLastColumn();
    var cur = lastCol ? sh.getRange(1, 1, 1, lastCol).getValues()[0].slice(0, h.length) : [];
    if (cur.join('|') !== h.join('|')) {
      if (sh.getLastRow() <= 1) {
        sh.clear();
        sh.getRange(1, 1, 1, h.length).setValues([h]).setFontWeight('bold');
        sh.setFrozenRows(1);
      } else if (cur.length < h.length && cur.join('|') === h.slice(0, cur.length).join('|')) {
        sh.getRange(1, 1, 1, h.length).setValues([h]).setFontWeight('bold');   // new columns added at the end
      }
    }
    return sh;
  }

  function read_(name) {
    var sh = sheet_(name), h = T[name], n = sh.getLastRow() - 1;
    var vals = n > 0 ? sh.getRange(2, 1, n, h.length).getValues() : [];
    return {
      sh: sh, h: h,
      rows: vals.map(function (r, i) {
        var o = { _row: i + 2 };
        h.forEach(function (k, j) { o[k] = r[j]; });
        return o;
      })
    };
  }

  function rowOf_(h, o) { return h.map(function (k) { return o[k] === undefined || o[k] === null ? '' : o[k]; }); }
  function write_(t, o) { t.sh.getRange(o._row, 1, 1, t.h.length).setValues([rowOf_(t.h, o)]); }
  function append_(name, o) { var sh = sheet_(name); sh.appendRow(rowOf_(T[name], o)); }
  function deleteRows_(t, list) {
    list.map(function (o) { return o._row; }).sort(function (a, b) { return b - a; })
      .forEach(function (r) { t.sh.deleteRow(r); });
  }
  function trim_(name, max) {
    var sh = sheet_(name), extra = sh.getLastRow() - 1 - max;
    if (extra > 0) sh.deleteRows(2, extra);
  }
  /** Replace everything under the header row with these objects (one write). */
  function replace_(name, list) {
    var sh = sheet_(name), h = T[name], old = sh.getLastRow() - 1;
    if (old > 0) sh.getRange(2, 1, old, h.length).clearContent();
    if (list.length) sh.getRange(2, 1, list.length, h.length).setValues(list.map(function (o) { return rowOf_(h, o); }));
  }

  // ---------- small utils ----------
  function norm_(e) { return String(e || '').trim().toLowerCase(); }
  function validEmail_(e) { return e.length < 200 && /^[^\s@,;<>]+@[^\s@,;<>]+\.[a-z]{2,}$/i.test(e); }
  function clean_(s, max) {                       // user text -> safe cell text
    s = String(s == null ? '' : s).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max || 120);
    return /^[=+\-@]/.test(s) ? "'" + s : s;
  }
  function hash_(s) {
    return Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8));
  }
  function fmt_(d) {
    if (!d) return '';
    d = d instanceof Date ? d : new Date(d);
    if (isNaN(d.getTime())) return '';
    return Utilities.formatDate(d, TZ, 'MMM d, yyyy h:mm a');
  }
  /** Any date-ish cell -> 'yyyy-MM-dd' ('' if empty). Sheets turns typed dates into Date objects. */
  function dstr_(v) {
    if (v === '' || v === null || v === undefined) return '';
    if (v instanceof Date) return isNaN(v.getTime()) ? '' : Utilities.formatDate(v, TZ, 'yyyy-MM-dd');
    var s = String(v).trim();
    return /^\d{4}-\d{2}(-\d{2})?/.test(s) ? s.slice(0, 10) : '';
  }
  function mstr_(v) { return dstr_(v).slice(0, 7); }
  function today_() { return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'); }
  function bool_(v) { return v === true || String(v).toUpperCase() === 'TRUE'; }
  function n_(v) { var n = Number(v); return isNaN(n) ? 0 : n; }
  function money_(n) { return Math.round(n_(n) * 100) / 100; }
  function num_(v) {                              // Paymo "not set" -> null
    if (v === null || v === undefined || v === '') return null;
    var n = Number(v);
    return isNaN(n) ? null : n;
  }
  function cache_() { return CacheService.getScriptCache(); }
  function props_() { return PropertiesService.getScriptProperties(); }
  function appUrl_() {
    var u = props_().getProperty('SITE_URL');
    if (u) return u;
    try { return ScriptApp.getService().getUrl() || ''; } catch (e) { return ''; }
  }
  function withLock_(fn) {
    var lock = LockService.getScriptLock();
    lock.waitLock(30000);
    try { return fn(); } finally { lock.releaseLock(); }
  }
  function securePin_() {
    var b = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.getUuid() + Date.now());
    var n = (((b[0] & 255) << 16) | ((b[1] & 255) << 8) | (b[2] & 255)) % 1000000;
    return ('000000' + n).slice(-6);
  }
  function addMonths_(ymd, k) {                   // '2026-01-31' + 1 -> '2026-02-28'
    var y = Number(ymd.slice(0, 4)), m = Number(ymd.slice(5, 7)) - 1 + k, d = Number(ymd.slice(8, 10));
    y += Math.floor(m / 12); m = ((m % 12) + 12) % 12;
    var last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    return y + '-' + ('0' + (m + 1)).slice(-2) + '-' + ('0' + Math.min(d, last)).slice(-2);
  }
  function monthList_(first, n) {
    var out = [];
    for (var i = 0; i < n; i++) out.push(addMonths_(first + '-01', i).slice(0, 7));
    return out;
  }

  function logError(msg) {
    try { append_('Log', { 'Time': new Date(), 'Message': String(msg).slice(0, 1000) }); trim_('Log', 500); } catch (e) {}
  }
  function logLogin_(email, event, device) {
    append_('Login log', { 'Time': new Date(), 'Email': email, 'Event': event, 'Device': clean_(device, 120) });
    trim_('Login log', 3000);
  }
  function mail_(to, subject, body) {
    if (!to || (Array.isArray(to) && !to.length)) return;
    MailApp.sendEmail({ to: Array.isArray(to) ? to.join(',') : to, subject: subject, body: body, name: NAME });
  }

  // ---------- users & sessions ----------
  function findUser_(email) {
    var t = read_('Users'), u = null;
    t.rows.forEach(function (r) { if (norm_(r.Email) === email) u = r; });
    return { t: t, u: u };
  }
  function adminEmails_() {
    return read_('Users').rows.filter(function (r) { return r.Role === 'admin' && r.Status === 'approved'; })
      .map(function (r) { return norm_(r.Email); });
  }
  function me_(u) { return { email: norm_(u.Email), name: String(u.Name || ''), role: u.Role, version: VERSION }; }
  function version() { return { version: VERSION, updates: UPDATES }; }

  function authErr_() { return new Error('AUTH: Please log in again.'); }

  function auth_(token, needAdmin) {
    if (!token || String(token).length < 40) throw authErr_();
    var h = hash_(String(token)), key = 'ses:' + h, email = cache_().get(key);
    if (!email) {
      var t = read_('Sessions'), s = null;
      t.rows.forEach(function (r) { if (r['Token hash'] === h) s = r; });
      if (!s || new Date(s.Expires).getTime() < Date.now()) throw authErr_();
      email = norm_(s.Email);
      s['Last seen'] = new Date();
      s.Expires = new Date(Date.now() + SESSION_DAYS * DAY);       // stays logged in while used
      write_(t, s);
      cache_().put(key, email, 1800);
    }
    var u = findUser_(email).u;
    if (!u || u.Status !== 'approved') { cache_().remove(key); throw authErr_(); }
    if (needAdmin && u.Role !== 'admin') throw new Error('Only admins can do that.');
    return u;
  }

  function revokeSessions_(email) {
    var t = read_('Sessions');
    var mine = t.rows.filter(function (r) { return norm_(r.Email) === email; });
    mine.forEach(function (r) { cache_().remove('ses:' + r['Token hash']); });
    deleteRows_(t, mine);
    return mine.length;
  }

  function requestPin(a) {
    var email = norm_(a.email);
    if (!validEmail_(email)) throw new Error('Enter a valid email address.');
    return withLock_(function () {
      var f = findUser_(email), u = f.u;
      if (!u) {
        var name = clean_(a.name, 80);
        append_('Users', { 'Email': email, 'Name': name, 'Role': 'user', 'Status': 'pending', 'Requested at': new Date() });
        logLogin_(email, 'Requested access', a.device);
        mail_(adminEmails_(), NAME + ': ' + (name || email) + ' asked for access',
          (name ? name + '\n' : '') + email + ' asked to use ' + NAME + '.\n\nApprove or block them on the Users page:\n' + appUrl_());
        return { state: 'pending' };
      }
      if (u.Status === 'blocked') return { state: 'blocked' };
      if (u.Status !== 'approved') return { state: 'pending' };

      var c = cache_();
      if (c.get('pinrl:' + email)) throw new Error('A PIN was just sent. Check your email, or wait a minute to ask for another.');
      var hr = Number(c.get('pinhr:' + email) || 0);
      if (hr >= PINS_PER_HOUR) throw new Error('Too many PINs asked for. Try again in an hour.');
      var pin = securePin_();
      c.put('pin:' + email, JSON.stringify({ h: hash_(pin + '|' + email), tries: 0 }), PIN_MINUTES * 60);
      c.put('pinrl:' + email, '1', 60);
      c.put('pinhr:' + email, String(hr + 1), 3600);
      mail_(email, 'Your ' + NAME + ' PIN: ' + pin,
        'Your ' + NAME + ' PIN is ' + pin + '\n\nIt works for ' + PIN_MINUTES + ' minutes. If you did not ask for it, you can ignore this email.');
      logLogin_(email, 'PIN sent', a.device);
      return { state: 'sent' };
    });
  }

  function verifyPin(a) {
    var email = norm_(a.email), pin = String(a.pin || '').replace(/\D/g, '');
    return withLock_(function () {
      var c = cache_(), key = 'pin:' + email, raw = c.get(key);
      if (!raw) throw new Error('That PIN has expired. Ask for a new one.');
      var p = JSON.parse(raw);
      if (hash_(pin + '|' + email) !== p.h) {
        p.tries++;
        logLogin_(email, 'Wrong PIN', a.device);
        if (p.tries >= PIN_TRIES) { c.remove(key); throw new Error('Too many wrong tries. Ask for a new PIN.'); }
        c.put(key, JSON.stringify(p), PIN_MINUTES * 60);
        throw new Error('Wrong PIN. ' + (PIN_TRIES - p.tries) + ' tries left.');
      }
      c.remove(key);
      var f = findUser_(email);
      if (!f.u || f.u.Status !== 'approved') throw new Error('Your access is not approved.');
      var token = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
      var now = new Date();
      append_('Sessions', { 'Token hash': hash_(token), 'Email': email, 'Created': now, 'Last seen': now,
                            'Expires': new Date(now.getTime() + SESSION_DAYS * DAY), 'Device': clean_(a.device, 120) });
      f.u['Last login'] = now;
      write_(f.t, f.u);
      logLogin_(email, 'Logged in', a.device);
      return { token: token, me: me_(f.u) };
    });
  }

  function logout(a) {
    var h = hash_(String(a.token)), t = read_('Sessions');
    var mine = t.rows.filter(function (r) { return r['Token hash'] === h; });
    cache_().remove('ses:' + h);
    deleteRows_(t, mine);
    return true;
  }

  function whoami(a, u) { return me_(u); }

  // ---------- users (admin) ----------
  function listUsers() {
    var counts = {};
    read_('Sessions').rows.forEach(function (r) {
      if (new Date(r.Expires).getTime() > Date.now()) counts[norm_(r.Email)] = (counts[norm_(r.Email)] || 0) + 1;
    });
    var order = { pending: 0, approved: 1, blocked: 2 };
    return read_('Users').rows.map(function (r) {
      var e = norm_(r.Email);
      return { email: e, name: String(r.Name || ''), role: r.Role || 'user', status: r.Status || 'pending',
               lastLogin: fmt_(r['Last login']), requested: fmt_(r['Requested at']),
               approvedBy: String(r['Approved by'] || ''), devices: counts[e] || 0 };
    }).sort(function (a, b) { return (order[a.status] - order[b.status]) || a.email.localeCompare(b.email); });
  }

  function welcome_(email) {
    mail_(email, 'You now have access to ' + NAME,
      'You can sign in to ' + NAME + ' here:\n' + appUrl_() + '\n\nSign in with this email address. A PIN will be emailed to you.');
  }

  function addUser(a, me) {
    var email = norm_(a.email);
    if (!validEmail_(email)) throw new Error('Enter a valid email address.');
    var role = a.role === 'admin' ? 'admin' : 'user';
    withLock_(function () {
      var f = findUser_(email);
      if (f.u) throw new Error('That email is already on the list.');
      append_('Users', { 'Email': email, 'Name': clean_(a.name, 80), 'Role': role, 'Status': 'approved',
                         'Requested at': new Date(), 'Approved by': norm_(me.Email) });
    });
    if (a.notify) welcome_(email);
    return listUsers();
  }

  function setUser(a, me) {
    var email = norm_(a.email), self = email === norm_(me.Email);
    var f = findUser_(email);
    if (!f.u) throw new Error('User not found.');
    var was = f.u.Status;
    if (a.status) {
      if (['approved', 'pending', 'blocked'].indexOf(a.status) < 0) throw new Error('Bad status.');
      if (self && a.status !== 'approved') throw new Error("You can't block yourself.");
      f.u.Status = a.status;
      if (a.status === 'approved' && was !== 'approved') f.u['Approved by'] = norm_(me.Email);
    }
    if (a.role) {
      if (['admin', 'user'].indexOf(a.role) < 0) throw new Error('Bad role.');
      if (self && a.role !== 'admin') throw new Error("You can't remove your own admin rights.");
      f.u.Role = a.role;
    }
    if (a.name !== undefined) f.u.Name = clean_(a.name, 80);
    write_(f.t, f.u);
    if (f.u.Status === 'blocked') revokeSessions_(email);
    if (a.status === 'approved' && was !== 'approved') {
      welcome_(email);
      logLogin_(email, 'Approved by ' + norm_(me.Email), '');
    }
    if (a.status === 'blocked' && was !== 'blocked') logLogin_(email, 'Blocked by ' + norm_(me.Email), '');
    return listUsers();
  }

  function removeUser(a, me) {
    var email = norm_(a.email);
    if (email === norm_(me.Email)) throw new Error("You can't remove yourself.");
    var f = findUser_(email);
    if (f.u) deleteRows_(f.t, [f.u]);
    revokeSessions_(email);
    logLogin_(email, 'Removed by ' + norm_(me.Email), '');
    return listUsers();
  }

  function signOutUser(a, me) {
    var n = revokeSessions_(norm_(a.email));
    logLogin_(norm_(a.email), 'Signed out of ' + n + ' device(s) by ' + norm_(me.Email), '');
    return listUsers();
  }

  function listLoginLog() {
    var rows = read_('Login log').rows.slice(-300).reverse();
    return rows.map(function (r) { return { time: fmt_(r.Time), email: String(r.Email || ''), event: String(r.Event || ''), device: String(r.Device || '') }; });
  }

  // ---------- Paymo API ----------
  function paymoKey_() {
    var k = props_().getProperty('PAYMO_KEY');
    if (!k) throw new Error('Add your Paymo API key on the Settings page first.');
    return k;
  }

  /** GET one Paymo list. Waits and retries when Paymo says "too many requests" (429). */
  function paymoGet_(path, params, key) {
    var qs = Object.keys(params || {}).map(function (k) { return k + '=' + encodeURIComponent(params[k]); }).join('&');
    var url = PAYMO + path + (qs ? '?' + qs : '');
    var opts = { muteHttpExceptions: true,
                 headers: { Authorization: 'Basic ' + Utilities.base64Encode((key || paymoKey_()) + ':x'), Accept: 'application/json' } };
    for (var attempt = 0; attempt < 5; attempt++) {
      var r = UrlFetchApp.fetch(url, opts), code = r.getResponseCode();
      if (code === 200) return JSON.parse(r.getContentText());
      if (code === 401 || code === 403) throw new Error('Paymo did not accept the API key (error ' + code + '). Check it on the Settings page.');
      if (code === 429 || code >= 500) {
        var hd = (r.getHeaders && r.getHeaders()) || {};
        var wait = Number(hd['Retry-After'] || hd['retry-after'] || 0) || (code === 429 ? 10 : 3);
        Utilities.sleep(Math.min(Math.max(wait, 1), 40) * 1000);
        continue;
      }
      throw new Error('Paymo error ' + code + ' on ' + path + ': ' + String(r.getContentText()).slice(0, 200));
    }
    throw new Error('Paymo kept refusing (' + path + '). It will try again on the next sync.');
  }
  function list_(path, key, params) {
    var j = paymoGet_(path, params, key), out = j[path.split('/')[0]];
    return Array.isArray(out) ? out : [];
  }
  /** Tries each set of params in turn (narrowest first). Bad-key errors stop right away. */
  function listTry_(path, key, tries) {
    var last;
    for (var i = 0; i < tries.length; i++) {
      try { return list_(path, key, tries[i]); }
      catch (e) { if (/API key/.test(e.message)) throw e; last = e; }
    }
    throw last;
  }

  /** Hourly rate for one time entry, following the project's hourly_billing_mode. */
  function rateFor_(project, task, user, companyRate) {
    var u = num_(user && user.price_per_hour), t = num_(task && task.price_per_hour),
        p = num_(project.price_per_hour), c = num_(companyRate);
    var mode = project.hourly_billing_mode;
    var order = mode === 'task' ? [t, u, p, c] : mode === 'project' ? [p, u, t, c] : mode === 'company' ? [c, u, t, p] : [u, t, p, c];
    for (var i = 0; i < order.length; i++) if (order[i] !== null) return order[i];
    return 0;
  }

  function entryHours_(e) {
    var secs = num_(e.duration);
    if (secs === null && e.start_time && e.end_time) secs = (Date.parse(e.end_time) - Date.parse(e.start_time)) / 1000;
    return secs > 0 ? secs / 3600 : 0;
  }
  function entryDay_(e) {
    if (e.date) return String(e.date).slice(0, 10);
    if (e.start_time) return Utilities.formatDate(new Date(e.start_time), TZ, 'yyyy-MM-dd');
    return '';
  }

  function words_(s) { return ' ' + String(s || '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim() + ' '; }

  /**
   * Every invoice line (not draft or void), with the project it belongs to. In order:
   * your own choice, Paymo's link (flat project, flat task, expense), the project name in the line,
   * a task name in the line, then the client's only open project. Otherwise it's left unmatched.
   * Amounts are before tax, with any invoice discount spread over the lines.
   */
  function matchLines_(d, projById, clientById, today) {
    var manual = d.matches || {}, projLink = {}, taskLink = {}, expById = {}, byClient = {}, tasksByProj = {};
    d.projects.forEach(function (p) {
      if (p.invoice_item_id) projLink[p.invoice_item_id] = p;
      (byClient[p.client_id] = byClient[p.client_id] || []).push(p);
    });
    d.tasks.forEach(function (t) {
      if (t.invoice_item_id) taskLink[t.invoice_item_id] = t;
      (tasksByProj[t.project_id] = tasksByProj[t.project_id] || []).push(t);
    });
    d.expenses.forEach(function (x) { expById[x.id] = x; });
    var flatTask = function (t) { var p = projById[t.project_id]; return t.flat_billing && p && !p.flat_billing ? t.id : null; };
    // after the project is known: a task named in the line (longest name wins)
    var taskIn = function (p, text) {
      var best = null;
      (tasksByProj[p.id] || []).forEach(function (t) {
        var w = words_(t.name);
        if (w.trim().length >= 3 && text.indexOf(w) >= 0 && (!best || w.length > words_(best.name).length)) best = t;
      });
      return best;
    };
    var out = [];
    d.invoices.forEach(function (inv) {
      if (inv.status === 'void' || !inv.date) return;
      var its = Array.isArray(inv.invoiceitems) ? inv.invoiceitems : [];
      var sum = its.reduce(function (a, it) { return a + n_(it.price_unit) * n_(it.quantity); }, 0);
      var billed = n_(inv.total) - n_(inv.tax_amount) - n_(inv.tax2_amount);
      var scale = sum ? billed / sum : 1;
      var day = String(inv.date).slice(0, 10);
      // a line can only be for a project that existed then (deposits may come up to a month before it's set up)
      var cands = (byClient[inv.client_id] || []).filter(function (p) {
        var made = String(p.created_on || '').slice(0, 10);
        return !made || day >= addMonths_(made, -1);
      });
      its.forEach(function (it) {
        var amt = money_(n_(it.price_unit) * n_(it.quantity) * scale);
        if (!amt) return;
        var text = words_((it.item || '') + ' ' + (it.description || '')), m = { p: null, by: 'Unmatched', task: null };
        var exp = it.expense_id ? expById[it.expense_id] : null;
        var man = manual[String(it.id)];
        if (it.expense_id) m = { p: null, by: 'Expense' };            // expenses are billed separately: left out
        else if (man) m = man === 'none' ? { p: null, by: 'Not a project' } : { p: projById[man] || null, by: 'You' };
        else if (projLink[it.id]) m = { p: projLink[it.id], by: 'Paymo link' };
        else if (taskLink[it.id]) m = { p: projById[taskLink[it.id].project_id], by: 'Paymo link', task: flatTask(taskLink[it.id]) };
        else {
          // project name in the line: the longest name wins; open projects win a tie
          var best = null;
          cands.forEach(function (p) {
            var w = words_(p.name);
            if (w.trim().length < 3 || text.indexOf(w) < 0) return;
            var bw = best ? words_(best.name).length : 0;
            if (!best || w.length > bw || (w.length === bw && String(p.created_on || '') > String(best.created_on || ''))) best = p;   // same name: the newest that existed
          });
          if (best) m = { p: best, by: 'Project name' };
          else {
            // task name in the line: only if it points to one project (open ones first)
            var hits = {}, hitTask = {};
            cands.forEach(function (p) {
              (tasksByProj[p.id] || []).forEach(function (t) {
                var w = words_(t.name);
                if (w.trim().length >= 4 && text.indexOf(w) >= 0) { hits[p.id] = p; hitTask[p.id] = hitTask[p.id] === undefined ? t : null; }
              });
            });
            var ids = Object.keys(hits), open = ids.filter(function (id) { return hits[id].active !== false; });
            var pick = ids.length === 1 ? ids[0] : open.length === 1 ? open[0] : null;
            if (pick) m = { p: hits[pick], by: 'Task name', task: hitTask[pick] ? flatTask(hitTask[pick]) : null };
            else if (!exp) {
              var opens = cands.filter(function (p) { return p.active !== false && p.billable; });
              var allOpen = (byClient[inv.client_id] || []).filter(function (p) { return p.active !== false && p.billable; });
              if (opens.length === 1 && allOpen.length === 1) m = { p: opens[0], by: 'Only open project' };
            }
          }
        }
        if (m.p && !m.task && !it.expense_id) { var tk = taskIn(m.p, text); if (tk) m.task = flatTask(tk); }
        out.push({ 'Item ID': it.id, 'Invoice ID': inv.id, 'Number': String(inv.number || ''), 'Date': day, 'Month': day.slice(0, 7),
                   'Client ID': inv.client_id || '', 'Client': (clientById[inv.client_id] || {}).name || '',
                   'Item': clean_(String(it.item || '') + (it.description ? ' - ' + it.description : ''), 200), 'Amount': amt,
                   'Project ID': m.p ? m.p.id : '', 'Project': m.p ? m.p.name || '' : '', 'Task ID': m.task || '',
                   'Matched by': m.by, 'Expense': !!it.expense_id, _flatTask: m.task || null, _time: /total hours/i.test(text) });
      });
    });
    return out;
  }

  /**
   * Pure calculation: Paymo data in, sheet rows out. Kept separate so it can be tested without Paymo.
   * d = { company, clients, projects, tasks, users, entries, expenses, invoices }
   */
  function compute_(d, today) {
    var year = today.slice(0, 4);
    var companyRate = d.company && d.company.default_price_per_hour;
    var clientById = {}, projById = {}, taskById = {}, userById = {};
    d.clients.forEach(function (c) { clientById[c.id] = c; });
    d.projects.forEach(function (p) { projById[p.id] = p; });
    d.tasks.forEach(function (t) { taskById[t.id] = t; });
    d.users.forEach(function (u) { userById[u.id] = u; });

    var P = {};                                   // project id -> summary
    function proj_(id) {
      if (P[id]) return P[id];
      var p = projById[id];
      if (!p) return null;
      var type = !p.billable ? 'Non-billable' : p.flat_billing ? 'Flat rate' : 'Hourly';
      P[id] = { 'Paymo ID': p.id, 'Name': p.name || ('Project ' + p.id), 'Client ID': p.client_id || '',
                'Client': (clientById[p.client_id] || {}).name || (p.client_id ? 'Client ' + p.client_id : 'No client'),
                'Active': p.active !== false, 'Type': type,
                'Hourly rate': type === 'Hourly' ? (num_(p.price_per_hour) === null ? '' : num_(p.price_per_hour)) : '',
                'Flat price': type === 'Flat rate' ? n_(p.price) : '',
                'Unbilled hours': 0, 'Unbilled time': 0, 'Unbilled flat': 0, 'Unbilled expenses': 0, 'Unbilled total': 0,
                'Oldest unbilled': '', 'Newest unbilled': '', 'Note': '', 'Billed so far': 0 };
      return P[id];
    }
    function seen_(s, day) {
      if (!day) return;
      if (!s['Oldest unbilled'] || day < s['Oldest unbilled']) s['Oldest unbilled'] = day;
      if (!s['Newest unbilled'] || day > s['Newest unbilled']) s['Newest unbilled'] = day;
    }
    // only open projects count: archived ones in Paymo are left out completely
    function open_(p) { return !!p && p.active !== false; }
    // every open billable project gets a row, even with nothing unbilled
    d.projects.forEach(function (p) { if (p.billable && open_(p)) proj_(p.id); });

    // time: unbilled entries on billable, time-based tasks of hourly projects
    var time = {}, skipped = { hours: 0, noTask: 0 };
    d.entries.forEach(function (e) {
      if (e.billed) return;
      var p = projById[e.project_id];
      if (!open_(p) || !p.billable || p.flat_billing) return;
      var t = taskById[e.task_id];
      var hrs = entryHours_(e);
      if (!hrs) return;
      if (!t) { skipped.noTask += hrs; return; }
      if (!t.billable || t.flat_billing) return;
      var rate = rateFor_(p, t, userById[e.user_id], companyRate);
      var day = entryDay_(e), s = proj_(p.id);
      var user = userById[e.user_id] ? userById[e.user_id].name : (e.user_id ? 'User ' + e.user_id : '');
      var k = [p.id, t.id, e.user_id, day.slice(0, 7), rate].join('|');
      if (!time[k]) time[k] = { 'Project ID': p.id, 'Task ID': t.id, 'Task': t.name || '', 'User': user, 'Month': day.slice(0, 7), 'Hours': 0, 'Rate': rate, 'Amount': 0 };
      time[k].Hours += hrs;
      time[k].Amount += hrs * rate;
      s['Unbilled hours'] += hrs;
      s['Unbilled time'] += hrs * rate;
      if (!rate) s.Note = 'Some time has no hourly rate set in Paymo.';
      seen_(s, day);
    });

    // ---- invoice lines -> projects ----
    var L = matchLines_(d, projById, clientById, today);
    var billedFlat = {}, billedTask = {}, billedAll = {}, expOn = {};
    L.forEach(function (l) { if (l.Expense) expOn[l['Invoice ID']] = (expOn[l['Invoice ID']] || 0) + l.Amount; });
    L.forEach(function (l) {
      if (!l['Project ID'] || l.Expense) return;
      billedAll[l['Project ID']] = (billedAll[l['Project ID']] || 0) + l.Amount;
      if (l._flatTask) billedTask[l._flatTask] = (billedTask[l._flatTask] || 0) + l.Amount;
      else if (!l._time) billedFlat[l['Project ID']] = (billedFlat[l['Project ID']] || 0) + l.Amount;   // time lines are already counted by Paymo
    });

    var items = [];
    // flat-rate projects not invoiced yet
    d.projects.forEach(function (p) {
      if (!open_(p) || !p.billable || !p.flat_billing || p.invoiced) return;
      var amt = money_(Math.max(0, n_(p.price) - (billedFlat[p.id] || 0)));   // minus deposits / progress bills
      if (!amt) return;
      var s = proj_(p.id);
      s['Unbilled flat'] += amt;
      items.push({ 'Kind': 'Flat project', 'Project ID': p.id, 'Client ID': p.client_id || '', 'Paymo ID': p.id,
                   'Name': p.name || '', 'Date': String(p.created_on || '').slice(0, 10), 'Amount': amt });
      seen_(s, String(p.created_on || '').slice(0, 10));
    });
    // flat-rate tasks inside hourly projects: price minus what was billed on the task; other billing on the
    // project (not time, not tied to a task) comes off its flat tasks, oldest task first
    var flatPrice = function (t) {
      var c = [t.estimated_price, t.price, t.flat_price, t.price_per_hour];
      for (var i = 0; i < c.length; i++) { var v = num_(c[i]); if (v !== null && v > 0) return v; }
      return 0;
    };
    var taskRows = [], pool = {};
    d.projects.forEach(function (p) { if (p.billable && !p.flat_billing) pool[p.id] = billedFlat[p.id] || 0; });
    d.tasks.slice().sort(function (a, b) { return String(a.created_on || '') < String(b.created_on || '') ? -1 : 1; }).forEach(function (t) {
      var p = projById[t.project_id];
      if (!open_(p) || !p.billable || p.flat_billing) return;
      var kind = !t.billable ? 'Non-billable' : t.flat_billing ? 'Flat rate' : 'Hourly';
      var price = kind === 'Flat rate' ? flatPrice(t) : 0, billed = money_(billedTask[t.id] || 0), left = 0;
      if (kind === 'Flat rate' && !t.invoiced) {
        left = Math.max(0, price - billed);
        var take = Math.min(left, pool[p.id] || 0);
        left -= take; pool[p.id] = (pool[p.id] || 0) - take; billed = money_(billed + take);
        left = money_(left);
      }
      taskRows.push({ 'Project ID': p.id, 'Task ID': t.id, 'Name': t.name || '', 'Kind': kind, 'Price': kind === 'Flat rate' ? price : '',
                      'Billed': billed, 'Unbilled': left, 'Invoiced in Paymo': !!t.invoiced });
      if (!left) return;
      var s = proj_(p.id);
      s['Unbilled flat'] += left;
      items.push({ 'Kind': 'Flat task', 'Project ID': p.id, 'Client ID': p.client_id || '', 'Paymo ID': t.id,
                   'Name': t.name || '', 'Date': String(t.created_on || '').slice(0, 10), 'Amount': left });
      seen_(s, String(t.created_on || '').slice(0, 10));
    });
    // expenses are left out completely (billed separately)
    var currency = (d.company && d.company.default_currency) || 'USD', otherCur = 0;
    var projects = Object.keys(P).map(function (id) {
      var s = P[id];
      s['Billed so far'] = money_(billedAll[id] || 0);
      s['Unbilled hours'] = Math.round(s['Unbilled hours'] * 100) / 100;
      ['Unbilled time', 'Unbilled flat', 'Unbilled expenses'].forEach(function (k) { s[k] = money_(s[k]); });
      s['Unbilled total'] = money_(s['Unbilled time'] + s['Unbilled flat'] + s['Unbilled expenses']);
      return s;
    }).sort(function (a, b) { return b['Unbilled total'] - a['Unbilled total'] || String(a.Name).localeCompare(String(b.Name)); });

    // clients: unbilled + last invoice
    var C = {};
    d.clients.forEach(function (c) {
      C[c.id] = { 'Paymo ID': c.id, 'Name': c.name || ('Client ' + c.id), 'Active': c.active !== false, 'Unbilled': 0,
                  'Last invoice date': '', 'Last invoice #': '', 'Last invoice total': '', 'Invoiced this year': 0 };
    });
    projects.forEach(function (p) { if (C[p['Client ID']]) C[p['Client ID']].Unbilled += p['Unbilled total']; });
    items.forEach(function (it) {             // expenses with a client but no project
      if (!it['Project ID'] && C[it['Client ID']]) C[it['Client ID']].Unbilled += it.Amount;
    });
    d.invoices.forEach(function (inv) {
      var c = C[inv.client_id];
      if (!c || inv.status === 'void') return;
      var day = String(inv.date || '').slice(0, 10);
      if (day.slice(0, 4) === year) c['Invoiced this year'] += n_(inv.total) - n_(inv.tax_amount) - n_(inv.tax2_amount) - (expOn[inv.id] || 0);
      if (!c['Last invoice date'] || day > c['Last invoice date']) {
        c['Last invoice date'] = day; c['Last invoice #'] = String(inv.number || ''); c['Last invoice total'] = money_(inv.total);
      }
    });
    // invoices (not draft, not void): what was billed, before tax, without expense lines
    var invRows = d.invoices.filter(function (inv) { return inv.status !== 'void' && inv.date; })
      .map(function (inv) {
        var billed = n_(inv.total) - n_(inv.tax_amount) - n_(inv.tax2_amount);
        if (inv.total === undefined && inv.subtotal !== undefined) billed = n_(inv.subtotal);
        billed -= expOn[inv.id] || 0;
        return { 'Paymo ID': inv.id, 'Number': String(inv.number || ''), 'Client ID': inv.client_id || '',
                 'Client': (clientById[inv.client_id] || {}).name || '', 'Date': String(inv.date).slice(0, 10),
                 'Month': String(inv.date).slice(0, 7), 'Status': inv.status || '', 'Billed': money_(billed), 'Total': money_(inv.total) };
      }).sort(function (a, b) { return a.Date < b.Date ? 1 : -1; });
    var clients = Object.keys(C).map(function (id) {
      var c = C[id];
      c.Unbilled = money_(c.Unbilled); c['Invoiced this year'] = money_(c['Invoiced this year']);
      return c;
    }).sort(function (a, b) { return b.Unbilled - a.Unbilled || String(a.Name).localeCompare(String(b.Name)); });

    var timeRows = Object.keys(time).map(function (k) {
      var r = time[k]; r.Hours = Math.round(r.Hours * 100) / 100; r.Amount = money_(r.Amount); return r;
    });
    var lineRows = L.map(function (l) { delete l._flatTask; delete l._time; return l; });
    return { projects: projects, clients: clients, time: timeRows, items: items, invoices: invRows, lines: lineRows, tasks: taskRows,
             stats: { currency: currency, skippedHours: Math.round(skipped.noTask * 100) / 100, otherCurrency: otherCur,
                      entries: d.entries.length } };
  }

  /** Pull everything from Paymo and rewrite the synced tabs. */
  function sync_() {
    var key = paymoKey_(), started = Date.now();
    var company = (paymoGet_('company', {}, key) || {}).company || {};
    var clients = list_('clients', key);
    var projects = list_('projects', key);
    var users = list_('users', key);
    var tasks = listTry_('tasks', key, [{ where: 'billable=true' }, {}]);
    var expenses = [];                                          // expenses are left out (billed separately)
    var since = (Number(today_().slice(0, 4)) - 3) + '-01-01';
    var invoices = [];
    try { invoices = listTry_('invoices', key, [{ where: 'date>=' + since, include: 'invoiceitems' }, { include: 'invoiceitems' }]); }
    catch (e) { if (/API key/.test(e.message)) throw e; logError('Could not read invoices (last-invoice dates skipped): ' + e.message); }

    // unbilled time: one request per client that has hourly billable projects
    var hourly = projects.filter(function (p) { return p.billable && !p.flat_billing && p.active !== false; });
    // every task of open hourly projects, asked for per project so none are left out
    var haveT = {};
    tasks.forEach(function (t) { haveT[t.id] = 1; });
    hourly.forEach(function (p) {
      try {
        list_('tasks', key, { where: 'project_id=' + p.id }).forEach(function (t) { if (!haveT[t.id]) { tasks.push(t); haveT[t.id] = 1; } });
      } catch (e) { if (/API key/.test(e.message)) throw e; }
    });
    var clientIds = {}, noClient = [];
    hourly.forEach(function (p) { if (p.client_id) clientIds[p.client_id] = 1; else noClient.push(p.id); });
    var entries = [];
    Object.keys(clientIds).forEach(function (cid) {
      entries = entries.concat(listTry_('entries', key, [{ where: 'client_id=' + cid + ' and billed=false' }, { where: 'client_id=' + cid }]));
    });
    noClient.forEach(function (pid) {
      entries = entries.concat(listTry_('entries', key, [{ where: 'project_id=' + pid + ' and billed=false' }, { where: 'project_id=' + pid }]));
    });

    // tasks Paymo left out of the list (e.g. on archived projects): ask for them by id
    var have = {};
    tasks.forEach(function (t) { have[t.id] = 1; });
    var missing = {};
    var hourlyIds = {};
    hourly.forEach(function (p) { hourlyIds[p.id] = 1; });
    entries.forEach(function (e) { if (!e.billed && e.task_id && hourlyIds[e.project_id] && !have[e.task_id]) missing[e.task_id] = 1; });
    var ids = Object.keys(missing);
    for (var i = 0; i < ids.length; i += 100) {
      listTry_('tasks', key, [{ where: 'id in (' + ids.slice(i, i + 100).join(',') + ')' }]).forEach(function (t) { if (!have[t.id]) { tasks.push(t); have[t.id] = 1; } });
    }

    var matches = {};
    read_('Line matches').rows.forEach(function (m) { if (m['Item ID'] !== '') matches[String(m['Item ID'])] = String(m['Project ID'] || 'none'); });
    var r = compute_({ matches: matches, company: company, clients: clients, projects: projects, tasks: tasks, users: users,
                       entries: entries, expenses: expenses, invoices: invoices }, today_());
    withLock_(function () {
      replace_('Projects', r.projects);
      replace_('Clients', r.clients);
      replace_('Unbilled time', r.time);
      replace_('Unbilled items', r.items);
      replace_('Invoices', r.invoices);
      replace_('Invoice lines', r.lines);
      replace_('Tasks', r.tasks);
    });

    var stats = r.stats;
    stats.projects = r.projects.length; stats.clients = r.clients.length; stats.seconds = Math.round((Date.now() - started) / 1000);
    var p = props_();
    p.setProperty('LAST_SYNC', String(Date.now()));
    p.setProperty('LAST_SYNC_STATS', JSON.stringify(stats));
    p.setProperty('COMPANY', String(company.name || ''));
    p.setProperty('SYNC_RULES', String(RULES));
    p.deleteProperty('LAST_ERROR');
    return stats;
  }

  /** Runs from the timer. Skips quietly if a sync is already running or it's not time yet. */
  function syncPaymo(force) {
    var p = props_();
    if (!p.getProperty('PAYMO_KEY')) { if (force === true) paymoKey_(); return 'No Paymo API key yet.'; }
    if (force !== true) {
      var every = settings_().every, last = Number(p.getProperty('LAST_SYNC') || 0);
      var stale = Number(p.getProperty('SYNC_RULES') || 0) !== RULES || !!p.getProperty('SYNC_SOON');
      if (!stale && Date.now() - last < every * 3600000 - 5 * 60000) return 'Not time yet.';
    }
    // one sync at a time, without holding the page's lock while waiting on Paymo
    var running = Number(p.getProperty('SYNC_RUNNING') || 0);
    if (running && Date.now() - running < 6 * 60000) { if (force === true) throw new Error('A sync is already running. Try again in a minute.'); return 'A sync is already running.'; }
    p.setProperty('SYNC_RUNNING', String(Date.now()));
    try {
      var soon = p.getProperty('SYNC_SOON');
      var s = sync_();
      if (p.getProperty('SYNC_SOON') === soon) p.deleteProperty('SYNC_SOON');   // a newer request waits for its own run
      var tid = p.getProperty('SOON_TRIGGER');
      if (tid && p.getProperty('SYNC_SOON') === null) {
        ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getUniqueId && t.getUniqueId() === tid) ScriptApp.deleteTrigger(t); });
        p.deleteProperty('SOON_TRIGGER');
      }
      lockTargets_(null, false);
      cache_().remove('dash' + VERSION);
      return s;
    } catch (e) {
      var m = String(e && e.message || e);
      p.setProperty('LAST_ERROR', fmt_(new Date()) + ': ' + m);
      logError('Sync failed: ' + m);
      if (force === true) throw e;
      return 'Sync failed: ' + m;
    } finally { p.deleteProperty('SYNC_RUNNING'); }
  }

  // ---------- settings (admin) ----------
  function settings_() {
    var map = {};
    read_('Settings').rows.forEach(function (r) { map[r.Setting] = r.Value; });
    var every = Number(map['Sync every (hours)']) || 1;
    var link = String(map['Paymo project link'] || SETTINGS[3][1]);
    if (link === 'https://app.paymoapp.com/#Paymo.module.projectdetails/{id}') link = SETTINGS[3][1];   // the first guess was wrong
    return { months: Math.min(36, Math.max(3, Number(map['Forecast months']) || 12)),
             oldDays: Number(map['Old after (days)']) || 60,
             every: [1, 2, 4, 6, 8, 12].indexOf(every) >= 0 ? every : 1,
             goal: map['Monthly goal'] === undefined || map['Monthly goal'] === '' ? 90000 : n_(map['Monthly goal']),
             link: /^https:\/\/[^\s]+\{id\}/.test(link) ? link : SETTINGS[3][1] };
  }
  function syncInfo_() {
    var p = props_(), last = Number(p.getProperty('LAST_SYNC') || 0), stats = {};
    try { stats = JSON.parse(p.getProperty('LAST_SYNC_STATS') || '{}'); } catch (e) {}
    return { last: last ? fmt_(new Date(last)) : '', lastMs: last, stats: stats, error: p.getProperty('LAST_ERROR') || '',
             company: p.getProperty('COMPANY') || '', hasKey: !!p.getProperty('PAYMO_KEY'),
             outdated: !!last && Number(p.getProperty('SYNC_RULES') || 0) !== RULES, pending: !!p.getProperty('SYNC_SOON') };
  }
  function getSettings() {
    var s = settings_(), p = props_(), k = p.getProperty('PAYMO_KEY') || '';
    return { months: s.months, oldDays: s.oldDays, every: s.every, link: s.link, goal: s.goal, key: k ? '••••' + k.slice(-4) : '', version: VERSION, updates: UPDATES,
             sync: syncInfo_(), siteUrl: appUrl_(),
             errors: read_('Log').rows.slice(-20).reverse().map(function (r) { return { time: fmt_(r.Time), msg: String(r.Message || '') }; }) };
  }
  function saveSettings(a) {
    var v = { 'Forecast months': [a.months, 3, 36], 'Old after (days)': [a.oldDays, 1, 3650], 'Sync every (hours)': [a.every, 1, 12] };
    Object.keys(v).forEach(function (k) {
      var n = Number(v[k][0]);
      if (isNaN(n) || n < v[k][1] || n > v[k][2]) throw new Error(k + ' must be between ' + v[k][1] + ' and ' + v[k][2] + '.');
    });
    if ([1, 2, 4, 6, 8, 12].indexOf(Number(a.every)) < 0) throw new Error('Sync every (hours) must be 1, 2, 4, 6, 8 or 12.');
    if (a.goal !== undefined) {
      var gv = Number(String(a.goal).replace(/[$,\s]/g, ''));
      if (isNaN(gv) || gv < 0) throw new Error('Type the monthly goal as a number.');
      var st = read_('Settings'), gr = st.rows.filter(function (r) { return r.Setting === 'Monthly goal'; })[0];
      if (gr) { gr.Value = money_(gv); write_(st, gr); } else append_('Settings', { 'Setting': 'Monthly goal', 'Value': money_(gv), 'What it means': SETTINGS[4][2] });
    }
    var link = a.link === undefined ? null : String(a.link).trim();
    if (link !== null && !/^https:\/\/[^\s]+\{id\}/.test(link)) throw new Error('The Paymo link must start with https:// and contain {id}.');
    var t = read_('Settings'), hadLink = false;
    t.rows.forEach(function (r) {
      if (v[r.Setting]) { r.Value = Number(v[r.Setting][0]); write_(t, r); }
      if (r.Setting === 'Paymo project link') { hadLink = true; if (link !== null) { r.Value = link; write_(t, r); } }
    });
    if (!hadLink && link !== null) append_('Settings', { 'Setting': 'Paymo project link', 'Value': link, 'What it means': SETTINGS[3][2] });
    cache_().remove('dash' + VERSION);
    return getSettings();
  }
  /** Checks the key with Paymo before saving it. */
  function saveKey(a, me) {
    var k = String(a.key || '').trim();
    if (k.length < 10 || /\s/.test(k)) throw new Error('That does not look like a Paymo API key.');
    var co = (paymoGet_('company', {}, k) || {}).company || {};
    props_().setProperty('PAYMO_KEY', k);
    props_().setProperty('COMPANY', String(co.name || ''));
    logError('Paymo API key changed by ' + norm_(me.Email) + ' (company: ' + (co.name || '?') + ').');
    return { company: co.name || '', settings: getSettings() };
  }
  /** Refresh button (any user): pull from Paymo now, unless that happened in the last minute. */
  function refresh() {
    var last = Number(props_().getProperty('LAST_SYNC') || 0);
    if (Date.now() - last < 60000) return { fresh: true };
    var s = syncPaymo(true);
    return { stats: s };
  }
  /** A month's own goal ('' goes back to the default). */
  function saveGoal(a, me) {
    var m = String(a.month || '');
    if (!/^\d{4}-\d{2}$/.test(m)) throw new Error('Pick a month.');
    var g = String(a.goal == null ? '' : a.goal).replace(/[$,\s]/g, '');
    if (g !== '' && (isNaN(Number(g)) || Number(g) < 0 || Number(g) > 1e10)) throw new Error('Type the goal as a number.');
    withLock_(function () {
      var t = read_('Goals'), row = t.rows.filter(function (r) { return mstr_(r.Month) === m; })[0];
      if (g === '') { if (row) deleteRows_(t, [row]); return; }
      var o = { 'Month': "'" + m, 'Goal': money_(Number(g)), 'Set by': norm_(me.Email), 'Set at': new Date() };
      if (row) { o._row = row._row; write_(t, o); } else append_('Goals', o);
    });
    cache_().remove('dash' + VERSION);
    return dashboard();
  }
  function syncNow() {
    var s = syncPaymo(true);
    return { stats: s, settings: getSettings() };
  }

  // ---------- projections (billing plans) ----------
  /** Older plans (one date / repeating / milestones) become a list of bills. */
  function toBills_(old) {
    var m = old.method;
    if (m === 'once') return [{ date: old.date, kind: old.amount === null ? 'rest' : 'amount', value: old.amount, every: 0 }];
    if (m === 'monthly') {
      if (old.amount !== null) return [{ date: old.date, kind: 'amount', value: old.amount, every: old.every || 1, until: old.count ? 'count' : 'done', count: old.count }];
      return [{ date: old.date, kind: 'pct', value: 100 / old.count, every: old.every || 1, until: 'count', count: old.count }];
    }
    if (m === 'milestones') return old.milestones.map(function (x) {
      return { date: x.date, kind: x.pct !== null && x.pct !== undefined ? 'pct' : 'amount', value: x.pct !== null && x.pct !== undefined ? x.pct : n_(x.amount), every: 0, label: x.label || '' };
    });
    return [];
  }

  function readPlans_() {
    var out = {};
    read_('Projections').rows.forEach(function (r) {
      var id = String(r['Project ID']), m = String(r.Method || '');
      if (!id || METHODS.indexOf(m) < 0) return;
      var plan = { method: m === 'hold' ? 'hold' : 'bills', date: m === 'hold' ? dstr_(r.Date) : '', bills: [], notes: String(r.Notes || ''),
                   updatedBy: String(r['Updated by'] || ''), updatedAt: fmt_(r['Updated at']) };
      var js = function (v) { try { var x = JSON.parse(String(v || '[]')); return Array.isArray(x) ? x : []; } catch (e) { return []; } };
      if (m === 'bills' || m === 'hold') plan.bills = js(r.Bills);
      else plan.bills = toBills_({ method: m, date: dstr_(r.Date), every: Number(r['Every (months)']) || 1,
                                   count: r.Count === '' ? null : Number(r.Count) || null,
                                   amount: r.Amount === '' || r.Amount === null ? null : Number(r.Amount), milestones: js(r.Milestones) });
      plan.bills.forEach(function (b, k) { if (!b.id) b.id = 'b' + (k + 1); });
      out[id] = plan;
    });
    return out;
  }

  function cleanBill_(x, i) {
    var n = 'Bill ' + (i + 1) + ': ';
    var b = { id: String(x.id || '').replace(/[^\w-]/g, '').slice(0, 20) || ('b' + Date.now().toString(36) + i),
              date: dstr_(x.date), kind: String(x.kind || 'amount'), value: null, every: Number(x.every) || 0,
              until: x.until === 'count' ? 'count' : 'done', count: null, label: clean_(x.label, 60) };
    if (!b.date) throw new Error(n + 'pick a date.');
    if (['amount', 'pct', 'rest'].indexOf(b.kind) < 0) throw new Error(n + 'pick how much.');
    if (EVERY.indexOf(b.every) < 0) throw new Error(n + 'pick how often it repeats.');
    if (b.kind !== 'rest') {
      var v = Number(String(x.value == null ? '' : x.value).replace(/[$,%\s]/g, ''));
      if (String(x.value == null ? '' : x.value).trim() === '' || isNaN(v) || v <= 0) throw new Error(n + 'type ' + (b.kind === 'pct' ? 'a percent.' : 'an amount.'));
      if (b.kind === 'pct' && v > 100) throw new Error(n + 'the percent must be 100 or less.');
      if (v > 1e9) throw new Error(n + 'that amount is too big.');
      b.value = b.kind === 'pct' ? Math.round(v * 1000) / 1000 : money_(v);
    }
    if (b.every) {
      if (b.kind === 'rest') throw new Error(n + '"everything left" can\'t repeat. Use a set amount or a percent.');
      if (b.until === 'count') {
        var c = Number(x.count);
        if (!(c >= 1) || c > 120 || Math.floor(c) !== c) throw new Error(n + 'number of bills must be a whole number from 1 to 120.');
        b.count = c;
      }
    } else { b.until = ''; }
    // changes to single months of a repeating bill: { 'yyyy-mm-dd': { a: amount|null, d: newDate|'', skip: true|false } }
    b.overrides = {};
    if (b.every && x.overrides && typeof x.overrides === 'object') {
      Object.keys(x.overrides).slice(0, 240).forEach(function (k) {
        var o = x.overrides[k] || {}, key = dstr_(k);
        if (!key) return;
        var a = o.a === '' || o.a === null || o.a === undefined ? null : Number(String(o.a).replace(/[$,\s]/g, ''));
        if (a !== null && (isNaN(a) || a < 0 || a > 1e9)) throw new Error(n + 'type the amount as a number.');
        var oo = { a: a === null ? null : money_(a), d: dstr_(o.d), skip: !!o.skip };
        if (oo.a !== null || oo.d || oo.skip) b.overrides[key] = oo;
      });
    }
    return b;
  }

  function cleanPlan_(a) {
    var m = String(a.method || '');
    if (m === 'none') return null;
    if (METHODS.indexOf(m) < 0) throw new Error('Pick how this project will be billed.');
    var p = { method: m === 'hold' ? 'hold' : 'bills', date: '', bills: [], notes: clean_(a.notes, 500) };
    if (m === 'hold') {
      p.date = dstr_(a.date);                     // optional "look again on"
      if (Array.isArray(a.bills)) p.bills = a.bills.slice(0, 40).map(cleanBill_);   // kept for when it comes off hold
      return p;
    }
    if (m === 'bills') {
      var list = Array.isArray(a.bills) ? a.bills : [];
      if (list.length > 40) throw new Error('Up to 40 bills per project.');
      p.bills = list.map(cleanBill_).sort(function (x, y) { return x.date < y.date ? -1 : x.date > y.date ? 1 : 0; });
      if (!p.bills.length && !p.notes) return null;
      return p;
    }
    // older one-plan forms (still accepted)
    var date = dstr_(a.date), amount = a.amount === '' || a.amount === null || a.amount === undefined ? null : Number(a.amount);
    if (amount !== null && (isNaN(amount) || amount < 0 || amount > 1e9)) throw new Error('Type the amount as a number.');
    var old = { method: m, date: date, every: 1, count: null, amount: amount, milestones: [] };
    if (m === 'once') {
      if (!date) throw new Error('Pick the date you expect to bill.');
    } else if (m === 'monthly') {
      if (!date) throw new Error('Pick the date of the first bill.');
      var every = Number(a.every) || 1, count = a.count === '' || a.count == null ? null : Number(a.count);
      if ([1, 2, 3, 4, 6, 12].indexOf(every) < 0) throw new Error('Pick how often to bill.');
      if (count !== null && (!(count >= 1) || count > 120 || Math.floor(count) !== count)) throw new Error('Number of bills must be a whole number from 1 to 120.');
      if (amount === null && count === null) throw new Error('Type an amount per bill, or how many bills to split the unbilled into.');
      old.every = every; old.count = count;
    } else if (m === 'milestones') {
      var ms = Array.isArray(a.milestones) ? a.milestones : [];
      if (!ms.length) throw new Error('Add at least one milestone.');
      old.milestones = ms.map(function (x, i) {
        var d = dstr_(x.date), pct = x.pct === '' || x.pct == null ? null : Number(x.pct), amt = x.amount === '' || x.amount == null ? null : Number(x.amount);
        if (!d) throw new Error('Milestone ' + (i + 1) + ' needs a date.');
        if (pct !== null && (isNaN(pct) || pct <= 0 || pct > 100)) throw new Error('Milestone ' + (i + 1) + ': percent must be between 1 and 100.');
        if (pct === null && (amt === null || isNaN(amt) || amt <= 0)) throw new Error('Milestone ' + (i + 1) + ' needs an amount or a percent.');
        return { date: d, pct: pct, amount: pct === null ? money_(amt) : null, label: clean_(x.label, 60) };
      });
      if (old.milestones.reduce(function (t, x) { return t + (x.pct || 0); }, 0) > 100.001) throw new Error('The percents add up to more than 100.');
    }
    p.bills = toBills_(old).map(cleanBill_).sort(function (x, y) { return x.date < y.date ? -1 : x.date > y.date ? 1 : 0; });
    return p;
  }

  function savePlan(a, me) {
    var id = String(a.projectId || '');
    var proj = read_('Projects').rows.filter(function (r) { return String(r['Paymo ID']) === id; })[0];
    if (!proj) throw new Error('That project is not in the last Paymo sync.');
    var plan = cleanPlan_(a.plan || {});
    withLock_(function () {
      var t = read_('Projections'), row = t.rows.filter(function (r) { return String(r['Project ID']) === id; })[0];
      if (!plan) { if (row) deleteRows_(t, [row]); return; }
      var o = { 'Project ID': Number(id) || id, 'Project': clean_(proj.Name, 120), 'Method': plan.method,
                'Date': plan.date, 'Every (months)': '', 'Count': '', 'Amount': '', 'Milestones': '', 'Notes': plan.notes,
                'Updated by': norm_(me.Email), 'Updated at': new Date(), 'Bills': JSON.stringify(plan.bills) };
      if (row) { o._row = row._row; write_(t, o); } else append_('Projections', o);
    });
    lockTargets_(id);
    cache_().remove('dash' + VERSION);
    return project({ id: id });
  }

  /**
   * Dated bills a plan expects, given what's unbilled now. Bills are worked through in date order;
   * "everything left" and "until it's all billed" use what the earlier bills haven't covered.
   * Repeats in past months drop off (they were billed or show up as a missed month target).
   */
  function planItems_(plan, unbilled, horizonEnd, cur) {
    var out = [], left = unbilled;
    if (!plan || plan.method !== 'bills') return out;
    cur = cur || '0000-00';
    plan.bills.slice().sort(function (x, y) { return x.date < y.date ? -1 : 1; }).forEach(function (b) {
      var each = b.kind === 'pct' ? unbilled * b.value / 100 : n_(b.value);
      if (!b.every) {
        var amt = b.kind === 'rest' ? Math.max(0, left) : each;
        out.push({ date: b.date, amount: amt, label: b.label || '', bill: b.id });
        left -= amt;
        return;
      }
      var ov = b.overrides || {};
      for (var i = 0; i < 240; i++) {
        if (b.until === 'count' && i >= b.count) break;
        if (b.until !== 'count' && left <= 0.005) break;
        var d = addMonths_(b.date, i * b.every), o = ov[d] || {};
        if (o.skip) continue;
        var when = o.d || d;
        if (when.slice(0, 7) < cur) continue;
        var a = o.a !== null && o.a !== undefined ? o.a : b.until === 'count' ? each : Math.min(each, left);
        // don't leave a few cents for another month: put a tiny leftover on this bill
        if (b.until !== 'count' && (o.a === null || o.a === undefined) && left - a > 0.005 && left - a < Math.max(1, each * 0.01)) a = left;
        out.push({ date: when, amount: a, label: b.label || '', bill: b.id, key: d, repeat: true, changed: !!(o.a !== null && o.a !== undefined || o.d) });
        left -= a;
      }
    });
    return out;
  }

  /** Spreads one project's unbilled over the forecast months. Adds byMonth/overdue/later/notPlanned/hold. */
  function forecastProject_(p, plan, months, today) {
    var cur = months[0], end = months[months.length - 1];
    p.byMonth = months.map(function () { return 0; });
    p.overdue = 0; p.later = 0; p.notPlanned = 0; p.hold = 0; p.planned = 0; p.next = null; p.missedItems = []; p.thisMonth = [];
    if (!plan) { p.notPlanned = p.unbilled; return p; }
    if (plan.method === 'hold') { p.hold = p.unbilled; return p; }
    var over = 0;
    planItems_(plan, p.unbilled, end, cur).forEach(function (it) {
      if (!(it.amount > 0)) return;
      var m = it.date.slice(0, 7);
      if (it.repeat) { if (m < cur) return; }
      else if (m < cur) { over += it.amount; p.missedItems.push({ date: it.date, amount: money_(it.amount), label: it.label || '', bill: it.bill }); return; }
      if (m > end) { p.later += it.amount; return; }
      p.byMonth[months.indexOf(m)] += it.amount;
      if (m === cur) p.thisMonth.push({ date: it.date, amount: money_(it.amount), label: it.label || '' });
      p.planned += it.amount;
      if (!p.next || it.date < p.next.date) p.next = { date: it.date, amount: money_(it.amount) };
    });
    p.overdue = Math.min(over, p.unbilled);
    if (!p.overdue) p.missedItems = [];
    p.notPlanned = Math.max(0, p.unbilled - p.overdue - p.planned - p.later);
    p.byMonth = p.byMonth.map(money_);
    ['overdue', 'later', 'notPlanned', 'planned'].forEach(function (k) { p[k] = money_(p[k]); });
    return p;
  }

  function projView_(r) {
    return { id: String(r['Paymo ID']), name: String(r.Name || ''), clientId: String(r['Client ID'] || ''), client: String(r.Client || ''),
             active: bool_(r.Active), type: String(r.Type || ''), rate: r['Hourly rate'] === '' ? null : n_(r['Hourly rate']),
             flatPrice: r['Flat price'] === '' ? null : n_(r['Flat price']), hours: n_(r['Unbilled hours']),
             time: n_(r['Unbilled time']), flat: n_(r['Unbilled flat']), expenses: n_(r['Unbilled expenses']),
             unbilled: n_(r['Unbilled total']), oldest: dstr_(r['Oldest unbilled']), newest: dstr_(r['Newest unbilled']),
             note: String(r.Note || ''), billedSoFar: n_(r['Billed so far']) };
  }

  // ---------- targets: what was planned for each month ----------
  /**
   * The current month's target per project is what its plan says for this month. During the month a sync only
   * raises it (billing lowers the unbilled, which must not lower the target); saving a plan resets that project's
   * figure. Once the month is over its rows are never touched again, so a missed target stays missed.
   */
  function lockTargets_(onlyProject, haveLock) {
    var today = today_(), cur = today.slice(0, 7), months = monthList_(cur, 1), plans = readPlans_();
    var want = {};
    read_('Projects').rows.map(projView_).forEach(function (p) {
      if (onlyProject !== null && p.id !== String(onlyProject)) return;
      forecastProject_(p, plans[p.id] || null, months, today);
      want[p.id] = { amount: p.byMonth[0], name: p.name, clientId: p.clientId, client: p.client };
    });
    var run = function () {
      var t = read_('Targets'), have = {}, drop = [];
      t.rows.forEach(function (r) { if (mstr_(r.Month) === cur) have[String(r['Project ID'])] = r; });
      Object.keys(want).forEach(function (id) {
        var w = want[id], r = have[id];
        if (r) {
          var next = onlyProject !== null ? w.amount : Math.max(n_(r.Amount), w.amount);
          if (next <= 0) { drop.push(r); return; }
          if (next !== n_(r.Amount)) { r.Amount = next; r.Updated = new Date(); write_(t, r); }
        } else if (w.amount > 0) {
          append_('Targets', { 'Month': cur, 'Project ID': Number(id) || id, 'Project': clean_(w.name, 120), 'Client ID': w.clientId,
                               'Client': clean_(w.client, 120), 'Amount': w.amount, 'Updated': new Date() });
        }
      });
      if (drop.length) deleteRows_(t, drop);
    };
    if (haveLock) run(); else withLock_(run);
  }

  /**
   * Billed (from invoices) vs target, per month: from the first month that has targets (or this month)
   * through the forecast. Past and this month use the locked targets; later months use the current plans.
   */
  function billedSummary_(today, months, projects) {
    var cur = today.slice(0, 7), first = cur, M = {}, targets = read_('Targets').rows;
    targets.forEach(function (r) { var m = mstr_(r.Month); if (m && m < first) first = m; });
    var floor = addMonths_(cur + '-01', -12).slice(0, 7);
    if (first < floor) first = floor;
    var all = [];
    for (var k = 0, m0 = first; m0 <= months[months.length - 1] && k < 60; k++) { all.push(m0); m0 = addMonths_(m0 + '-01', 1).slice(0, 7); }
    all.forEach(function (m) { M[m] = { month: m, target: 0, billed: 0, clients: {} }; });
    function pr_(c, id, name) {
      var p = c.pmap[id] || (c.pmap[id] = { id: id, name: name, target: 0, billed: 0 });
      return p;
    }
    function cl_(m, id, name) {
      var c = m.clients[id] || (m.clients[id] = { id: id, name: name || '', target: 0, billed: 0, pmap: {} });
      if (!c.name && name) c.name = name;
      return c;
    }
    targets.forEach(function (r) {
      var m = M[mstr_(r.Month)];
      if (!m || r.Month === '' || mstr_(r.Month) > cur) return;
      var amt = n_(r.Amount), c = cl_(m, String(r['Client ID']), String(r.Client || ''));
      m.target += amt; c.target += amt;
      pr_(c, String(r['Project ID']), String(r.Project || '')).target += amt;
    });
    // later months: what the plans have now
    (projects || []).forEach(function (p) {
      p.byMonth.forEach(function (v, i) {
        var mm = months[i];
        if (!v || mm <= cur || !M[mm]) return;
        var c = cl_(M[mm], p.clientId, p.client);
        M[mm].target += v; c.target += v; pr_(c, p.id, p.name).target += v;
      });
    });
    read_('Invoice lines').rows.forEach(function (r) {
      var m = M[mstr_(r.Month || r.Date)];
      if (!m || bool_(r.Expense)) return;
      var c = cl_(m, String(r['Client ID']), String(r.Client || ''));
      if (r['Project ID'] !== '') pr_(c, String(r['Project ID']), String(r.Project || '')).billed += n_(r.Amount);
      else pr_(c, '', 'Not matched to a project').billed += n_(r.Amount);
    });
    read_('Invoices').rows.forEach(function (r) {
      var m = M[mstr_(r.Month || r.Date)];
      if (!m) return;
      var amt = n_(r.Billed), c = cl_(m, String(r['Client ID']), String(r.Client || ''));
      m.billed += amt; c.billed += amt;
    });
    var goals = {}, dgoal = settings_().goal;
    read_('Goals').rows.forEach(function (r) { var mm = mstr_(r.Month); if (mm && r.Goal !== '') goals[mm] = n_(r.Goal); });
    return Object.keys(M).sort().map(function (k) {
      var m = M[k];
      m.goal = goals[k] !== undefined ? goals[k] : dgoal;
      m.goalCustom = goals[k] !== undefined;
      m.target = money_(m.target); m.billed = money_(m.billed);
      m.status = k === cur ? 'current' : k > cur ? 'future' : !m.target ? 'none' : m.billed >= m.target ? 'hit' : 'missed';
      m.clients = Object.keys(m.clients).map(function (id) {
        var c = m.clients[id]; c.target = money_(c.target); c.billed = money_(c.billed);
        c.projects = Object.keys(c.pmap).map(function (k) { var x = c.pmap[k]; x.target = money_(x.target); x.billed = money_(x.billed); return x; })
          .sort(function (a, b) { return (b.target + b.billed) - (a.target + a.billed); });
        delete c.pmap;
        return c;
      }).sort(function (a, b) { return (b.target + b.billed) - (a.target + a.billed); });
      return m;
    });
  }

  /** Recent invoice lines that couldn't be tied to a project, for clients that have open projects. */
  function unmatched_(today) {
    var since = addMonths_(today, -12), byClient = {};
    read_('Projects').rows.forEach(function (r) {
      var c = String(r['Client ID']);
      (byClient[c] = byClient[c] || []).push({ id: String(r['Paymo ID']), name: String(r.Name || '') });
    });
    var picked = {};
    read_('Line matches').rows.forEach(function (m) { picked[String(m['Item ID'])] = 1; });
    return read_('Invoice lines').rows.filter(function (r) {
      return r['Matched by'] === 'Unmatched' && !picked[String(r['Item ID'])] && dstr_(r.Date) >= since && byClient[String(r['Client ID'])];
    }).map(function (r) {
      return { itemId: String(r['Item ID']), invoiceId: String(r['Invoice ID']), number: String(r.Number || ''), date: dstr_(r.Date), client: String(r.Client || ''),
               item: String(r.Item || ''), amount: n_(r.Amount), options: byClient[String(r['Client ID'])] };
    }).sort(function (a, b) { return a.date < b.date ? 1 : -1; });
  }

  /** Re-sync from Paymo in the background, about a minute from now (one pending run at a time). */
  function syncSoon_() {
    var p = props_();
    p.setProperty('SYNC_SOON', String(Date.now()));
    var have = p.getProperty('SOON_TRIGGER');
    if (have && ScriptApp.getProjectTriggers().some(function (t) { return t.getUniqueId && t.getUniqueId() === have; })) return;
    var t = ScriptApp.newTrigger('syncPaymo').timeBased().after(45 * 1000).create();
    p.setProperty('SOON_TRIGGER', t.getUniqueId ? t.getUniqueId() : '1');
  }

  /** You pick the project for invoice lines (or "not a project"). Saved right away; numbers refresh in the background. */
  function setLineMatches(a, me) {
    var list = Array.isArray(a.matches) ? a.matches : [{ itemId: a.itemId, projectId: a.projectId }];
    if (!list.length) throw new Error('Pick a project for at least one line.');
    if (list.length > 500) throw new Error('Up to 500 lines at a time.');
    var clean = list.map(function (m) {
      var item = String(m.itemId || ''), pid = String(m.projectId || '');
      if (!/^\d+$/.test(item)) throw new Error('Bad invoice line.');
      if (pid && pid !== 'none' && !/^\d+$/.test(pid)) throw new Error('Pick a project.');
      return { item: item, pid: pid };
    });
    withLock_(function () {
      var t = read_('Line matches'), byItem = {};
      t.rows.forEach(function (r) { byItem[String(r['Item ID'])] = r; });
      var drop = [], add = [];
      clean.forEach(function (m) {
        var row = byItem[m.item];
        if (!m.pid) { if (row) drop.push(row); return; }               // back to automatic
        var o = { 'Item ID': Number(m.item), 'Project ID': m.pid === 'none' ? 'none' : Number(m.pid), 'Set by': norm_(me.Email), 'Set at': new Date() };
        if (row) { o._row = row._row; write_(t, o); } else add.push(o);
      });
      if (add.length) {
        var sh = sheet_('Line matches');
        sh.getRange(sh.getLastRow() + 1, 1, add.length, T['Line matches'].length).setValues(add.map(function (o) { return rowOf_(T['Line matches'], o); }));
      }
      if (drop.length) deleteRows_(t, drop);
    });
    syncSoon_();
    cache_().remove('dash' + VERSION);
    return { saved: clean.length };
  }
  function setLineMatch(a, me) { return setLineMatches({ matches: [{ itemId: a.itemId, projectId: a.projectId }] }, me); }

  /** This month, per project: the locked target and what's been billed (invoice lines, no expenses). */
  function monthProgress_(cur) {
    var target = {}, billed = {};
    read_('Targets').rows.forEach(function (r) { if (mstr_(r.Month) === cur) target[String(r['Project ID'])] = (target[String(r['Project ID'])] || 0) + n_(r.Amount); });
    read_('Invoice lines').rows.forEach(function (r) {
      if (mstr_(r.Month || r.Date) !== cur || bool_(r.Expense) || r['Project ID'] === '') return;
      billed[String(r['Project ID'])] = (billed[String(r['Project ID'])] || 0) + n_(r.Amount);
    });
    return { target: target, billed: billed };
  }
  /** This month's forecast for a project = what's still to bill: target (or plan) minus billed this month, at most what's unbilled. */
  function stillThisMonth_(p, prog) {
    var planned = p.byMonth[0] || 0, t = prog.target[p.id], b = prog.billed[p.id] || 0;
    var base = t !== undefined ? Math.max(t, 0) : planned + b;     // without a locked target, the plan now plus what it already billed
    var left = money_(Math.max(0, Math.min(base - b, p.unbilled - p.overdue)));
    if (!planned && t === undefined) left = 0;
    p.planned = money_(p.planned - planned + left);
    p.byMonth[0] = left;
    if (p.plan && p.plan.method !== 'hold') p.notPlanned = money_(Math.max(0, p.unbilled - p.overdue - p.planned - p.later));
    return p;
  }

  // ---------- what the website reads ----------
  function dashboard() {
    var hit = cache_().get('dash' + VERSION);
    if (hit) { try { var o = JSON.parse(hit); o.sync = syncInfo_(); o.paymoLink = settings_().link; o.version = VERSION; return o; } catch (e) {} }
    var s = settings_(), today = today_(), months = monthList_(today.slice(0, 7), s.months);
    var plans = readPlans_(), todayMs = Date.parse(today + 'T00:00:00Z');
    var prog = monthProgress_(months[0]);
    var projects = read_('Projects').rows.map(projView_).map(function (p) {
      var plan = plans[p.id] || null;
      forecastProject_(p, plan, months, today);
      if (plan && plan.method !== 'hold') stillThisMonth_(p, prog);
      p.plan = plan;
      p.ageDays = p.oldest && p.unbilled > 0 ? Math.round((todayMs - Date.parse(p.oldest + 'T00:00:00Z')) / DAY) : null;
      p.old = p.ageDays !== null && p.ageDays > s.oldDays;
      return p;
    });
    var C = {};
    read_('Clients').rows.forEach(function (r) {
      C[String(r['Paymo ID'])] = { id: String(r['Paymo ID']), name: String(r.Name || ''), active: bool_(r.Active),
        unbilled: n_(r.Unbilled), lastInvoice: dstr_(r['Last invoice date']), lastNumber: String(r['Last invoice #'] || ''),
        lastTotal: r['Last invoice total'] === '' ? null : n_(r['Last invoice total']), invoicedYear: n_(r['Invoiced this year']),
        byMonth: months.map(function () { return 0; }), overdue: 0, later: 0, notPlanned: 0, hold: 0, projects: 0, noPlan: 0 };
    });
    var tot = { unbilled: 0, overdue: 0, later: 0, notPlanned: 0, hold: 0, byMonth: months.map(function () { return 0; }), noPlan: 0, old: 0 };
    projects.forEach(function (p) {
      var c = C[p.clientId];
      [tot, c].forEach(function (o) {
        if (!o) return;
        ['overdue', 'later', 'notPlanned', 'hold'].forEach(function (k) { o[k] += p[k]; });
        p.byMonth.forEach(function (v, i) { o.byMonth[i] += v; });
        if (p.unbilled > 0 && !p.plan) o.noPlan++;
      });
      tot.unbilled += p.unbilled;
      if (p.old) tot.old++;
      if (c && p.unbilled > 0) c.projects++;
    });
    // client-level expenses with no project count as unbilled and unplanned
    read_('Unbilled items').rows.forEach(function (r) {
      if (r['Project ID'] !== '' || r.Kind !== 'Expense') return;
      var amt = n_(r.Amount), c = C[String(r['Client ID'])];
      tot.unbilled += amt; tot.notPlanned += amt;
      if (c) c.notPlanned += amt;
    });
    var fix = function (o) {
      ['unbilled', 'overdue', 'later', 'notPlanned', 'hold'].forEach(function (k) { if (o[k] !== undefined) o[k] = money_(o[k]); });
      o.byMonth = o.byMonth.map(money_);
      return o;
    };
    var clients = Object.keys(C).map(function (k) { return fix(C[k]); })
      .filter(function (c) { return c.unbilled > 0 || c.active; })
      .sort(function (a, b) { return b.unbilled - a.unbilled || a.name.localeCompare(b.name); });
    var out = { version: VERSION, months: months, today: today, totals: fix(tot), clients: clients,
                projects: projects.sort(function (a, b) { return b.unbilled - a.unbilled || a.name.localeCompare(b.name); }),
                sync: syncInfo_(), oldDays: s.oldDays, paymoLink: s.link, goal: s.goal, billed: billedSummary_(today, months, projects),
                needNewDate: projects.filter(function (p) { return p.overdue > 0; }).length, unmatched: unmatched_(today) };
    try { var j = JSON.stringify(out); if (j.length < 90000) cache_().put('dash' + VERSION, j, 300); } catch (e) {}
    return out;
  }

  function project(a) {
    var id = String(a.id || '');
    var r = read_('Projects').rows.filter(function (x) { return String(x['Paymo ID']) === id; })[0];
    if (!r) throw new Error('That project is not in the last Paymo sync.');
    var s = settings_(), today = today_(), months = monthList_(today.slice(0, 7), s.months);
    var p = projView_(r), plan = readPlans_()[id] || null;
    forecastProject_(p, plan, months, today);
    p.plan = plan;
    p.version = VERSION;
    p.paymoLink = s.link;
    p.months = months;
    var prog = monthProgress_(months[0]), paid = prog.billed[id] || 0;
    p.billedThisMonth = money_(paid);
    p.items = planItems_(plan, p.unbilled, months[months.length - 1], months[0]).map(function (it) {
      var o = { date: it.date, amount: money_(it.amount), label: it.label || '', bill: it.bill, key: it.key || '', repeat: !!it.repeat, changed: !!it.changed };
      if (it.date.slice(0, 7) === months[0] && paid > 0.005) {     // this month's invoices cover the earliest bills first
        var cover = Math.min(paid, o.amount); paid -= cover;
        o.billed = money_(cover);
      }
      return o;
    });
    if (plan && plan.method !== 'hold') stillThisMonth_(p, prog);
    p.timeRows = read_('Unbilled time').rows.filter(function (x) { return String(x['Project ID']) === id; }).map(function (x) {
      return { task: String(x.Task || ''), user: String(x.User || ''), month: mstr_(x.Month), hours: n_(x.Hours), rate: n_(x.Rate), amount: n_(x.Amount) };
    });
    p.targets = read_('Targets').rows.filter(function (x) { return String(x['Project ID']) === id; })
      .map(function (x) { return { month: mstr_(x.Month), amount: n_(x.Amount) }; })
      .sort(function (a, b) { return a.month < b.month ? 1 : -1; });
    p.tasks = read_('Tasks').rows.filter(function (x) { return String(x['Project ID']) === id && x.Kind === 'Flat rate'; }).map(function (x) {
      return { id: String(x['Task ID']), name: String(x.Name || ''), price: n_(x.Price), billed: n_(x.Billed), left: n_(x.Unbilled), invoiced: bool_(x['Invoiced in Paymo']) };
    });
    p.lines = read_('Invoice lines').rows.filter(function (x) { return String(x['Project ID']) === id && !bool_(x.Expense); }).map(function (x) {
      return { itemId: String(x['Item ID']), number: String(x.Number || ''), date: dstr_(x.Date), item: String(x.Item || ''),
               amount: n_(x.Amount), by: String(x['Matched by'] || ''), expense: bool_(x.Expense) };
    }).sort(function (a, b) { return a.date < b.date ? 1 : -1; });
    p.options = read_('Projects').rows.filter(function (x) { return String(x['Client ID']) === p.clientId; })
      .map(function (x) { return { id: String(x['Paymo ID']), name: String(x.Name || '') }; });
    p.other = read_('Unbilled items').rows.filter(function (x) { return String(x['Project ID']) === id; }).map(function (x) {
      return { kind: String(x.Kind), name: String(x.Name || ''), date: dstr_(x.Date), amount: n_(x.Amount) };
    });
    return p;
  }

  function clientError(a) {
    var c = cache_(), n = Number(c.get('cerr') || 0);
    if (n > 30) return false;                       // don't let a broken page flood the log
    c.put('cerr', String(n + 1), 600);
    logError('Page error: ' + String(a.msg || '').slice(0, 600) + ' | ' + String(a.ua || '').slice(0, 120));
    return true;
  }

  // ---------- setup (run once from the Apps Script editor) ----------
  function setup() {
    var ss = SpreadsheetApp.getActive();
    props_().setProperty('SHEET_ID', ss.getId());
    Object.keys(T).forEach(sheet_);
    var st = read_('Settings'), have = {};
    st.rows.forEach(function (r) { have[r.Setting] = r; });
    SETTINGS.forEach(function (s) { if (!have[s[0]]) append_('Settings', { 'Setting': s[0], 'Value': s[1], 'What it means': s[2] }); });

    var owner = norm_(Session.getEffectiveUser().getEmail());
    if (owner && !findUser_(owner).u)
      append_('Users', { 'Email': owner, 'Name': 'Owner', 'Role': 'admin', 'Status': 'approved', 'Requested at': new Date(), 'Approved by': 'setup' });
    ['Sheet1'].forEach(function (n) { var s = ss.getSheetByName(n); if (s && s.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(s); });

    ScriptApp.getProjectTriggers().forEach(function (tr) { if (tr.getHandlerFunction() === 'syncPaymo') ScriptApp.deleteTrigger(tr); });
    ScriptApp.newTrigger('syncPaymo').timeBased().everyHours(1).create();

    try { fetchSrc_('index.html'); } catch (e) { logError('Setup: could not download the website yet: ' + e.message); }   // keeps a saved copy

    var msg = 'Setup done. Admin: ' + owner + '. Paymo syncs every hour once the API key is added on the Settings page.';
    logError(msg);
    Logger.log(msg);
    return msg;
  }

  // ---------- web ----------
  function doGet(e) {
    var p = (e && e.parameter) || {};
    if (p.action) {                            // JSON API, for a copy of the site hosted elsewhere
      var args = {};
      try { args = JSON.parse(p.args || '{}'); } catch (x) {}
      return ContentService.createTextOutput(JSON.stringify(api(p.action, args))).setMimeType(ContentService.MimeType.JSON);
    }
    var html = fetchSrc_('index.html');      // from loader.gs
    return HtmlService.createHtmlOutput(html)
      .setTitle(NAME)
      .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover')
      .setFaviconUrl('https://raw.githubusercontent.com/tunabagelllc-sketch/paymo-unbilled/main/icons/favicon.png')
      .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
  }

  var PUBLIC = { requestPin: requestPin, verifyPin: verifyPin, clientError: clientError };
  var USER = { refresh: refresh, whoami: whoami, version: version, setLineMatch: setLineMatch, setLineMatches: setLineMatches, logout: logout, dashboard: dashboard, project: project, savePlan: savePlan };
  var ADMIN = { listUsers: listUsers, addUser: addUser, setUser: setUser, removeUser: removeUser, signOutUser: signOutUser,
                listLoginLog: listLoginLog, saveGoal: saveGoal, getSettings: getSettings, saveSettings: saveSettings, saveKey: saveKey, syncNow: syncNow };

  function api(action, args) {
    args = args || {};
    action = String(action || '');
    try {
      if (PUBLIC.hasOwnProperty(action)) return { ok: true, data: PUBLIC[action](args) };
      var isAdmin = ADMIN.hasOwnProperty(action);
      if (!isAdmin && !USER.hasOwnProperty(action)) throw new Error('Unknown action.');
      var u = auth_(args.token, isAdmin);
      return { ok: true, data: (isAdmin ? ADMIN : USER)[action](args, u) };
    } catch (e) {
      var m = String(e && e.message || e);
      if (m.indexOf('AUTH:') !== 0 && !/^(Enter|Type|That|Too|Wrong|Pick|Only|You|A PIN|User|Bad|Add |Milestone|Up to|The percents|Number of)/.test(m) && m.indexOf(' must be ') < 0)
        logError(action + ': ' + m);
      return { ok: false, auth: m.indexOf('AUTH:') === 0, error: m.replace(/^AUTH: /, '') };
    }
  }

  return {
    doGet: doGet, api: api, setup: setup, logError: logError,
    syncPaymo: function () { return syncPaymo(false); },
    _test: { compute: compute_, rateFor: rateFor_, forecastProject: forecastProject_, planItems: planItems_, addMonths: addMonths_, cleanPlan: cleanPlan_ }
  };
})();
