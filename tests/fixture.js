// A small fake Paymo account. Expected results are worked out by hand in run.js.
const KEY = 'test-paymo-key-1234567890';
function nyToday() { return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); }
const THIS_YEAR = nyToday().slice(0, 4);
const LAST_MONTH = (() => { const [y, m] = nyToday().split('-').map(Number); return m === 1 ? (y - 1) + '-12' : y + '-' + String(m - 1).padStart(2, '0'); })();

const data = {
  company: { id: 1, name: 'Mann Sales', default_currency: 'USD', default_price_per_hour: '100' },
  users: [{ id: 1, name: 'Alice', price_per_hour: 150 }, { id: 2, name: 'Bob', price_per_hour: null }],
  clients: [{ id: 11, name: 'Acme', active: true }, { id: 12, name: 'Beta', active: true }, { id: 13, name: 'Gamma', active: true }],
  projects: [
    { id: 101, name: 'Acme Website', client_id: 11, active: true, billable: true, flat_billing: false, price_per_hour: 120, hourly_billing_mode: null },
    { id: 102, name: 'Acme Retainer', client_id: 11, active: true, billable: true, flat_billing: false, price_per_hour: 90, hourly_billing_mode: 'project' },
    { id: 103, name: 'Beta Logo', client_id: 12, active: true, billable: true, flat_billing: true, price: 5000, invoiced: false, created_on: '2026-06-01T10:00:00Z' },
    { id: 104, name: 'Beta Old Flat', client_id: 12, active: true, billable: true, flat_billing: true, price: 2000, invoiced: true },
    { id: 105, name: 'Internal', client_id: 13, active: true, billable: false },
    { id: 108, name: 'Branding', client_id: 12, active: false, billable: true, flat_billing: true, price: 3000, invoiced: false },
    { id: 109, name: 'Old Hourly', client_id: 12, active: false, billable: true, flat_billing: false, price_per_hour: 50 },
    { id: 106, name: 'Beta Old Work', client_id: 12, active: true, billable: true, flat_billing: false, price_per_hour: 80, hourly_billing_mode: 'task' }
  ],
  tasks: [   // what "billable=true" returns
    { id: 10, project_id: 109, name: 'Archived task', billable: true, flat_billing: false, price_per_hour: 50 },
    { id: 1, project_id: 101, name: 'Design', billable: true, flat_billing: false, price_per_hour: 130 },
    { id: 2, project_id: 101, name: 'Hosting setup', billable: true, flat_billing: true, estimated_price: 1000, invoiced: false, created_on: '2026-11-15T12:00:00Z' },
    { id: 3, project_id: 101, name: 'Domain', billable: true, flat_billing: true, estimated_price: 300, invoiced: true },
    { id: 4, project_id: 102, name: 'Monthly work', billable: true, flat_billing: false, price_per_hour: null }
  ],
  hiddenTasks: [   // only returned when asked for by id
    { id: 5, project_id: 101, name: 'Internal meeting', billable: false, flat_billing: false },
    { id: 6, project_id: 106, name: 'Old work', billable: true, flat_billing: false, price_per_hour: 70 }
  ],
  entries: [
    { id: 1, project_id: 101, task_id: 1, user_id: 1, date: '2026-09-10', duration: 7200, billed: false },        // 2h x 150 (user rate first)
    { id: 2, project_id: 101, task_id: 1, user_id: 2, date: '2026-10-05', duration: 10800, billed: false },       // 3h x 130 (no user rate -> task)
    { id: 3, project_id: 101, task_id: 1, user_id: 1, date: '2026-10-06', duration: 3600, billed: true },         // billed -> skip
    { id: 4, project_id: 102, task_id: 4, user_id: 1, date: '2026-11-02', duration: 36000, billed: false },       // 10h x 90 (project mode)
    { id: 5, project_id: 101, task_id: 5, user_id: 1, date: '2026-11-03', duration: 14400, billed: false },       // non-billable task -> skip
    { id: 6, project_id: 106, task_id: 6, user_id: 2, start_time: '2026-08-01T14:00:00Z', end_time: '2026-08-01T15:30:00Z', billed: false }, // 1.5h x 70 (task mode)
    { id: 9, project_id: 109, task_id: 10, user_id: 1, date: '2024-08-05', duration: 36000, billed: false },     // archived project -> skip
    { id: 7, project_id: 103, task_id: 9, user_id: 1, date: '2026-10-01', duration: 3600, billed: false }         // flat project -> skip
  ],
  expenses: [
    { id: 1, project_id: 101, client_id: 11, amount: 250, currency: 'USD', date: '2026-10-20', notes: 'Stock photos', invoiced: false },
    { id: 2, project_id: 102, client_id: 11, amount: 100, currency: 'USD', date: '2026-10-21', invoiced: true },
    { id: 4, project_id: 108, client_id: 12, amount: 41100, currency: 'USD', date: '2023-11-02', invoiced: false },   // archived project -> skip
    { id: 3, project_id: null, client_id: 12, amount: 40, currency: 'USD', date: '2026-11-01', notes: 'Courier', invoiced: false }
  ],
  invoices: [
    { id: 1, client_id: 11, number: '1001', status: 'sent', date: THIS_YEAR + '-10-01', total: 1200, invoiceitems: [{ id: 501, item: 'Acme Website', description: 'Total Hours: 8 hrs', price_unit: 1200, quantity: 1 }] },
    { id: 2, client_id: 11, number: '900', status: 'paid', date: (THIS_YEAR - 1) + '-12-01', total: 500 },
    { id: 3, client_id: 12, number: '1002', status: 'void', date: THIS_YEAR + '-11-01', total: 999 },
    { id: 4, client_id: 11, number: '1003', status: 'paid', date: LAST_MONTH + '-10', total: 1070, tax_amount: 70, invoiceitems: [{ id: 502, item: 'Deposit', description: 'Kickoff', price_unit: 1000, quantity: 1 }] },
    { id: 8, client_id: 12, number: '0900', status: 'paid', date: '2024-03-01', total: 900, invoiceitems: [{ id: 505, item: 'Beta Logo', description: 'old logo work', price_unit: 900, quantity: 1 }] },
    { id: 5, client_id: 12, number: '1004', status: 'draft', date: LAST_MONTH + '-12', total: 1000 }
  ]
};

