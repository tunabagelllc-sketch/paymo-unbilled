// Drives index.html in jsdom, with google.script.run wired to the mocked server.
const { JSDOM } = require('jsdom');
const fs = require('fs'), vm = require('vm'), path = require('path');
const { makeEnv } = require('./mock');
const F = require('./fixture');
const assert = require('assert');
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); pass++; console.log('  ok -', m); };
const wait = (ms) => new Promise(r => setTimeout(r, ms || 40));

const env = makeEnv({ paymo: { key: F.KEY, handle: F.handle } });
env.ctx.setup();

function page(storage, width) {
  const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://n-test.googleusercontent.com/', pretendToBeVisual: true });
  const w = dom.window;
  if (storage) Object.keys(storage).forEach(k => w.localStorage.setItem(k, storage[k]));
  w.google = { script: { get run() {
    let okf, fail;
    const runner = {
      withSuccessHandler(f) { okf = f; return runner; },
      withFailureHandler(f) { fail = f; return runner; },
      api(action, args) {
        setTimeout(() => {
          try { vm.runInContext('delete App', env.ctx); const r = env.ctx.api(action, JSON.parse(JSON.stringify(args))); okf(JSON.parse(JSON.stringify(r))); }
          catch (e) { fail(e); }
        }, 5);
      }
    };
    return runner;
  } } };
  w.scrollTo = () => {};
  const errors = [];
  w.addEventListener('error', e => errors.push(e.message));
  const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].pop()[1];
  w.eval(script);
  return { w, d: w.document, errors };
}
const $ = (p, s) => p.d.querySelector(s);
const $$ = (p, s) => [...p.d.querySelectorAll(s)];
const text = (p) => p.d.querySelector('#app').textContent.replace(/\s+/g, ' ');
async function submit(p, form) { $(p, form).dispatchEvent(new p.w.Event('submit', { cancelable: true })); await wait(80); }
async function click(p, sel) { const e = typeof sel === 'string' ? $(p, sel) : sel; assert.ok(e, 'missing ' + sel); e.click(); await wait(80); }
async function change(p, el, v) { el.value = v; el.dispatchEvent(new p.w.Event('change')); await wait(60); }
function lastPin(to) { return env.mails.filter(m => m.to === to).pop().subject.match(/(\d{6})/)[1]; }
const tab = (p, v) => $(p, `[data-view="${v}"]`);
const S_VIEW = (p) => $(p, 'nav .tab.on') && $(p, 'nav .tab.on').dataset.view;

