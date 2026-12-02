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
ok(env.fetchLog.some(u => /PAYMO tasks project_id=106/.test(u)), 'tasks asked for per open hourly project, so none are missed');
ok(env.fetchLog.some(u => u === 'PAYMO invoices ') , 'invoice filter refused -> fell back to the plain list');
const projRows = env.sheets['Projects'].slice(1).filter(x => x[0] !== '');
const P = {}; projRows.forEach(x => { P[x[0]] = x; });
const col = n => C.app_ ? null : null;
const H = env.sheets['Projects'][0], c = k => H.indexOf(k);
eq(Object.keys(P).map(Number).sort(), [101, 102, 103, 104, 106], 'open billable projects only (internal and archived left out)');
ok(!env.fetchLog.some(u => /entries project_id=109|tasks id in \(.*10/.test(u)), 'nothing fetched for archived projects');
eq(P[101][c('Unbilled time')], 690, 'Acme Website time: 2h x $150 (user rate) + 3h x $130 (task rate)');
eq(P[101][c('Unbilled hours')], 5, 'Acme Website: billed and non-billable time left out');
eq(P[101][c('Unbilled flat')], 1000, 'Acme Website: uninvoiced flat task counted, invoiced one not');
eq(P[101][c('Unbilled expenses')], 0, 'expenses left out');
eq(P[101][c('Unbilled total')], 1690, 'Acme Website total');
eq(P[102][c('Unbilled total')], 900, 'Acme Retainer: project-rate mode, 10h x $90');
eq(P[103][c('Unbilled total')], 5000, 'Beta Logo flat rate, time on it ignored');
ok(!env.sheets['Invoice lines'].slice(1).some(x => String(x[0]) === '505' && String(x[9]) === '103'), 'a 2024 line named like the project, from before it existed, is not taken off it');
eq(P[104][c('Unbilled total')], 0, 'invoiced flat project is $0');
eq(P[106][c('Unbilled total')], 105, '1.5h x $70 (task mode, start/end times)');
const cl = {}; env.sheets['Clients'].slice(1).filter(x => x[0] !== '').forEach(x => { cl[x[1]] = x; });
const CH = env.sheets['Clients'][0];
eq(cl.Acme[CH.indexOf('Unbilled')], 2590, 'Acme unbilled');
eq(cl.Beta[CH.indexOf('Unbilled')], 5105, 'Beta unbilled leaves out the no-project expense');
eq(cl.Acme[CH.indexOf('Last invoice #')], '1003', 'Acme last invoice');
eq(cl.Acme[CH.indexOf('Invoiced this year')], 1200 + (F.LAST_MONTH.slice(0, 4) === today.slice(0, 4) ? 1000 : 0), 'Acme invoiced this year (before tax)');
eq(cl.Beta[CH.indexOf('Last invoice #')], '1004', 'draft invoices count, void ones do not');

console.log('dashboard');
let d = api('dashboard', { token: T }).data;
eq(d.totals.unbilled, 7695, 'total unbilled');
eq(d.totals.notPlanned, 7695, 'nothing planned yet');
eq(d.months.length, 12, '12 forecast months');
eq(d.months[0], today.slice(0, 7), 'forecast starts this month');
eq(d.projects[0].name, 'Beta Logo', 'biggest first');
ok(d.projects.find(p => p.id === '106').old === true, '4-month-old work is flagged old');

console.log('billing plans');
const CUR = today.slice(0, 7), ONCE = CUR + '-28', NEXT1 = addMonths(CUR + '-01', 1), PAST = F.LAST_MONTH + '-20';
r = api('savePlan', { token: T, projectId: '101', plan: { method: 'once', date: '' } });
ok(!r.ok && /Pick the date/.test(r.error), 'one-date plan needs a date');
r = api('savePlan', { token: T, projectId: '101', plan: { method: 'once', date: addDays(-40) } });
ok(r.ok && r.data.overdue === 1690 && r.data.missedItems.length === 1, 'a date in an earlier month that is still unbilled is missed');
r = api('savePlan', { token: T, projectId: '101', plan: { method: 'once', date: ONCE, notes: 'after sign-off' } });
ok(r.ok && r.data.plan.method === 'bills' && r.data.plan.bills.length === 1 && r.data.plan.bills[0].kind === 'rest', 'older one-date plan saved as one "everything left" bill');
eq(r.data.items.map(i => [i.date, i.amount]), [[ONCE, 1690]], 'expected bill = everything unbilled');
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
eq(r.data.overdue, 2500, 'last-month milestone still unbilled = missed');
eq(r.data.items[0].label, 'Deposit', 'milestones sorted by date');
r = api('savePlan', { token: T, projectId: '106', plan: { method: 'hold', notes: 'client dispute' } });
ok(r.ok && r.data.hold === 105, 'on hold');
r = api('savePlan', { token: T, projectId: '999', plan: { method: 'hold' } });
ok(!r.ok && /not in the last Paymo sync/.test(r.error), 'unknown project refused');

d = api('dashboard', { token: T }).data;
const t = d.totals, mi = m => d.months.indexOf(m.slice(0, 7));
eq(t.overdue, 2500, 'total past due');
eq(t.hold, 105, 'total on hold');
eq(t.notPlanned, 0, 'everything planned');
eq(t.byMonth[mi(ONCE)] - (mi(ONCE) === mi(NEXT1) ? 2800 : 0), 1690, 'one-date amount lands in its month');
eq(t.byMonth[mi(NEXT1)] - (mi(ONCE) === mi(NEXT1) ? 1690 : 0), 2800, 'next month: $300 retainer + $2,500 milestone');
eq(t.byMonth[mi(addMonths(NEXT1, 2))], 300, 'third retainer bill');
const acme = d.clients.find(x => x.name === 'Acme');
eq(acme.byMonth.reduce((a, b) => a + b, 0), 2590, 'Acme fully planned across months');
eq(d.clients.find(x => x.name === 'Beta').overdue, 2500, 'Beta past due rolls up to the client');

console.log('list of bills');
r = api('savePlan', { token: T, projectId: '999', plan: { method: 'bills', bills: [] } });
ok(!r.ok, 'unknown project refused');
r = api('savePlan', { token: T, projectId: '103', plan: { method: 'bills', bills: [{ date: NEXT1, kind: 'rest', every: 1 }] } });
ok(!r.ok && /can't repeat/.test(r.error), '"everything left" cannot repeat');
r = api('savePlan', { token: T, projectId: '103', plan: { method: 'bills', bills: [{ date: NEXT1, kind: 'pct', value: '120' }] } });
ok(!r.ok && /100 or less/.test(r.error), 'percent over 100 refused');
// $1,200 a month until it's all billed: 5000 -> 1200 x4 + 200
r = api('savePlan', { token: T, projectId: '103', plan: { method: 'bills', bills: [{ date: NEXT1, kind: 'amount', value: '$1,200', every: 1, until: 'done', label: 'Monthly' }] } });
eq(r.data.items.map(i => i.amount), [1200, 1200, 1200, 1200, 200], 'repeats until it\'s all billed, last bill is what\'s left');
eq(r.data.items.map(i => i.date), [NEXT1, addMonths(NEXT1, 1), addMonths(NEXT1, 2), addMonths(NEXT1, 3), addMonths(NEXT1, 4)], 'a month apart');
// add another bill without changing the first: a $1,000 deposit this month comes first
const first = r.data.plan.bills[0];
r = api('savePlan', { token: T, projectId: '103', plan: { method: 'bills', bills: [first, { date: CUR + '-27', kind: 'amount', value: 1000, label: 'Deposit' }] } });
eq(r.data.plan.bills.map(b => b.label), ['Deposit', 'Monthly'], 'second bill added, first kept (sorted by date)');
eq(r.data.plan.bills[1].id, first.id, 'first bill keeps its id');
eq(r.data.items.map(i => i.amount), [1000, 1200, 1200, 1200, 400], 'monthly stops when the deposit + bills cover $5,000');
// $1,666.66 a month on $5,000: no 2-cent bill at the end
r = api('savePlan', { token: T, projectId: '103', plan: { method: 'bills', bills: [{ date: NEXT1, kind: 'amount', value: 1666.66, every: 1, until: 'done' }] } });
eq(r.data.items.map(i => i.amount), [1666.66, 1666.66, 1666.68], 'a few cents left over go on the last bill');
// change one month, skip another
let rb = r.data.plan.bills[0];
rb.overrides = { [NEXT1]: { a: 3000 }, [addMonths(NEXT1, 1)]: { skip: true } };
r = api('savePlan', { token: T, projectId: '103', plan: { method: 'bills', bills: [rb] } });
eq(r.data.items.map(i => [i.date, i.amount, i.changed]), [[NEXT1, 3000, true], [addMonths(NEXT1, 2), 1666.66, false], [addMonths(NEXT1, 3), 333.34, false]], 'one month changed, one skipped, rest follows');
r = api('savePlan', { token: T, projectId: '103', plan: { method: 'bills', bills: [{ date: CUR + '-27', kind: 'pct', value: 30 }, { date: NEXT1, kind: 'rest' }] } });
eq(r.data.items.map(i => i.amount), [1500, 3500], '30% now, everything left next month');
r = api('savePlan', { token: T, projectId: '103', plan: { method: 'bills', bills: [{ date: NEXT1, kind: 'amount', value: 500, every: 3, until: 'count', count: 2 }] } });
eq(r.data.items.map(i => [i.date, i.amount]), [[NEXT1, 500], [addMonths(NEXT1, 3), 500]], 'every 3 months, 2 bills');
eq(r.data.notPlanned, 4000, 'the rest shows as not planned');
r = api('savePlan', { token: T, projectId: '103', plan: { method: 'hold', bills: r.data.plan.bills } });
ok(r.ok && r.data.hold === 5000 && r.data.plan.bills.length === 1, 'on hold keeps the bills for later');
// put the milestone plan back for the tests below
r = api('savePlan', { token: T, projectId: '103', plan: { method: 'milestones', milestones: [{ date: NEXT1, pct: 50, label: 'Final' }, { date: PAST, pct: 50, label: 'Deposit' }] } });
ok(r.ok && r.data.overdue === 2500, 'back to the deposit + final plan');

console.log('targets');
const tg = () => env.sheets['Targets'].slice(1).filter(x => x[0] !== '').map(x => [x[0] instanceof Date ? x[0].toISOString().slice(0, 7) : String(x[0]).slice(0, 7), String(x[1]), x[5]]);
ok(tg().some(x => x[0] === CUR && x[1] === '101' && x[2] === 1690), 'this month target saved for the one-date plan');
ok(!tg().some(x => x[1] === '103' && x[0] === CUR && x[2] === 5000), 'missed milestone is not moved into this month by itself');
// billing in Paymo lowers the unbilled: the target must stay
F.data.entries.forEach(e => { if (e.project_id === 101) e.billed = true; });
r = api('syncNow', { token: T });
ok(r.ok && tg().some(x => x[0] === CUR && x[1] === '101' && x[2] === 1690), 'target stays after billing lowers the unbilled');
F.data.entries.forEach(e => { if (e.project_id === 101 && e.id !== 3) e.billed = false; });
// a locked target from last month that was missed
env.sheets['Targets'].push([F.LAST_MONTH, 103, 'Beta Logo', 12, 'Beta', 5000, new Date()]);
d = api('dashboard', { token: T }).data;
const lm = d.billed.find(m => m.month === F.LAST_MONTH);
eq([lm.target, lm.billed, lm.status], [5000, 2000, 'missed'], 'last month: $1,000 (tax left out) + $1,000 draft billed of $5,000 target = missed');
eq(lm.clients.find(c => c.name === 'Beta').target, 5000, 'missed target shown by client');
eq(d.billed.find(m => m.month === CUR).status, 'current', 'this month is in progress');
eq(d.needNewDate, 1, 'one project needs a new date');
// re-project the missed milestone: last month keeps its target
r = api('savePlan', { token: T, projectId: '103', plan: { method: 'milestones', milestones: [{ date: NEXT1, pct: 50, label: 'Final' }, { date: CUR + '-27', pct: 50, label: 'Deposit' }] } });
ok(r.ok && r.data.overdue === 0, 'new date clears the missed flag');
d = api('dashboard', { token: T }).data;
eq(d.billed.find(m => m.month === F.LAST_MONTH).status, 'missed', 'last month still shows the missed target');
ok(tg().some(x => x[0] === CUR && x[1] === '103' && x[2] === 2500), 'moved bill now in this month target');
ok(r.data.targets.length === 2, 'project shows its target history');

console.log('billed so far');
d = api('dashboard', { token: T }).data;
eq(d.unmatched.map(u => u.itemId), ['502'], 'deposit line with no project name waits to be matched');
eq(d.unmatched[0].options.map(o => o.id).sort(), ['101', '102'], 'offered the client\'s open projects');
let pr = api('project', { token: T, id: '101' }).data;
eq(pr.lines.map(l => [l.itemId, l.by]), [['501', 'Project name']], 'line with the project name matched to it');
F.data.invoices.push({ id: 6, client_id: 12, number: '1005', status: 'sent', date: CUR + '-02', total: 1500,
  invoiceitems: [{ id: 503, item: 'Deposit 30%', description: 'Beta Logo', price_unit: 1500, quantity: 1 }] });
F.data.invoices.push({ id: 7, client_id: 11, number: '1006', status: 'sent', date: CUR + '-03', total: 270, discount_amount: 30,
  invoiceitems: [{ id: 504, item: 'Hosting setup', description: 'part 1', price_unit: 300, quantity: 1 }] });
r = api('syncNow', { token: T });
d = api('dashboard', { token: T }).data;
const p103 = d.projects.find(p => p.id === '103');
eq([p103.unbilled, p103.billedSoFar], [3500, 1500], 'flat project: $5,000 minus $1,500 deposit = $3,500 unbilled');
eq(d.projects.find(p => p.id === '101').unbilled, 1690 - 270, 'flat task matched by task name: $750 minus $270 (after invoice discount)');
const cm = d.billed.find(m => m.month === CUR);
eq(cm.billed, 1770, 'this month billed includes the deposit and the task bill');
ok(cm.clients.find(c => c.name === 'Beta').projects.some(x => x.id === '103' && x.billed === 1500), 'billed shown under the project in the month');
const nTrig = env.triggers.length;
r = api('setLineMatches', { token: T, matches: [{ itemId: '502', projectId: '102' }] });
ok(r.ok && r.data.saved === 1, 'you pick the project for the deposit line');
d = api('dashboard', { token: T }).data;
eq(d.unmatched.length, 0, 'picked line leaves the list right away');
ok(d.sync.pending === true, 'numbers marked as refreshing');
ok(env.triggers.length === nTrig + 1 && env.triggers[env.triggers.length - 1].after > 0, 'one background re-sync scheduled');
api('setLineMatch', { token: T, itemId: '502', projectId: '102' });
ok(env.triggers.length === nTrig + 1, 'saving again does not pile up re-syncs');
fresh(); C.syncPaymo({});
ok(env.triggers.length === nTrig && !env.props.SYNC_SOON, 'background re-sync ran and cleaned up');
pr = api('project', { token: T, id: '102' }).data;
eq(pr.lines.map(l => [l.itemId, l.by, l.amount]), [['502', 'You', 1000]], 'deposit now on Acme Retainer (before tax)');
ok(api('setLineMatch', { token: T, itemId: 'x', projectId: '102' }).ok === false, 'bad line id refused');

console.log('plans survive a sync, Paymo changes flow through');
F.data.entries.push({ id: 8, project_id: 101, task_id: 1, user_id: 1, date: today, duration: 3600, billed: false });
F.data.projects.find(p => p.id === 103).invoiced = true;
r = api('syncNow', { token: T });
ok(r.ok, 'second sync');
d = api('dashboard', { token: T }).data;
ok(d.projects.find(p => p.id === '101').plan.notes === 'after sign-off', 'plan kept after sync');
eq(d.projects.find(p => p.id === '101').unbilled, 1690 - 270 + 150, 'new hour picked up ($150 more)');
eq(d.projects.find(p => p.id === '103').unbilled, 0, 'invoiced flat project: nothing unbilled');
r = api('savePlan', { token: T, projectId: '106', plan: { method: 'none' } });
ok(r.ok && r.data.plan === null, 'plan removed');
ok(env.sheets['Projections'].slice(1).filter(x => String(x[0]) === '106').length === 0, 'row deleted from Projections');

console.log('expenses left out');
F.data.invoices.push({ id: 9, client_id: 11, number: '1007', status: 'sent', date: CUR + '-04', total: 600,
  invoiceitems: [{ id: 506, item: 'Acme Website', description: 'Total Hours: 3 hrs', price_unit: 400, quantity: 1 }, { id: 507, item: 'Stock photos', price_unit: 200, quantity: 1, expense_id: 1 }] });
const before = api('dashboard', { token: T }).data.billed.find(m => m.month === CUR).billed;
api('syncNow', { token: T });
d = api('dashboard', { token: T }).data;
eq(Math.round((d.billed.find(m => m.month === CUR).billed - before) * 100) / 100, 400, 'expense line on an invoice is not counted as billed');
ok(!d.unmatched.some(u => u.itemId === '507'), 'expense line not asked to be matched');
ok(!api('project', { token: T, id: '101' }).data.lines.some(l => l.itemId === '507'), 'expense line not in billed so far');

console.log('flat-rate tasks in an hourly project');
F.data.clients.push({ id: 14, name: 'Ware Co', active: true });
F.data.projects.push({ id: 110, name: 'Wall Art', client_id: 14, active: true, billable: true, flat_billing: false, hourly_billing_mode: 'task', created_on: '2026-10-01T00:00:00Z' });
F.data.extraTasks = [   // only returned when asked for by project
  { id: 20, project_id: 110, name: 'Alexandria, VA', billable: true, flat_billing: true, estimated_price: 2000, created_on: '2026-10-01T00:00:00Z' },
  { id: 21, project_id: 110, name: 'Park Hill, Denver', billable: true, flat_billing: true, price_per_hour: 2000, created_on: '2026-10-02T00:00:00Z' }];
F.data.invoices.push({ id: 10, client_id: 14, number: '1010', status: 'sent', date: CUR + '-05', total: 1500, invoiceitems: [
  { id: 510, item: 'Park Hill, Denver', description: 'Deposit', price_unit: 1000, quantity: 1 },
  { id: 511, item: 'Kickoff', description: 'Deposit', price_unit: 500, quantity: 1 }] });
api('syncNow', { token: T });
let wa = api('project', { token: T, id: '110' }).data;
eq(wa.tasks.map(t => [t.name, t.price, t.billed, t.left]), [['Alexandria, VA', 2000, 500, 1500], ['Park Hill, Denver', 2000, 1000, 1000]],
   'each flat task: price (even when set as the task rate), billed on it, and other project billing off the oldest task');
eq(wa.unbilled, 2500, 'project unbilled = what is left on its flat tasks');
// a set-amount bill this month that's already invoiced isn't counted again
r = api('savePlan', { token: T, projectId: '110', plan: { method: 'bills', bills: [{ date: CUR + '-01', kind: 'amount', value: 1500 }, { date: CUR + '-20', kind: 'amount', value: 1000 }] } });
eq(r.data.items.map(i => [i.amount, i.billed || 0]), [[1500, 1500], [1000, 0]], 'first bill covered by this month\'s invoices, second still to bill');
eq(r.data.byMonth[0], 1000, 'this month in the forecast = $2,500 target - $1,500 billed');
d = api('dashboard', { token: T }).data;
eq(d.projects.find(p => p.id === '110').byMonth[0], 1000, 'same on the dashboard');
const cm2 = d.billed.find(m => m.month === CUR), w = cm2.clients.find(c => c.name === 'Ware Co');
eq([w.target, w.billed], [2500, 1500], 'billed vs target agrees: $1,000 left');
eq(wa.lines.map(l => l.by).sort(), ['Only open project', 'Task name'], 'lines tied to the project (one by task name)');
eq(api('dashboard', { token: T }).data.paymoLink, 'https://app.paymoapp.com/#/Paymo.Projects/{id}/overview', 'Paymo link template sent to the page');
r = api('saveSettings', { token: T, months: 12, oldDays: 60, every: 1, link: 'nope' });
ok(!r.ok && /\{id\}/.test(r.error), 'bad Paymo link refused');
r = api('saveSettings', { token: T, months: 12, oldDays: 60, every: 1, link: 'https://app.paymoapp.com/#Paymo.module.projects/{id}' });
ok(r.ok && r.data.link === 'https://app.paymoapp.com/#Paymo.module.projects/{id}', 'Paymo link saved');

console.log('timer');
env.props.SYNC_RULES = '1';
ok(api('dashboard', { token: T }).data.sync.outdated === true, 'numbers from older rules are flagged');
fresh();
ok(C.syncPaymo({}).projects === 6, 'timer re-syncs right away when the rules changed');
ok(api('dashboard', { token: T }).data.sync.outdated === false, 'flag clears after the sync');
fresh();
ok(/Not time yet/.test(String(C.syncPaymo({}))), 'timer skips when the last sync is recent');
env.props.LAST_SYNC = String(Date.now() - 2 * 3600000);
fresh();
const s = C.syncPaymo({});
ok(s && s.projects === 6, 'timer syncs when it is due');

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
console.log('goals');
d = api('dashboard', { token: T }).data;
ok(d.goal === 90000 && d.billed.every(m => m.goal === 90000 && !m.goalCustom), 'default goal $90,000 for every month');
r = api('saveGoal', { token: T, month: CUR, goal: '$100,000' });
ok(r.ok && r.data.billed.find(m => m.month === CUR).goal === 100000 && r.data.billed.find(m => m.month === CUR).goalCustom, 'a month gets its own goal');
r = api('saveSettings', { token: T, months: 12, oldDays: 60, every: 1, goal: 80000 });
d = api('dashboard', { token: T }).data;
ok(d.billed.find(m => m.month === CUR).goal === 100000 && d.billed.find(m => m.month === NEXT1.slice(0, 7)).goal === 80000, 'default changed, own goal kept');
r = api('saveGoal', { token: T, month: CUR, goal: '' });
ok(r.ok && r.data.billed.find(m => m.month === CUR).goal === 80000, 'month back to the default');
ok(/Only admins/.test(api('saveGoal', { token: T2, month: CUR, goal: 1 }).error), 'only admins change goals');
console.log('\n' + pass + ' passed');
