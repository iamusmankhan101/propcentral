import { useState } from 'react'
import { api, useApi, useAction, formData, CUR } from './api.js'
import { Select } from './Leads.jsx'
import { Skeleton } from './Icon.jsx'

// Accounting module (server/accounting.js). Exact PKR everywhere: books are not rounded to Lac/Cr.
const rs = n => `${CUR} ` + Number(n || 0).toLocaleString('en-PK')
const todayStr = () => new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10)
const monthStart = () => todayStr().slice(0, 7) + '-01'
const label = s => String(s || '').replace('_', ' ').replace(/^./, c => c.toUpperCase())
const SOURCE = { manual: 'Manual', bill: 'Bill payment', crm_payment: 'CRM receipt', crm_rent: 'CRM rent', crm_commission: 'CRM commission', payroll: 'Payroll' }

function Range({ from, to, set }) {
  return (
    <div className="row">
      <input type="date" value={from} max={to} onChange={e => set({ from: e.target.value, to })} aria-label="From" />
      <span className="muted">to</span>
      <input type="date" value={to} min={from} max={todayStr()} onChange={e => set({ from, to: e.target.value })} aria-label="To" />
    </div>
  )
}

function Bars({ months }) {
  const max = Math.max(1, ...months.flatMap(m => [m.income, m.expense]))
  return (
    <div className="row" style={{ alignItems: 'flex-end', gap: 18, height: 150 }}>
      {months.map(m => (
        <div key={m.month} style={{ textAlign: 'center', flex: 1 }}>
          <div className="row" style={{ alignItems: 'flex-end', justifyContent: 'center', gap: 4, height: 120 }}>
            <div title={'Income ' + rs(m.income)} style={{ width: 16, height: Math.max(2, m.income / max * 120), background: '#147d52', borderRadius: 3 }} />
            <div title={'Expense ' + rs(m.expense)} style={{ width: 16, height: Math.max(2, m.expense / max * 120), background: '#f56a0a', borderRadius: 3 }} />
          </div>
          <small className="muted">{m.month.slice(5)}</small>
        </div>
      ))}
    </div>
  )
}

export function AccOverview() {
  const [r, setR] = useState({ from: monthStart(), to: todayStr() })
  const [d, reload, error] = useApi(`/acc/summary?from=${r.from}&to=${r.to}`)
  const { run, error: err2, busy } = useAction()
  const [msg, setMsg] = useState('')
  const sync = () => run(async () => { const x = await api('/acc/sync', { body: {} }); setMsg(`Imported ${x.added} CRM entries${x.voided ? `, voided ${x.voided}` : ''}.`); reload() })
  if (error) return <p className="error">{error}</p>
  if (!d) return <Skeleton className="pad" />
  const table = (title, rows, total) => (
    <div className="card">
      <h3>{title}</h3>
      <table><tbody>
        {rows.map(x => <tr key={x.category}><td>{x.category}</td><td className="nowrap">{rs(x.amount)}</td></tr>)}
        {rows.length === 0 && <tr><td className="muted">Nothing in this period.</td></tr>}
        <tr><td><b>Total</b></td><td className="nowrap"><b>{rs(total)}</b></td></tr>
      </tbody></table>
    </div>
  )
  return (
    <section>
      <div className="row between">
        <Range {...r} set={x => setR(x)} />
        <div className="row"><button className="ghost" onClick={sync} disabled={busy}>Import CRM receipts, rent, commissions and payroll</button>{msg && <span className="ok">{msg}</span>}</div>
      </div>
      {(err2) && <p className="error">{err2}</p>}
      <div className="cards">
        <div className="card"><small className="muted">Income</small><h2>{rs(d.income_total)}</h2></div>
        <div className="card"><small className="muted">Expenses</small><h2>{rs(d.expense_total)}</h2></div>
        <div className="card"><small className="muted">Profit / (loss)</small><h2 style={{ color: d.net < 0 ? '#b42318' : '#147d52' }}>{rs(d.net)}</h2></div>
        <div className="card"><small className="muted">Payable to vendors</small><h2>{rs(d.payables.total)}</h2><small className="muted">{d.payables.overdue ? `${rs(d.payables.overdue)} overdue` : `${d.payables.count} open bills`}</small></div>
      </div>
      <div className="card">
        <h3>Cash and bank</h3>
        <table><tbody>
          {d.accounts.map(a => <tr key={a.id}><td>{a.name} <small className="muted">{label(a.kind)}</small></td><td className="nowrap"><b>{rs(a.balance)}</b></td></tr>)}
          {d.accounts.length === 0 && <tr><td className="muted">No accounts yet. <a href="#/accounting/accounts">Add a cash or bank account</a> to start.</td></tr>}
        </tbody></table>
      </div>
      <div className="card"><h3>Last 6 months <small className="muted">green income · orange expense</small></h3><Bars months={d.months} /></div>
      <div className="grid2">{table('Profit & loss: income', d.income, d.income_total)}{table('Profit & loss: expenses', d.expense, d.expense_total)}</div>
    </section>
  )
}

