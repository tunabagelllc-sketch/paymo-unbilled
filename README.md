# Paymo Unbilled

Shows what's unbilled in Paymo for every project and client, and when you plan to bill it.

Everything is done on the website: logging in, connecting Paymo, setting a billing plan per project, and managing who can log in.

## How it works

- **Sync:** every hour (you can change this) it reads Paymo through its API: clients, projects, tasks, people, unbilled time, uninvoiced expenses and recent invoices. An admin can also tap **Sync now**.
- **Unbilled, per project:**
  - *Hourly projects:* time entries not yet on an invoice × the hourly rate. The rate follows the project's Paymo setting for which rate wins (person, task, project or company). Time on non-billable tasks is left out.
  - *Flat-rate projects:* the flat price, until Paymo marks the project invoiced.
  - *Flat-rate tasks* inside hourly projects: the task price, until invoiced.
  - Expenses are left out completely (billed separately): never unbilled, and expense lines on invoices don't count as billed.
  - Only open projects count. Projects archived in Paymo are left out completely, along with their time and expenses.
- **Per client:** the projects added up, plus the last invoice and what was invoiced this year.
- **Billed so far, per project:** every Paymo invoice line (not draft or void, before tax) is tied to a project. The order is: your own pick, then Paymo's link (flat project, flat task, expense), then the project or task name in the line, then the client's only open project. A name only matches a project that existed when the invoice went out. Flat-rate projects and flat tasks subtract what's already been billed on them, so deposits come off the price. Lines that can't be matched go on an **Unmatched billing** list.
- **Billing plan per project:** a list of bills you add one at a time. Adding a bill never changes the ones already there. Each bill has:
  - a date
  - an amount: a set amount, a percent of the unbilled, or "everything left" (whatever the earlier bills don't cover)
  - optionally, a repeat: every 1, 2, 3, 6 or 12 months, until it's all billed (the last bill is what's left) or for a number of bills
  - An **On hold** switch keeps the bills but leaves the project out of the forecast. The plans are kept in the sheet and are never touched by a sync.
- **Billed vs target:** each month's billed amount comes from Paymo invoices (sent, viewed or paid, before tax). The target is what the billing plans had for that month. During the month, billing in Paymo never lowers it, and once the month ends it's locked. A planned bill still unbilled after its month ends is **missed**: the old month keeps it as a missed target, and the project asks for a new date.
- **Forecast:** a month-by-month total by client or by project. Unbilled work no plan covers is **not planned**.
- **Logins:** you enter your email and get a 6-digit PIN by email (10 minutes, 5 tries). A login lasts 90 days on each device and renews while it's used. Only approved people can log in. Someone new who tries is added as "waiting" and the admins get an email. Every PIN, login, wrong PIN and admin change is in the login log.
- **Storage:** a Google Sheet ("Paymo Unbilled") holds the data. Nobody needs to open it. The Paymo API key is kept in the script's private settings, not in the sheet and not in this repo.

## Files

| File | What it is |
|---|---|
| `loader.gs` | Pasted once into Apps Script. It downloads `app.js` and `index.html` from this repo on each run (cached about 2 minutes), so pushes go live by themselves. If GitHub is down, or a new version breaks, it keeps using the last version that worked. |
| `app.js` | All server code: Paymo sync, unbilled math, billing plans, forecast, logins. |
| `index.html` | The website. |
| `tests/` | Runs the server and the website against a fake Paymo account (`cd tests && npm install && npm test`). |

## One-time setup

1. Create a Google Sheet named **Paymo Unbilled**, then **Extensions → Apps Script**. Replace everything in `Code.gs` with `loader.gs` and save.
2. Pick **setup** in the function list, click **Run**, and approve the permissions. This creates the tabs, makes you an admin, and starts the hourly sync.
3. **Deploy → New deployment →** type **Web app**, *Execute as:* **Me**, *Who has access:* **Anyone**, then **Deploy**. Open the web app URL. That's the website.
4. Log in, go to **Settings**, paste your Paymo API key (Paymo → My Account → API keys), then tap **Sync now**.

Changes after that need only a push to `main`. The web app URL stays the same.

## Notes

- The app only reads from Paymo. It never changes anything there.
- Amounts are before tax and discounts. If Paymo rounds time on invoices, the estimate can be a few cents off.
- All email goes out from the sheet owner's Gmail. Consumer Gmail allows about 100 recipients a day, and PIN emails count toward that.
- Anyone who can push to this repo can run code in the owner's Google account. Keep push access to the owner only.
