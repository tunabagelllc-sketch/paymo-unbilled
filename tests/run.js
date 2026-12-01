const { makeEnv } = require('./mock');
const F = require('./fixture');
const assert = require('assert');
const vm = require('vm');
let pass = 0;
function ok(cond, msg) { assert.ok(cond, msg); pass++; console.log('  ok -', msg); }
function eq(a, b, msg) { assert.strictEqual(JSON.stringify(a), JSON.stringify(b), msg + ' (got ' + JSON.stringify(a) + ')'); pass++; console.log('  ok -', msg); }

const paymo = { key: F.KEY, handle: F.handle, limitOnce: true };
const env = makeEnv({ paymo });
const C = env.ctx;
const fresh = () => { vm.runInContext('delete App', C); };          // a new Apps Script execution
const api = (a, args) => { fresh(); return C.api(a, args); };
const today = F.nyToday();
function addDays(n) { const d = new Date(today + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
function addMonths(ymd, k) { fresh(); return C.app_()._test.addMonths(ymd, k); }

console.log('setup');
const msg = C.setup();
ok(/Setup done/.test(msg), 'setup runs: ' + msg);
ok(env.triggers.length === 1 && env.triggers[0].h === 1 && env.triggers[0].getHandlerFunction() === 'syncPaymo', 'one hourly syncPaymo trigger');
C.setup();
ok(env.triggers.length === 1, 're-running setup keeps one trigger');
ok(env.sheets['Users'][1][0] === 'tunabagelllc@gmail.com' && env.sheets['Users'][1][2] === 'admin', 'sheet owner is admin');
['Projects', 'Clients', 'Unbilled time', 'Unbilled items', 'Projections', 'Settings'].forEach(t => ok(env.sheets[t] && env.sheets[t].length >= 1, 'tab ' + t + ' exists'));

console.log('login');
ok(api('dashboard', {}).auth === true, 'no token -> must log in');
let r = api('requestPin', { email: ' TunaBagelLLC@gmail.com ', device: 'Chrome on Windows' });
ok(r.ok && r.data.state === 'sent', 'owner gets a PIN');
const pin = env.mails[env.mails.length - 1].subject.match(/(\d{6})/)[1];
ok(/Paymo Unbilled PIN/.test(env.mails[env.mails.length - 1].subject), 'PIN email is branded');
r = api('verifyPin', { email: 'tunabagelllc@gmail.com', pin: '000000' === pin ? '111111' : '000000' });
ok(!r.ok && /Wrong PIN/.test(r.error), 'wrong PIN refused');
r = api('verifyPin', { email: 'tunabagelllc@gmail.com', pin });
ok(r.ok && r.data.token.length >= 40 && r.data.me.role === 'admin', 'logs in as admin');
const T = r.data.token;
const sess = env.sheets['Sessions'][1];
const days = (new Date(sess[4]) - new Date(sess[2])) / 86400000;
ok(Math.round(days) === 90, 'session lasts 90 days');
r = api('requestPin', { email: 'someone@else.com', name: 'Someone' });
ok(r.ok && r.data.state === 'pending', 'stranger is put on the waiting list');
ok(env.mails.some(m => /asked for access/.test(m.subject)), 'admins emailed about the request');

console.log('Paymo key');
r = api('dashboard', { token: T });
ok(r.ok && r.data.sync.hasKey === false, 'dashboard works before Paymo is connected');
r = api('syncNow', { token: T });
ok(!r.ok && /API key/.test(r.error), 'sync asks for the key first');
r = api('saveKey', { token: T, key: 'wrong-key-123456' });
ok(!r.ok && /did not accept/.test(r.error), 'bad key is refused and not saved');
ok(!env.props.PAYMO_KEY, 'bad key not stored');
r = api('saveKey', { token: T, key: F.KEY });
ok(r.ok && r.data.company === 'Mann Sales', 'good key saved, company name read');
ok(r.data.settings.key === '••••' + F.KEY.slice(-4) && JSON.stringify(r.data).indexOf(F.KEY) < 0, 'key is never sent back to the page');

console.log('sync');
r = api('syncNow', { token: T });
ok(r.ok, 'sync works (after a 429 retry): ' + (r.error || ''));
ok(paymo._limited, 'a 429 from Paymo was waited out');
ok(env.fetchLog.some(u => /PAYMO tasks id in \(5,6\)/.test(u) || /PAYMO tasks id in \(6,5\)/.test(u)), 'tasks missing from the list were asked for by id');
ok(env.fetchLog.some(u => u === 'PAYMO invoices ') , 'invoice filter refused -> fell back to the plain list');
const projRows = env.sheets['Projects'].slice(1).filter(x => x[0] !== '');
const P = {}; projRows.forEach(x => { P[x[0]] = x; });
const col = n => C.app_ ? null : null;
const H = env.sheets['Projects'][0], c = k => H.indexOf(k);
eq(Object.keys(P).map(Number).sort(), [101, 102, 103, 104, 106], 'open billable projects only (internal and archived left out)');
ok(!env.fetchLog.some(u => /entries project_id=109|tasks id in \(.*10/.test(u)), 'nothing fetched for archived projects');
eq(P[101][c('Unbilled time')], 690, 'Acme Website time: 2h x $150 (user rate) + 3h x $130 (task rate)');
eq(P[101][c('Unbilled hours')], 5, 'Acme Website: billed and non-billable time left out');
eq(P[101][c('Unbilled flat')], 750, 'Acme Website: uninvoiced flat task counted, invoiced one not');
eq(P[101][c('Unbilled expenses')], 250, 'Acme Website: uninvoiced expense');
eq(P[101][c('Unbilled total')], 1690, 'Acme Website total');
eq(P[102][c('Unbilled total')], 900, 'Acme Retainer: project-rate mode, 10h x $90');
eq(P[103][c('Unbilled total')], 5000, 'Beta Logo flat rate, time on it ignored');
eq(P[104][c('Unbilled total')], 0, 'invoiced flat project is $0');
eq(P[106][c('Unbilled total')], 105, '1.5h x $70 (task mode, start/end times)');
const cl = {}; env.sheets['Clients'].slice(1).filter(x => x[0] !== '').forEach(x => { cl[x[1]] = x; });
const CH = env.sheets['Clients'][0];
eq(cl.Acme[CH.indexOf('Unbilled')], 2590, 'Acme unbilled');
eq(cl.Beta[CH.indexOf('Unbilled')], 5145, 'Beta unbilled includes the no-project expense');
eq(cl.Acme[CH.indexOf('Last invoice #')], '1001', 'Acme last invoice');
eq(cl.Acme[CH.indexOf('Invoiced this year')], 1200, 'Acme invoiced this year');
eq(cl.Beta[CH.indexOf('Last invoice date')], '', 'void invoice ignored');

console.log('dashboard');
let d = api('dashboard', { token: T }).data;
eq(d.totals.unbilled, 7735, 'total unbilled');
eq(d.totals.notPlanned, 7735, 'nothing planned yet');
eq(d.months.length, 12, '12 forecast months');
eq(d.months[0], today.slice(0, 7), 'forecast starts this month');
eq(d.projects[0].name, 'Beta Logo', 'biggest first');
ok(d.projects.find(p => p.id === '106').old === true, '4-month-old work is flagged old');

console.log('billing plans');
const ONCE = addDays(15), NEXT1 = addMonths(today.slice(0, 7) + '-01', 1), PAST = addDays(-10);
r = api('savePlan', { token: T, projectId: '101', plan: { method: 'once', date: '' } });
ok(!r.ok && /Pick the date/.test(r.error), 'one-date plan needs a date');
r = api('savePlan', { token: T, projectId: '101', plan: { method: 'once', date: ONCE, notes: 'after sign-off' } });
ok(r.ok && r.data.plan.method === 'once' && r.data.plan.amount === null, 'one-date plan saved (bill everything)');
eq(r.data.items, [{ date: ONCE, amount: 1690, label: '' }], 'expected bill = everything unbilled');
r = api('savePlan', { token: T, projectId: '102', plan: { method: 'monthly', date: NEXT1, every: 1, amount: '', count: '' } });
ok(!r.ok && /amount per bill/.test(r.error), 'monthly needs an amount or a count');
r = api('savePlan', { token: T, projectId: '102', plan: { method: 'monthly', date: NEXT1, every: 1, amount: '', count: 2 } });
eq(r.data.items.map(i => i.amount), [450, 450], 'monthly split: $900 over 2 bills');
r = api('savePlan', { token: T, projectId: '102', plan: { method: 'monthly', date: NEXT1, every: 1, amount: '300', count: 3 } });
eq(r.data.items.map(i => i.date), [NEXT1, addMonths(NEXT1, 1), addMonths(NEXT1, 2)], 'monthly: 3 bills a month apart');
eq(r.data.notPlanned, 0, 'monthly covers the retainer');
r = api('savePlan', { token: T, projectId: '103', plan: { method: 'milestones', milestones: [{ date: PAST, pct: 60 }, { date: NEXT1, pct: 50 }] } });
ok(!r.ok && /more than 100/.test(r.error), 'milestone percents over 100 refused');
r = api('savePlan', { token: T, projectId: '103', plan: { method: 'milestones', milestones: [{ date: NEXT1, pct: 50, label: 'Final' }, { date: PAST, pct: 50, label: 'Deposit' }] } });
ok(r.ok, 'milestones saved');
eq(r.data.overdue, 2500, 'past milestone shows as past due');
eq(r.data.items[0].label, 'Deposit', 'milestones sorted by date');
r = api('savePlan', { token: T, projectId: '106', plan: { method: 'hold', notes: 'client dispute' } });
ok(r.ok && r.data.hold === 105, 'on hold');
r = api('savePlan', { token: T, projectId: '999', plan: { method: 'hold' } });
ok(!r.ok && /not in the last Paymo sync/.test(r.error), 'unknown project refused');

d = api('dashboard', { token: T }).data;
const t = d.totals, mi = m => d.months.indexOf(m.slice(0, 7));
eq(t.overdue, 2500, 'total past due');
eq(t.hold, 105, 'total on hold');
eq(t.notPlanned, 40, 'only the no-project expense is unplanned');
eq(t.byMonth[mi(ONCE)] - (mi(ONCE) === mi(NEXT1) ? 2800 : 0), 1690, 'one-date amount lands in its month');
eq(t.byMonth[mi(NEXT1)] - (mi(ONCE) === mi(NEXT1) ? 1690 : 0), 2800, 'next month: $300 retainer + $2,500 milestone');
eq(t.byMonth[mi(addMonths(NEXT1, 2))], 300, 'third retainer bill');
const acme = d.clients.find(x => x.name === 'Acme');
eq(acme.byMonth.reduce((a, b) => a + b, 0), 2590, 'Acme fully planned across months');
eq(d.clients.find(x => x.name === 'Beta').overdue, 2500, 'Beta past due rolls up to the client');

console.log('plans survive a sync, Paymo changes flow through');
F.data.entries.push({ id: 8, project_id: 101, task_id: 1, user_id: 1, date: today, duration: 3600, billed: false });
F.data.projects.find(p => p.id === 103).invoiced = true;
r = api('syncNow', { token: T });
ok(r.ok, 'second sync');
d = api('dashboard', { token: T }).data;
ok(d.projects.find(p => p.id === '101').plan.notes === 'after sign-off', 'plan kept after sync');
eq(d.projects.find(p => p.id === '101').unbilled, 1840, 'new hour picked up ($150 more)');
eq(d.totals.overdue, 0, 'invoiced flat project: past-due milestone cleared');
r = api('savePlan', { token: T, projectId: '106', plan: { method: 'none' } });
ok(r.ok && r.data.plan === null, 'plan removed');
ok(env.sheets['Projections'].slice(1).filter(x => String(x[0]) === '106').length === 0, 'row deleted from Projections');

console.log('timer');
env.props.SYNC_RULES = '1';
ok(api('dashboard', { token: T }).data.sync.outdated === true, 'numbers from older rules are flagged');
fresh();
ok(C.syncPaymo({}).projects === 5, 'timer re-syncs right away when the rules changed');
ok(api('dashboard', { token: T }).data.sync.outdated === false, 'flag clears after the sync');
fresh();
ok(/Not time yet/.test(String(C.syncPaymo({}))), 'timer skips when the last sync is recent');
env.props.LAST_SYNC = String(Date.now() - 2 * 3600000);
fresh();
const s = C.syncPaymo({});
ok(s && s.projects === 5, 'timer syncs when it is due');

console.log('permissions');
r = api('requestPin', { email: 'someone@else.com' });
r = api('setUser', { token: T, email: 'someone@else.com', status: 'approved' });
ok(r.ok, 'admin approves a user');
r = api('requestPin', { email: 'someone@else.com' });
const pin2 = env.mails[env.mails.length - 1].subject.match(/(\d{6})/)[1];
const T2 = api('verifyPin', { email: 'someone@else.com', pin: pin2 }).data.token;
ok(api('dashboard', { token: T2 }).ok, 'user sees the dashboard');
ok(api('savePlan', { token: T2, projectId: '102', plan: { method: 'hold' } }).ok, 'user can set plans');
ok(/Only admins/.test(api('syncNow', { token: T2 }).error), 'user cannot sync');
ok(/Only admins/.test(api('getSettings', { token: T2 }).error), 'user cannot see settings');
ok(/Only admins/.test(api('saveKey', { token: T2, key: 'x'.repeat(20) }).error), 'user cannot change the key');

console.log('settings');
r = api('saveSettings', { token: T, months: 6, oldDays: 30, every: 4 });
ok(r.ok && r.data.months === 6 && r.data.every === 4, 'settings saved');
eq(api('dashboard', { token: T }).data.months.length, 6, 'forecast now 6 months');
ok(!api('saveSettings', { token: T, months: 6, oldDays: 30, every: 5 }).ok, 'odd sync interval refused');

const fs = require('fs');
const sv = fs.readFileSync(__dirname + '/../app.js', 'utf8').match(/var VERSION = '([^']+)'/)[1];
const pv = fs.readFileSync(__dirname + '/../index.html', 'utf8').match(/const PAGE_VERSION = '([^']+)'/)[1];
eq(pv, sv, 'page and server version numbers match');
console.log('\n' + pass + ' passed');