function EntryForm({ meta, kind: fixed, onDone }) {
  const [kind, setKind] = useState(fixed || 'expense')
  const { run, error, busy } = useAction()
  const save = e => { const form = e.target, body = { ...formData(e), kind }; run(async () => { await api('/acc/entries', { body }); form.reset(); onDone() }) }
  const accounts = meta.accounts.map(a => [a.id, a.name])
  return (
    <form className="card grid" onSubmit={save}>
      <h3 className="wide">{fixed === 'income' ? 'Add income' : fixed === 'expense' ? 'Add expense' : 'Add entry'}</h3>
      {!fixed && <div className="seg wide">{['expense', 'income', 'transfer'].map(k => <button type="button" key={k} className={kind === k ? 'on' : ''} onClick={() => setKind(k)}>{label(k)}</button>)}</div>}
      <label>Date<input type="date" name="date" defaultValue={todayStr()} max={todayStr()} required /></label>
      <label>Amount ({CUR})<input type="number" min="1" name="amount" required /></label>
      <label>{kind === 'transfer' ? 'From account' : 'Account'}<Select name="account_id" required options={accounts} /></label>
      {kind === 'transfer'
        ? <label>To account<Select name="to_account_id" required options={accounts} /></label>
        : <label>Category<Select name="category" required options={meta[kind].map(c => [c, c])} /></label>}
      {kind !== 'transfer' && <label>{kind === 'income' ? 'Received from' : 'Paid to'}<input name="party" /></label>}
      <label>Reference<input name="ref" placeholder="Cheque / transaction no." /></label>
      <label className="wide">Note<input name="note" /></label>
      {error && <p className="error wide">{error}</p>}
      <div className="wide row"><button disabled={busy}>Save entry</button></div>
    </form>
  )
}

