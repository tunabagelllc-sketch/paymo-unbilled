// Saves static snapshots of a few pages for a visual check (not part of the test suite).
process.chdir('/home/claude/paymo-unbilled/tests');
const src = require('fs').readFileSync('page.js', 'utf8');
const harness = src.slice(0, src.indexOf('(async () => {'));
const fs = require('fs');
eval(harness + `
(async () => {
  let p = page(); await wait();
  $(p, '#email').value = 'tunabagelllc@gmail.com'; await submit(p, '#f-email');
  $(p, '#pin').value = lastPin('tunabagelllc@gmail.com'); await submit(p, '#f-pin'); await wait(150);
  vm.runInContext('delete App', env.ctx); env.ctx.api('saveKey', { token: p.w.localStorage.getItem('pu_token'), key: F.KEY });
  vm.runInContext('delete App', env.ctx); env.ctx.api('syncNow', { token: p.w.localStorage.getItem('pu_token') });
  const T = p.w.localStorage.getItem('pu_token');
  const n1 = new Date(); n1.setMonth(n1.getMonth()+1); const ds = n1.toISOString().slice(0,10);
  vm.runInContext('delete App', env.ctx); env.ctx.api('savePlan', { token: T, projectId: '102', plan: { method: 'monthly', date: ds, every: 1, amount: 300, count: 3 } });
  vm.runInContext('delete App', env.ctx); env.ctx.api('savePlan', { token: T, projectId: '103', plan: { method: 'milestones', milestones: [{ date: '2026-11-10', pct: 50, label: 'Deposit' }, { date: ds, pct: 50, label: 'Final' }] } });
  const snap = (name) => { const h = p.d.documentElement.outerHTML.replace(/<script>[\\s\\S]*?<\\/script>/g, ''); fs.writeFileSync('/home/claude/snaps/' + name + '.html', '<!DOCTYPE html>' + h); };
  await click(p, tab(p, 'overview')); await wait(150); snap('overview');
  await click(p, tab(p, 'projects')); await wait(150); snap('projects');
  await click(p, '[data-pid="103"]'); await wait(150); snap('detail');
  await click(p, '#b-back'); await wait(100); await click(p, '[data-pid="102"]'); await wait(150); snap('monthly');
  await click(p, tab(p, 'forecast')); await wait(150); snap('forecast');
  await click(p, tab(p, 'clients')); await wait(150); snap('clients');
  process.exit(0);
})();
`);