(async () => {
  console.log('login');
  let p = page();
  await wait();
  ok(/Email me a PIN/.test(text(p)), 'login screen shows');
  $(p, '#email').value = 'TunaBagelLLC@gmail.com';
  await submit(p, '#f-email');
  ok($(p, '#pin'), 'PIN step shows');
  $(p, '#pin').value = lastPin('tunabagelllc@gmail.com');
  await submit(p, '#f-pin');
  await wait(150);
  ok(/Paymo isn't connected yet/.test(text(p)), 'overview tells admin to connect Paymo');
  const token = p.w.localStorage.getItem('pu_token');
  ok(token && token.length > 40, 'token kept on the device');

  console.log('connect Paymo');
  await click(p, tab(p, 'settings')); await wait(100);
  ok(/Paymo connection/.test(text(p)) && /Not connected yet/.test(text(p)), 'settings page');
  $(p, '#k').value = 'nope-nope-nope-123';
  await submit(p, '#f-key');
  ok(/did not accept/.test(text(p)), 'bad key error shown');
  $(p, '#k').value = F.KEY;
  await submit(p, '#f-key');
  ok(/Connected to Paymo \(Mann Sales\)/.test(text(p)), 'connected message');
  await click(p, '#b-syncnow'); await wait(150);
  ok(/Synced from Paymo: 5 projects, 3 clients/.test(text(p)), 'sync from the settings page');

  console.log('stays logged in');
  p = page({ pu_token: token });
  await wait(200);
  ok(/Unbilled now/.test(text(p)) && /\$7,695/.test(text(p)), 'reopening skips login; overview total $7,695');
  ok(/Needs plan/.test(text(p)) && /Needs a look/.test(text(p)), 'needs plan + needs a look');
  ok(/Still to bill in/.test(text(p)), 'this month box on overview');
  ok($$(p, '.brow').length >= 12, 'month bars drawn');
  ok(/1 invoice line \(\$1,000\) couldn't be matched/.test(text(p)), 'home asks to match a billing line');
  await click(p, '[data-go="unmatched"]'); await wait(120);
  ok(/Unmatched billing/.test(text(p)) && $(p, '#b-saveall').disabled, 'unmatched list, save off until a project is picked');
  await change(p, $(p, '[data-pick]'), '102');
  ok(!$(p, '#b-saveall').disabled && /Save 1 picked/.test(text(p)), 'picking a project turns on Save');
  await click(p, '#b-saveall'); await wait(200);
  ok(/Everything is matched/.test(text(p)) && /Saved 1 line/.test(text(p)), 'saved right away, refresh in the background');
  await click(p, '#b-uback'); await wait(120);

  console.log('projects');
  await click(p, tab(p, 'projects')); await wait(100);
  ok($('.chips button.on'.length ? p : p, '.chips button.on').textContent.startsWith('Needs plan') && /still needs a billing plan/.test(text(p)), 'opens on Needs plan with the total to plan');
  ok($$(p, '.pcard').length === 4 && /to plan/.test($$(p, '.pcard')[0].textContent), '4 projects to plan, amount to plan shown');
  let opened = null; p.w.open = (u) => { opened = u; };
  $$(p, '.pcard [data-paymo]')[0].dispatchEvent(new p.w.MouseEvent('click', { bubbles: true }));
  ok(opened && /app\.paymoapp\.com/.test(opened) && S_VIEW(p) === 'projects', 'Paymo icon opens the project in Paymo, not the detail page');
  ok($$(p, '.pcard')[0].textContent.includes('Beta Logo') && $$(p, '.pcard')[0].textContent.includes('$5,000'), 'biggest first');
  await click(p, '[data-show="all"]');
  ok($$(p, '.pcard').length === 5, 'All projects shows the $0 one too');
  const q = $(p, '#q'); q.value = 'acme'; q.dispatchEvent(new p.w.Event('input')); await wait(30);
  ok($$(p, '.pcard').length === 2 && p.d.activeElement.id === 'q', 'search filters and keeps focus');
  $(p, '#q').value = ''; $(p, '#q').dispatchEvent(new p.w.Event('input')); await wait(30);
  ok($$(p, '.pcard').length === 5, 'clearing search shows them all again');

  console.log('project detail + plan');
  await click(p, '[data-pid="101"]'); await wait(120);
  ok(/Acme Website/.test(text(p)) && /\$1,690\.00/.test(text(p)) && /Unbilled time\s*\$690\.00/.test(text(p)), 'detail page with total and time amount');
  ok(/By month/.test(text(p)) && /Sep 2026/.test(text(p)), 'time broken down by month');
  ok(/Hosting setup/.test(text(p)) && !/Stock photos/.test(text(p)), 'flat task listed, expense left out');
  const iso = d => d.toISOString().slice(0, 10);
  const d20 = new Date(F.nyToday() + 'T12:00:00Z'); d20.setUTCDate(d20.getUTCDate() + 20);
  await click(p, '#b-badd');
  ok($(p, '#fb-date') && $(p, '#fb-value'), 'add-a-bill form shows');
  ok($(p, '#fb-value').value === '1690' && /Not planned yet: \$1,690\.00/.test(text(p)), 'new bill starts with what is not planned yet');
  await click(p, '#fb-save');
  ok(/pick a date/.test(text(p)), 'missing date error');
  $(p, '#fb-date').value = iso(d20);
  await change(p, $(p, '#fb-kind'), 'rest');
  ok(!$(p, '#fb-value') && $(p, '#fb-date').value === iso(d20), '"everything left" hides the amount, date kept');
  await click(p, '#fb-save'); await wait(80);
  ok(/Bill added/.test(text(p)) && /Everything left/.test(text(p)) && /Expected bills/.test(text(p)) && /\$1,690\.00/.test(text(p)), 'bill added, expected bill shown');

  console.log('several bills');
  await click(p, "#b-back"); await wait(120);
  await click(p, '[data-pid="103"]'); await wait(120);
  const n1 = new Date(F.nyToday() + 'T12:00:00Z'); n1.setUTCMonth(n1.getUTCMonth() + 1, 15);
  // $1,200 a month until it's all billed
  await click(p, '#b-badd');
  $(p, '#fb-date').value = iso(n1);
  await change(p, $(p, '#fb-every'), '1');
  ok($(p, '#fb-until') && !$$(p, '#fb-kind option').some(o => o.value === 'rest'), 'repeating: "until" shows, "everything left" not offered');
  $(p, '#fb-value').value = '$1,200';
  $(p, '#fb-label').value = 'Monthly';
  await click(p, '#fb-save'); await wait(80);
  ok(/Monthly from/.test(text(p)) && /until it's all billed/.test(text(p)) && $(p, '.sched').children.length === 5, 'repeats until $5,000 is covered (5 bills)');
  // add another without editing the first
  await click(p, '#b-badd');
  ok($(p, '#fb-value').value === '0' || /Not planned yet: \$0\.00/.test(text(p)), 'nothing left to plan once the monthly bill covers it');
  $(p, '#fb-date').value = F.nyToday();
  $(p, '#fb-value').value = '1000';
  $(p, '#fb-label').value = 'Deposit';
  await click(p, '#fb-save'); await wait(80);
  ok($$(p, '.bills li').length === 2 && /Deposit/.test($$(p, '.bills li')[0].textContent), 'second bill added, first one kept');
  ok($(p, '.sched').children.length === 5 && /\$400\.00/.test(text(p)), 'monthly now ends with $400 after the deposit');
  // edit, then delete
  // change one month of the repeating bill
  await click(p, '[data-ie="1"]');
  ok($(p, '#oc-a') && $(p, '#oc-a').value === '1200', 'edit on a repeating month opens just that month');
  $(p, '#oc-a').value = '1500';
  await click(p, '#oc-save'); await wait(80);
  ok(/Bill changed/.test(text(p)) && /\$1,500\.00/.test(text(p)) && /changed/.test($$(p, '.ebills li')[1].textContent), 'one month changed, marked');
  await click(p, '[data-idel="2"]');
  await click(p, '[data-iskip="2"]'); await wait(80);
  ok(/Skipped that one/.test(text(p)) && /2 months changed/.test(text(p)), 'skipped a month');
  await click(p, '[data-breset="1"]'); await wait(80);
  ok(/Month changes undone/.test(text(p)) && !/months? changed/.test(text(p)), 'month changes undone');
  await click(p, '[data-ie="0"]');
  ok($(p, '#fb-value').value === '1000', 'edit on a one-time bill opens the bill');
  $(p, '#fb-value').value = '2000';
  await click(p, '#fb-save'); await wait(80);
  ok(/Bill saved/.test(text(p)) && /\$2,000/.test($$(p, '.bills li')[0].textContent), 'bill edited');
  await click(p, '[data-idel="0"]');
  await click(p, '[data-iall="0"]'); await wait(80);
  ok(/Bill deleted/.test(text(p)) && $$(p, '.bills li').length === 1, 'bill deleted');
  await click(p, '#ph-hold'); await wait(80);
  ok(/Put on hold/.test(text(p)) && /left out of the forecast/.test(text(p)) && $$(p, '.bills li').length === 1, 'on hold keeps the bill');
  $(p, '#ph-hold').checked = false; $(p, '#ph-hold').dispatchEvent(new p.w.Event('change')); await wait(100);
  ok(/Taken off hold/.test(text(p)), 'off hold again');

  console.log('clients + forecast');
  await click(p, tab(p, 'clients')); await wait(120);
  ok(/Acme/.test(text(p)) && /last invoice/.test(text(p)), 'clients list with last invoice');
  await click(p, '[data-cid="12"]'); await wait(120);
  ok($(p, '#fcl').value === '12' && $$(p, '.pcard').every(c => /Beta/.test(c.textContent)), 'tapping a client shows its projects');
  await click(p, tab(p, 'forecast')); await wait(120);
  ok($(p, 'table.fc') && /Total/.test(text(p)), 'forecast table by client');
  ok($$(p, '.mrow').length >= 1 && /Billed vs target/.test(text(p)) && /This month/.test(text(p)), 'billed vs target by month');
  await click(p, '[data-by="project"]');
  ok($$(p, 'table.fc a[data-fpid]').length >= 3, 'by project, with links');

  console.log('admin pages');
  await click(p, tab(p, 'settings')); await wait(100);
  await click(p, '[data-sub="users"]'); await wait(100);
  ok(/People who can log in/.test(text(p)), 'users page');
  await click(p, '[data-sub="activity"]'); await wait(100);
  ok(/Login log/.test(text(p)) && /Logged in/.test(text(p)), 'login log');

  console.log('refresh');
  await click(p, '#b-refresh'); await wait(150);
  ok(/Already up to date with Paymo|Updated from Paymo/.test(text(p)), 'refresh button pulls from Paymo');
  console.log('version');
  ok(/Version 1\.\d+/.test($(p, '.vfoot').textContent), 'version shown at the bottom of the page');
  await click(p, '[data-sub="settings"]'); await wait(100);
  ok(/This page is version/.test(text(p)) && /newest version/.test(text(p)) && /Only open projects/.test(text(p)), 'settings shows version and what changed');
  await click(p, '#b-ver'); await wait(100);
  ok(/Version and updates/.test(text(p)), 'tapping the version opens the update list');
  ok(!/is out/.test(text(p)), 'no reload notice when page and server match');

  ok(p.errors.length === 0, 'no page errors: ' + p.errors.join(' | '));
  console.log('\n' + pass + ' passed');
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