function EntryList({ kind }) { // Income or Expenses page: one kind, with category totals and an add form
  const [r, setR] = useState({ from: monthStart(), to: todayStr() })
  const [q, setQ] = useState('')
  const [meta, reloadMeta] = useApi('/acc/meta')
  const [d, reload, error] = useApi(`/acc/entries?from=${r.from}&to=${r.to}&kind=${kind}&q=${encodeURIComponent(q)}`)
  const [open, setOpen] = useState(false)
  const { run, error: err2 } = useAction()
  const done = () => { reload(); reloadMeta() }
  const voidIt = e => { const note = prompt('Reason for voiding this entry?'); if (note) run(async () => { await api(`/acc/entries/${e.id}/void`, { body: { note } }); done() }) }
  const live = d?.rows.filter(e => !e.voided_at) || []
  const total = live.reduce((s, e) => s + e.amount, 0)
  const byCat = Object.entries(live.reduce((m, e) => ({ ...m, [e.category]: (m[e.category] || 0) + e.amount }), {})).sort((a, b) => b[1] - a[1])
  const color = kind === 'income' ? '#147d52' : '#b42318'
  return (
    <section>
      {open && meta && (meta.accounts.length ? <EntryForm meta={meta} kind={kind} onDone={() => { setOpen(false); done() }} /> : <p className="card">Add a cash or bank account first: <a href="#/accounting/accounts">Bank &amp; cash</a>.</p>)}
      <div className="row between">
        <Range {...r} set={setR} />
        <button onClick={() => setOpen(!open)}>{open ? 'Close' : kind === 'income' ? '+ Add income' : '+ Add expense'}</button>
      </div>
      <div className="cards">
        <div className="card"><small className="muted">Total {kind}</small><h2 style={{ color }}>{rs(total)}</h2><small className="muted">{live.length} entries</small></div>
        {byCat.slice(0, 3).map(([c, n]) => <div className="card" key={c}><small className="muted">{c}</small><h2>{rs(n)}</h2><small className="muted">{total ? Math.round(n / total * 100) : 0}% of total</small></div>)}
      </div>
      <div className="card scroll">
        <div className="row between"><h3>{kind === 'income' ? 'Income' : 'Expenses'} {d && <span className="count">{d.rows.length}</span>}</h3><input placeholder="Search party, note, category" value={q} onChange={e => setQ(e.target.value)} /></div>
        {(error || err2) && <p className="error">{error || err2}</p>}
        <table>
          <thead><tr><th>Date</th><th>Category</th><th>{kind === 'income' ? 'Received from' : 'Paid to'}</th><th>Account</th><th>Amount</th><th></th></tr></thead>
          <tbody>
            {d?.rows.map(e => (
              <tr key={e.id} className={e.voided_at ? 'muted' : ''} style={e.voided_at ? { textDecoration: 'line-through' } : null}>
                <td className="nowrap">{e.date}</td>
                <td><b>{e.category}</b><small className="muted"><br />{[e.note, e.ref, SOURCE[e.source]].filter(Boolean).join(' · ')}</small></td>
                <td>{e.party || '—'}</td><td>{e.account_name}</td>
                <td className="nowrap" style={{ color }}><b>{rs(e.amount)}</b></td>
                <td>{!e.voided_at && <button className="ghost" onClick={() => voidIt(e)}>Void</button>}</td>
              </tr>
            ))}
            {d?.rows.length === 0 && <tr><td colSpan="6" className="muted">Nothing in this period.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  )
}
export const AccIncome = () => <EntryList kind="income" />
export const AccExpenses = () => <EntryList kind="expense" />

// Net profit = income − expenses for the period, by category and by cash/bank account (Salon Central's Net Profit tab).
export function AccProfit() {
  const [r, setR] = useState({ from: monthStart(), to: todayStr() })
  const [d, , error] = useApi(`/acc/summary?from=${r.from}&to=${r.to}`)
  if (error) return <p className="error">{error}</p>
  if (!d) return <Skeleton className="pad" />
  const margin = d.income_total ? Math.round(d.net / d.income_total * 1000) / 10 : 0
  const bars = (rows, total, color) => rows.length ? rows.map(x => (
    <div key={x.category} className="pl-bar">
      <div className="row between"><span>{x.category}</span><b>{rs(x.amount)} <small className="muted">{total ? Math.round(x.amount / total * 100) : 0}%</small></b></div>
      <div className="pl-track"><div style={{ width: `${total ? x.amount / total * 100 : 0}%`, background: color }} /></div>
    </div>
  )) : <p className="muted">Nothing in this period.</p>
  return (
    <section>
      <Range {...r} set={setR} />
      <div className="cards">
        <div className="card"><small className="muted">Income</small><h2 style={{ color: '#147d52' }}>{rs(d.income_total)}</h2></div>
        <div className="card"><small className="muted">Expenses</small><h2 style={{ color: '#b42318' }}>{rs(d.expense_total)}</h2></div>
        <div className="card"><small className="muted">Net profit</small><h2 style={{ color: d.net < 0 ? '#b42318' : '#147d52' }}>{rs(d.net)}</h2><small className="muted">{margin}% margin</small></div>
      </div>
      <div className="grid2">
        <div className="card"><h3>Income by category</h3>{bars(d.income, d.income_total, '#147d52')}</div>
        <div className="card"><h3>Expenses by category</h3>{bars(d.expense, d.expense_total, '#f56a0a')}</div>
      </div>
      <div className="card scroll">
        <h3>Net profit by account</h3>
        <table>
          <thead><tr><th>Account</th><th>Money in</th><th>Money out</th><th>Net</th></tr></thead>
          <tbody>{d.by_account.map(a => <tr key={a.id}><td>{a.name} <small className="muted">{label(a.kind)}</small></td><td style={{ color: '#147d52' }}>{rs(a.income)}</td><td style={{ color: '#b42318' }}>{rs(a.expense)}</td><td><b style={{ color: a.net < 0 ? '#b42318' : undefined }}>{rs(a.net)}</b></td></tr>)}</tbody>
        </table>
      </div>
      <div className="card"><h3>Last 6 months <small className="muted">green income · orange expense</small></h3><Bars months={d.months} /></div>
    </section>
  )
}

// Day book (Salon Central style): opening balance, then each day's entries with money in, money out and a running balance,
// a closing line per day and per month, and a total. One account shows its own book; "all accounts" shows the whole business.
export function AccLedger() {
  const [r, setR] = useState({ from: monthStart(), to: todayStr() })
  const [f, setF] = useState({ flow: '', account: '', q: '' })
  const [meta, reloadMeta] = useApi('/acc/meta')
  const [d, reload, error] = useApi(`/acc/entries?from=${r.from}&to=${r.to}&account=${f.account}&q=${encodeURIComponent(f.q)}`)
  const [open, setOpen] = useState(false)
  const { run, error: err2 } = useAction()
  const done = () => { reload(); reloadMeta() }
  const voidIt = e => { const note = prompt('Reason for voiding this entry?'); if (note) run(async () => { await api(`/acc/entries/${e.id}/void`, { body: { note } }); done() }) }
  const acc = +f.account || 0
  // what an entry does to the book being viewed: transfers only count when one side is outside it
  const flowOf = e => {
    if (e.voided_at) return [0, 0]
    if (e.kind === 'income') return [e.amount, 0]
    if (e.kind === 'expense') return [0, e.amount]
    if (!acc) return [0, 0]
    return e.to_account_id === acc ? [e.amount, 0] : [0, e.amount]
  }
  const book = []
  let bal = d?.opening || 0
  for (const e of [...(d?.rows || [])].reverse()) { const [inn, out] = flowOf(e); bal += inn - out; book.push({ ...e, inn, out, balance: bal }) }
  const shown = book.filter(e => !f.flow || (f.flow === 'in' ? e.inn : e.out))
  const days = [], months = []
  for (const e of shown) {
    const m = e.date.slice(0, 7)
    if (months.at(-1)?.key !== m) months.push({ key: m, inn: 0, out: 0, close: 0 })
    if (days.at(-1)?.date !== e.date) days.push({ date: e.date, month: m, rows: [], inn: 0, out: 0, close: 0 })
    const day = days.at(-1), mo = months.at(-1)
    day.rows.push(e); day.inn += e.inn; day.out += e.out; day.close = e.balance
    mo.inn += e.inn; mo.out += e.out; mo.close = e.balance
  }
  const totIn = shown.reduce((s, e) => s + e.inn, 0), totOut = shown.reduce((s, e) => s + e.out, 0)
  const closing = book.at(-1)?.balance ?? d?.opening ?? 0
  const bookName = acc ? meta?.accounts.find(a => a.id === acc)?.name || 'Account' : 'Day book'
  const desc = e => (e.kind === 'transfer' ? `Transfer ${e.account_name} → ${e.to_account_name}` : e.party || e.category)
  const det = e => [e.kind !== 'transfer' && e.category, e.note, e.ref, SOURCE[e.source]].filter(Boolean).join(' · ')
  const excel = async () => {
    const XLSX = await import('xlsx')
    const sheet = [{ Date: r.from, Description: 'Opening balance', Details: '', 'Money In': '', 'Money Out': '', Balance: d.opening },
      ...shown.map(e => ({ Date: e.date, Description: desc(e), Details: det(e), 'Money In': e.inn || '', 'Money Out': e.out || '', Balance: e.balance })),
      { Date: r.to, Description: 'Total balance', Details: '', 'Money In': totIn, 'Money Out': totOut, Balance: closing }]
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sheet), 'Ledger')
    XLSX.writeFile(wb, `ledger-${bookName.replace(/\W+/g, '-')}-${r.from}-to-${r.to}.xlsx`)
  }
  const money = n => (n ? rs(n) : '')
  return (
    <section>
      {open && meta && (meta.accounts.length ? <EntryForm meta={meta} onDone={() => { setOpen(false); done() }} /> : <p className="card">Add a cash or bank account first: <a href="#/accounting/accounts">Bank &amp; cash</a>.</p>)}
      <div className="card ledger-book">
        <div className="row between no-print">
          <h3>{bookName} <small className="muted">{r.from} → {r.to} · {shown.length} entries</small></h3>
          <div className="row"><button className="ghost" onClick={excel} disabled={!d}>Excel</button><button className="ghost" onClick={() => print()}>PDF</button><button onClick={() => setOpen(!open)}>{open ? 'Close' : '+ Add entry'}</button></div>
        </div>
        <div className="row no-print">
          <Range {...r} set={setR} />
          <Select value={f.account} onChange={e => setF({ ...f, account: e.target.value })} options={(meta?.accounts || []).map(a => [a.id, a.name])} blank="All accounts" />
          <Select value={f.flow} onChange={e => setF({ ...f, flow: e.target.value })} options={[['in', 'Money in'], ['out', 'Money out']]} blank="In & out" />
          <input placeholder="Search party, note, category" value={f.q} onChange={e => setF({ ...f, q: e.target.value })} />
        </div>
        {(error || err2) && <p className="error">{error || err2}</p>}
        <div className="scroll">
          <table className="ledger-table">
            <thead><tr><th>Date</th><th>Description</th><th>Details</th><th className="num">Money in</th><th className="num">Money out</th><th className="num">Balance</th><th className="no-print"></th></tr></thead>
            <tbody>
              <tr className="ledger-edge"><td>{r.from}</td><td>Opening balance</td><td /><td /><td /><td className="num">{rs(d?.opening)}</td><td className="no-print" /></tr>
              {months.map(mo => [
                <tr key={mo.key} className="ledger-month"><td colSpan="7">{new Date(mo.key + '-01T12:00:00').toLocaleString('en-GB', { month: 'long', year: 'numeric' })}</td></tr>,
                ...days.filter(x => x.month === mo.key).flatMap(day => [
                  ...day.rows.map(e => (
                    <tr key={e.id} className={e.voided_at ? 'muted voided' : ''}>
                      <td className="nowrap">{e.date}</td><td><b>{desc(e)}</b></td><td><small className="muted">{det(e)}</small></td>
                      <td className="num in">{money(e.inn)}</td><td className="num out">{money(e.out)}</td><td className="num"><b>{rs(e.balance)}</b></td>
                      <td className="no-print">{!e.voided_at && <button className="ghost" onClick={() => voidIt(e)}>Void</button>}</td>
                    </tr>)),
                  <tr key={'d' + day.date} className="ledger-day"><td /><td>Closing · {day.date}</td><td /><td className="num in">{money(day.inn)}</td><td className="num out">{money(day.out)}</td><td className="num">{rs(day.close)}</td><td className="no-print" /></tr>,
                ]),
                <tr key={'m' + mo.key} className="ledger-edge"><td /><td>Month closing balance</td><td /><td className="num in">{rs(mo.inn)}</td><td className="num out">{rs(mo.out)}</td><td className="num">{rs(mo.close)}</td><td className="no-print" /></tr>,
              ])}
              {d && shown.length === 0 && <tr><td colSpan="7" className="muted">No entries in this period.</td></tr>}
              <tr className="ledger-edge"><td>{r.to}</td><td>Total balance</td><td /><td className="num in">{rs(totIn)}</td><td className="num out">{rs(totOut)}</td><td className="num">{rs(closing)}</td><td className="no-print" /></tr>
            </tbody>
          </table>
        </div>
        <p className="muted"><small>Balance is the opening balance plus money in minus money out. Voided entries are struck through and don't count. Transfers between your own accounts only show when you view a single account.</small></p>
      </div>
    </section>
  )
}

