import { useState } from 'react'
import { useApi, pkr, phone } from './api.js'
import { Skeleton } from './Icon.jsx'
import { propLabel, STATUS_COLOR } from './Properties.jsx'
import { Bookings } from './Stays.jsx'

// Rentals: the rental side of Properties on its own page, split into tabs by what needs doing.
// Same data as Properties (/api/properties); a row opens the property page with its lease, rent ledger and maintenance.
const TABS = [
  ['all', 'All rentals', () => true],
  ['let', 'Let', p => p.status === 'Let'],
  ['vacant', 'Vacant', p => p.status === 'Vacant'],
  ['overdue', 'Rent overdue', p => p.status === 'Rent overdue'],
  ['ending', 'Leases ending', p => p.status === 'Ending' || p.status === 'Ending soon'],
  ['stays', 'Short stays', null],
]

export default function Rentals() {
  const [rows, , error] = useApi('/properties')
  const [tab, setTab] = useState('all')
  const [q, setQ] = useState('')
  const test = TABS.find(t => t[0] === tab)[2]
  const count = fn => rows?.filter(fn).length ?? 0
  const shown = test && rows?.filter(p => test(p) && (!q || [propLabel(p), p.owner_name, p.lease?.tenant_name, p.address].join(' ').toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => tab === 'ending' ? a.lease.days_left - b.lease.days_left : tab === 'overdue' ? b.lease.overdue - a.lease.overdue : 0)
  const let_ = rows?.filter(p => p.lease) || []
  return (
    <section>
      {error && <p className="error">{error}</p>}
      {rows && <div className="kpis" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))" }}>
        <div><small className="muted">Units</small><b>{rows.length}</b></div>
        <div><small className="muted">Occupancy</small><b>{rows.length ? Math.round(let_.length / rows.length * 100) : 0}%</b><small className="muted">{let_.length} let · {rows.length - let_.length} vacant</small></div>
        <div><small className="muted">Monthly rent roll</small><b>{pkr(let_.reduce((s, p) => s + (p.lease.rent || 0), 0))}</b></div>
        <div><small className="muted">Rent overdue</small><b className={let_.some(p => p.lease.overdue) ? 'error' : ''}>{pkr(let_.reduce((s, p) => s + (p.lease.overdue || 0), 0))}</b></div>
      </div>}
      <div className="row between" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div className="tabs" style={{ flexWrap: 'wrap' }}>
          {TABS.map(([k, l, fn]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}{fn && rows ? ` ${count(fn)}` : ''}</button>)}
        </div>
        {tab !== 'stays' && <div className="row">
          <input type="search" placeholder="Search property, owner, tenant" value={q} onChange={e => setQ(e.target.value)} />
          <a className="button" href="#/properties">+ Add property</a>
        </div>}
      </div>
      {tab === 'stays' ? <Bookings /> : !rows ? <Skeleton /> : (
        <div className="card scroll" style={{ marginTop: 14 }}>
          <table>
            <thead><tr><th>Property</th><th>Status</th><th>Owner</th><th>Tenant</th><th>Rent</th><th>Lease ends</th><th>Overdue</th></tr></thead>
            <tbody>
              {shown.map(p => (
                <tr key={p.id} className="clickable" onClick={() => { location.hash = '#/properties/' + p.id }}>
                  <td><b>{propLabel(p)}</b><small className="muted"><br />{p.kind}{p.bedrooms ? ` · ${p.bedrooms} bed` : ''}{p.managed ? ' · managed' : ''}</small></td>
                  <td><span className="status" style={{ background: STATUS_COLOR[p.status], color: '#fff' }}>{p.status}</span></td>
                  <td>{p.owner_name || '—'}</td>
                  <td>{p.lease ? <>{p.lease.tenant_name}<small className="muted"><br />{phone(p.lease.tenant_phone)}</small></> : <span className="muted">Vacant</span>}</td>
                  <td className="nowrap">{p.lease ? pkr(p.lease.rent) : '—'}</td>
                  <td className="nowrap">{p.lease ? <>{p.lease.end_date}<small className="muted"><br />{p.lease.days_left < 0 ? `${-p.lease.days_left} days ago` : `${p.lease.days_left} days left`}</small></> : '—'}</td>
                  <td className={'nowrap' + (p.lease?.overdue ? ' error' : '')}>{p.lease?.overdue ? pkr(p.lease.overdue) : '—'}</td>
                </tr>
              ))}
              {!shown.length && <tr><td colSpan="7" className="muted">{rows.length ? 'Nothing here.' : 'No rental properties yet. Add one under Properties.'}</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