function handle(path, where) {
  const d = data;
  if (path === 'company') return { company: d.company };
  if (path === 'users') return { users: d.users };
  if (path === 'clients') return { clients: d.clients };
  if (path === 'projects') return { projects: d.projects };
  if (path === 'tasks') {
    const pm = where.match(/project_id=(\d+)/);
    if (pm) return { tasks: d.tasks.concat(d.hiddenTasks, d.extraTasks || []).filter(t => String(t.project_id) === pm[1]) };
    const m = where.match(/id in \(([\d,]+)\)/);
    if (m) { const ids = m[1].split(',').map(Number); return { tasks: d.tasks.concat(d.hiddenTasks).filter(t => ids.includes(t.id)) }; }
    return { tasks: d.tasks };
  }
  if (path === 'expenses') return { expenses: d.expenses };
  if (path === 'invoices') return where ? { __status: 400 } : { invoices: d.invoices };   // filter "not supported" -> fallback
  if (path === 'entries') {
    const c = where.match(/client_id=(\d+)/), p = where.match(/project_id=(\d+)/);
    const projClient = {}; d.projects.forEach(x => { projClient[x.id] = x.client_id; });
    return { entries: d.entries.filter(e => (c ? String(projClient[e.project_id]) === c[1] : true) && (p ? String(e.project_id) === p[1] : true)) };
  }
  return { __status: 404 };
}

module.exports = { KEY, data, handle, nyToday, LAST_MONTH };