export function AccBills() {
  const [meta] = useApi('/acc/meta')
  const [vendors, reloadV] = useApi('/acc/vendors')
  const [bills, reload, error] = useApi('/acc/bills')
  const { run, error: err2, busy } = useAction()
  const [paying, setPaying] = useState(null)
  const done = () => { reload(); reloadV() }
  const addVendor = e => { const form = e.target, body = formData(e); run(async () => { await api('/acc/vendors', { body }); form.reset(); reloadV() }) }
  const addBill = e => { const form = e.target, body = formData(e); run(async () => { await api('/acc/bills', { body }); form.reset(); done() }) }
  const pay = e => { const body = formData(e); run(async () => { await api(`/acc/bills/${paying.id}/pay`, { body }); setPaying(null); done() }) }
  const voidBill = b => { if (confirm('Void this bill?')) run(async () => { await api(`/acc/bills/${b.id}/void`, { body: {} }); done() }) }
  const owed = bills?.reduce((s, b) => s + b.balance, 0) || 0
  return (
    <section>
      <div className="card"><small className="muted">Total payable</small><h2>{rs(owed)}</h2></div>
      {paying && (
        <form className="card grid" onSubmit={pay}>
          <h3 className="wide">Pay {paying.vendor_name} {paying.bill_no && `· ${paying.bill_no}`} <small className="muted">balance {rs(paying.balance)}</small></h3>
          <label>Amount<input type="number" name="amount" min="1" max={paying.balance} defaultValue={paying.balance} required /></label>
          <label>Date<input type="date" name="date" defaultValue={todayStr()} max={todayStr()} required /></label>
          <label>Pay from<Select name="account_id" required options={(meta?.accounts || []).map(a => [a.id, `${a.name} (${rs(a.balance)})`])} /></label>
          <label>Reference<input name="ref" /></label>
          <div className="wide row"><button disabled={busy}>Record payment</button><button type="button" className="ghost" onClick={() => setPaying(null)}>Cancel</button></div>
        </form>
      )}
      <form className="card row" onSubmit={addBill}>
        <b>New bill</b>
        <Select name="vendor_id" required options={(vendors || []).filter(v => v.active).map(v => [v.id, v.name])} blank="Vendor…" />
        <input name="bill_no" placeholder="Bill no." />
        <input type="date" name="date" defaultValue={todayStr()} required aria-label="Bill date" />
        <input type="date" name="due_date" aria-label="Due date" title="Due date" />
        <Select name="category" required options={(meta?.expense || []).map(c => [c, c])} blank="Category…" />
        <input type="number" min="1" name="amount" placeholder="Amount" required />
        <button disabled={busy}>Add bill</button>
      </form>
      {(error || err2) && <p className="error">{error || err2}</p>}
      <div className="card scroll">
        <h3>Bills</h3>
        <table>
          <thead><tr><th>Vendor</th><th>Bill</th><th>Due</th><th>Amount</th><th>Paid</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {bills?.map(b => (
              <tr key={b.id} className={b.status === 'void' ? 'muted' : ''}>
                <td><b>{b.vendor_name}</b><small className="muted"><br />{b.category}</small></td><td>{b.bill_no || '—'}<small className="muted"><br />{b.date}</small></td>
                <td>{b.due_date || '—'}</td><td className="nowrap">{rs(b.amount)}</td><td className="nowrap">{rs(b.paid)}</td>
                <td style={{ color: b.status === 'overdue' ? '#b42318' : b.status === 'paid' ? '#147d52' : undefined }}>{label(b.status)}</td>
                <td className="nowrap">{b.balance > 0 && <button onClick={() => setPaying(b)}>Pay</button>}{' '}{b.status !== 'void' && b.paid === 0 && <button className="ghost" onClick={() => voidBill(b)}>Void</button>}</td>
              </tr>
            ))}
            {bills?.length === 0 && <tr><td colSpan="7" className="muted">No bills yet. Add a vendor below, then a bill above.</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="card scroll">
        <h3>Vendors</h3>
        <table><tbody>
          {vendors?.map(v => <tr key={v.id}><td><b>{v.name}</b><small className="muted"><br />{v.phone}</small></td><td className="nowrap">{v.owed ? <>Owed <b>{rs(v.owed)}</b></> : <span className="muted">Settled</span>}</td></tr>)}
        </tbody></table>
        <form className="row" onSubmit={addVendor} style={{ marginTop: 12 }}><input name="name" placeholder="Vendor name *" required /><input name="phone" placeholder="Phone" /><button disabled={busy}>Add vendor</button></form>
      </div>
    </section>
  )
}

export function AccAccounts() {
  const [rows, reload, error] = useApi('/acc/accounts')
  const { run, error: err2, busy } = useAction()
  const add = e => { const form = e.target, body = formData(e); run(async () => { await api('/acc/accounts', { body }); form.reset(); reload() }) }
  const patch = (a, body) => run(async () => { await api('/acc/accounts/' + a.id, { method: 'PATCH', body }); reload() })
  const opening = a => { const v = prompt(`Opening balance for ${a.name} (${CUR})`, a.opening_balance); if (v !== null) patch(a, { opening_balance: v }) }
  return (
    <section>
      <div className="card scroll">
        <h3>Cash and bank accounts</h3>
        {(error || err2) && <p className="error">{error || err2}</p>}
        <table>
          <thead><tr><th>Account</th><th>Type</th><th>Opening</th><th>Balance</th><th></th></tr></thead>
          <tbody>
            {rows?.map(a => (
              <tr key={a.id} className={a.active ? '' : 'muted'}>
                <td><b>{a.name}</b></td><td>{label(a.kind)}</td>
                <td><button className="ghost" onClick={() => opening(a)}>{rs(a.opening_balance)}</button></td>
                <td className="nowrap"><b>{rs(a.balance)}</b></td>
                <td><button className="ghost" onClick={() => patch(a, { active: !a.active })}>{a.active ? 'Hide' : 'Show'}</button></td>
              </tr>
            ))}
            {rows?.length === 0 && <tr><td colSpan="5" className="muted">No accounts yet.</td></tr>}
          </tbody>
        </table>
        <form className="row" onSubmit={add} style={{ marginTop: 12 }}>
          <input name="name" placeholder="e.g. Office cash, HBL current" required />
          <Select name="kind" required blank={null} options={[['cash', 'Cash'], ['bank', 'Bank'], ['petty', 'Petty cash']]} />
          <input name="opening_balance" type="number" placeholder="Opening balance" />
          <button disabled={busy}>Add account</button>
        </form>
        <p className="muted"><small>CRM money you import goes to your first Cash account for cash payments and your first Bank account for everything else.</small></p>
      </div>
    </section>
  )
}

// Petty cash: a small float kept in the office. Top it up from cash/bank (a transfer), log each small spend (an expense from it).
export function AccPetty() {
  const [accounts, reload, error] = useApi('/acc/accounts')
  const [meta] = useApi('/acc/meta')
  const petty = (accounts || []).filter(a => a.kind === 'petty' && a.active)
  const [sel, setSel] = useState('')
  const box = petty.find(a => String(a.id) === sel) || petty[0]
  const [d, reloadList] = useApi(box ? `/acc/entries?account=${box.id}&from=${monthStart()}&to=${todayStr()}` : null)
  const { run, error: err2, busy } = useAction()
  const [mode, setMode] = useState(null) // 'spend' | 'topup'
  const done = () => { setMode(null); reload(); reloadList() }
  const create = e => { const body = { ...formData(e), kind: 'petty' }; run(async () => { await api('/acc/accounts', { body }); reload() }) }
  const save = e => {
    const b = formData(e)
    const body = mode === 'spend' ? { kind: 'expense', account_id: box.id, ...b } : { kind: 'transfer', to_account_id: box.id, ...b }
    run(async () => { await api('/acc/entries', { body }); done() })
  }
  const voidIt = e => { const note = prompt('Reason for voiding this entry?'); if (note) run(async () => { await api(`/acc/entries/${e.id}/void`, { body: { note } }); done() }) }
  if (error) return <p className="error">{error}</p>
  if (!accounts) return <Skeleton className="pad" />
  if (!box) return (
    <form className="card grid" onSubmit={create}>
      <h3 className="wide">Set up petty cash</h3>
      <p className="muted wide">Keep a small cash float in the office for tea, fuel, photocopies and the like. Top it up from your main cash or bank, and log every small spend here.</p>
      <label>Name<input name="name" defaultValue="Petty cash" required /></label>
      <label>Cash in the box now ({CUR})<input name="opening_balance" type="number" min="0" defaultValue="0" /></label>
      {err2 && <p className="error wide">{err2}</p>}
      <div className="wide row"><button disabled={busy}>Create petty cash</button></div>
    </form>
  )
  const sources = (meta?.accounts || []).filter(a => a.id !== box.id).map(a => [a.id, `${a.name} (${rs(a.balance)})`])
  const rows = d?.rows || []
  const spent = rows.filter(e => !e.voided_at && e.kind === 'expense').reduce((s, e) => s + e.amount, 0)
  const topped = rows.filter(e => !e.voided_at && e.kind === 'transfer' && e.to_account_id === box.id).reduce((s, e) => s + e.amount, 0)
  return (
    <section>
      {petty.length > 1 && <Select value={String(box.id)} onChange={e => setSel(e.target.value)} options={petty.map(a => [a.id, a.name])} blank={null} />}
      <div className="cards">
        <div className="card"><small className="muted">{box.name} · in the box</small><h2 style={{ color: box.balance < 0 ? '#b42318' : undefined }}>{rs(box.balance)}</h2></div>
        <div className="card"><small className="muted">Spent this month</small><h2 style={{ color: '#b42318' }}>{rs(spent)}</h2></div>
        <div className="card"><small className="muted">Topped up this month</small><h2 style={{ color: '#147d52' }}>{rs(topped)}</h2></div>
      </div>
      <div className="row">
        <button onClick={() => setMode(mode === 'spend' ? null : 'spend')}>− Record a spend</button>
        <button className="ghost" onClick={() => setMode(mode === 'topup' ? null : 'topup')}>+ Top up</button>
      </div>
      {mode && (
        <form className="card grid" onSubmit={save} key={mode}>
          <h3 className="wide">{mode === 'spend' ? `Spend from ${box.name}` : `Top up ${box.name}`}</h3>
          <label>Date<input type="date" name="date" defaultValue={todayStr()} max={todayStr()} required /></label>
          <label>Amount ({CUR})<input type="number" min="1" name="amount" required autoFocus /></label>
          {mode === 'spend'
            ? <><label>Category<Select name="category" required options={(meta?.expense || []).map(c => [c, c])} /></label><label>Paid to<input name="party" placeholder="e.g. Tea stall, fuel station" /></label></>
            : <label>From account<Select name="account_id" required options={sources} /></label>}
          <label className="wide">Note<input name="note" placeholder={mode === 'spend' ? 'What it was for' : ''} /></label>
          {err2 && <p className="error wide">{err2}</p>}
          <div className="wide row"><button disabled={busy}>Save</button><button type="button" className="ghost" onClick={() => setMode(null)}>Cancel</button></div>
        </form>
      )}
      <div className="card scroll">
        <h3>This month</h3>
        <table>
          <thead><tr><th>Date</th><th>Details</th><th>In</th><th>Out</th><th></th></tr></thead>
          <tbody>
            {rows.map(e => {
              const inn = e.kind === 'transfer' && e.to_account_id === box.id
              return (
                <tr key={e.id} className={e.voided_at ? 'muted voided' : ''} style={e.voided_at ? { textDecoration: 'line-through' } : null}>
                  <td className="nowrap">{e.date}</td>
                  <td><b>{inn ? `Top up from ${e.account_name}` : e.kind === 'transfer' ? `Moved to ${e.to_account_name}` : e.category}</b>{e.party && ` · ${e.party}`}<small className="muted">{e.note && <><br />{e.note}</>}</small></td>
                  <td className="nowrap" style={{ color: '#147d52' }}>{inn ? rs(e.amount) : ''}</td>
                  <td className="nowrap" style={{ color: '#b42318' }}>{inn ? '' : rs(e.amount)}</td>
                  <td>{!e.voided_at && <button className="ghost" onClick={() => voidIt(e)}>Void</button>}</td>
                </tr>
              )
            })}
            {d && rows.length === 0 && <tr><td colSpan="5" className="muted">Nothing this month yet.</td></tr>}
          </tbody>
        </table>
        <p className="muted"><small>Spends count as company expenses in Expenses and Net profit. Top-ups only move money between your own accounts, so they are not income or expense.</small></p>
      </div>
    </section>
  )
}
