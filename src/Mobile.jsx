// Phone-only screens (shown under 900px, see .m-only in style.css). Desktop keeps its own layouts.
import { useState } from 'react'
import { useApi, useMeta, fmt, pkr, CUR } from './api.js'
import { Status } from './Leads.jsx'
import Icon, { Skeleton } from './Icon.jsx'

export const ini = name => (name || '?').split(' ').filter(Boolean).map(w => w[0]).join('').slice(0, 2).toUpperCase()
export const ago = d => {
  if (!d) return '—'
  const m = Math.abs(Date.now() - new Date(d)) / 6e4
  return m < 60 ? Math.max(1, m | 0) + 'm' : m < 1440 ? (m / 60 | 0) + 'h' : (m / 1440 | 0) + 'd'
}
export const money = n => `${CUR} ${pkr(n)}`
export const budget = l => (l.budget_min || l.budget_max)
  ? `${CUR} ${[l.budget_min, l.budget_max].filter(Boolean).map(pkr).join('–')}` : null
// what the lead wants, in one line: "House · DHA Lahore · PKR 2.5 Cr"
export const want = l => [l.property_type, l.locations || l.project || l.city, budget(l)].filter(Boolean).join(' · ')

// % change pill: green when better, red when worse
export function Change({ cur, prev, lowerIsBetter, unit = '%' }) {
  if (cur == null || !prev) return null
  const d = unit === '%' ? Math.round((100 * (cur - prev)) / prev) : Math.round(cur - prev)
  if (!d) return <span className="pill">no change</span>
  const good = lowerIsBetter ? d < 0 : d > 0
  const text = unit === '%' ? `${d > 0 ? '+' : '−'}${Math.abs(d)}%` : `${Math.abs(d)}${unit} ${d < 0 ? 'faster' : 'slower'}`
  return <span className={'pill ' + (good ? 'good' : 'bad')}>{text}</span>
}

function Spark({ values }) {
  if (values.length < 2) return null
  const max = Math.max(1, ...values), pts = values.map((v, i) => `${(i * 60) / (values.length - 1)},${22 - (20 * v) / max}`)
  return <svg className="spark" viewBox="0 0 62 24" aria-hidden="true"><polyline points={pts.join(' ')} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" /><circle cx={pts.at(-1).split(',')[0]} cy={pts.at(-1).split(',')[1]} r="2" fill="currentColor" /></svg>
}

export function Ring({ value, label }) {
  return <div className="mring" style={{ '--p': Math.max(0, Math.min(100, value)) }}><span><b>{value}{label === 'score' ? '' : '%'}</b><small>{label}</small></span></div>
}

const SEGS = [['today', 'Today'], ['week', 'Week'], ['month', 'Month'], ['d90', 'Quarter']]
const PERIOD_WORD = { today: 'today', week: 'this week', month: 'this month', d90: 'this quarter' }
const SHADES = ['#9a3412', '#f25c00', '#fb8a3c', '#fdba8c', '#fde3cf', '#efe9e4']

export function MHome({ d, period, setPeriod }) {
  const m = useMeta()
  const isAgent = m.me.role === 'agent'
  const [pending] = useApi(m.can('approve_lost') ? '/leads?filter=pending&size=1' : null)
  const seg = <div className="mseg">{SEGS.map(([k, l]) => <button key={k} className={period === k ? 'on' : ''} onClick={() => setPeriod(k)}>{l}</button>)}</div>
  if (!d) return <div className="m-only mpage">{seg}{[0, 1, 2].map(i => <Skeleton key={i} className="mcard" rows={3} />)}</div>
  const k = d.kpi, p = d.prev
  const conv = k.leads ? Math.round((100 * (k.booked || 0)) / k.leads) : 0
  // last 12 days ending today, empty days included
  const days = Array.from({ length: 12 }, (_, i) => {
    const day = new Date(Date.now() + 5 * 3600e3 - (11 - i) * 864e5).toISOString().slice(0, 10)
    return { d: day, leads: d.daily.find(x => x.d === day)?.leads || 0 }
  })
  const maxDay = Math.max(1, ...days.map(x => x.leads))
  // funnel: how many leads got at least this far (Lost/Junk/Not Reachable are exits, not stages)
  const exits = ['Lost', 'Junk', 'Not Reachable']
  const stages = m.settings.statuses.filter(s => !exits.includes(s))
  const count = s => d.funnel.find(x => x.status === s)?.n || 0
  const reached = i => stages.slice(i).reduce((sum, s) => sum + count(s), 0)
  const funnel = [['Leads', k.leads || 0], ...stages.slice(1).map((s, i) => [s, reached(i + 1)])]
  // sources: campaigns folded into their source, top 5 + the rest
  const bySrc = Object.entries(d.sources.reduce((a, s) => ({ ...a, [s.source]: (a[s.source] || 0) + s.leads }), {})).sort((a, b) => b[1] - a[1])
  const src = bySrc.length > 6 ? [...bySrc.slice(0, 5), ['Other', bySrc.slice(5).reduce((s, x) => s + x[1], 0)]] : bySrc
  const srcTotal = src.reduce((s, x) => s + x[1], 0) || 1
  const agents = [...d.agents].sort((a, b) => b.booked - a.booked || b.leads - a.leads).slice(0, 5)
  const maxAgent = Math.max(1, ...agents.map(a => a.leads))
  const pct = (n, of) => (of ? Math.round((100 * n) / of) : 0)
  return (
    <div className="m-only mpage">
      {seg}
      {pending?.total > 0 && <a className="mcard mapprove" href="#/leads?filter=pending">
        <span className="micon soft"><Icon name="check" size={20} /></span>
        <div><b>{pending.total} approval{pending.total === 1 ? '' : 's'} waiting</b><small>Lost / Junk requests to review</small></div><i>›</i>
      </a>}
      <div className="mhero">
        <div className="row between top">
          <div><small>Booked {PERIOD_WORD[period]}</small><b className="big">{k.booked || 0}</b>
            <span className="vs"><Change cur={k.booked || 0} prev={p.booked} /> vs last period</span></div>
          <Ring value={conv} label="converted" />
        </div>
        <div className="row between line"><span>Leads <b>{k.leads || 0}</b></span><span>Contacted <b>{k.contacted || 0}</b></span></div>
        <div className="bars">{days.map((x, i) => <i key={x.d} className={i === days.length - 1 ? 'now' : ''} style={{ height: 6 + (44 * x.leads) / maxDay + 'px' }} title={`${x.d}: ${x.leads} leads`} />)}</div>
        <div className="row between foot"><small>12 days ago</small><small>Today</small></div>
      </div>
      <div className="mkpis">
        <div className="mcard"><small>Active leads</small><b>{k.leads || 0}</b><div className="row between"><Change cur={k.leads} prev={p.leads} /><Spark values={d.daily.map(x => x.leads)} /></div></div>
        <div className="mcard"><small>Contacted</small><b>{k.contacted || 0}</b><div className="row between"><Change cur={k.contacted} prev={p.contacted} /><Spark values={d.daily.map(x => x.contacted || 0)} /></div></div>
        <div className="mcard"><small>Site visits</small><b>{d.visits.total || 0}</b><div className="row between"><span className="pill">{d.visits.verified || 0} verified</span></div></div>
        <div className="mcard"><small>Avg response</small><b>{k.avg_response == null ? '—' : Math.round(k.avg_response) + 'm'}</b><div className="row between"><Change cur={k.avg_response} prev={p.avg_response} lowerIsBetter unit="m" /></div></div>
      </div>
      {k.overdue > 0 && <a className="mcard mapprove warnbox" href="#/leads?filter=overdue">
        <span className="micon soft"><Icon name="alert" size={20} /></span>
        <div><b>{k.overdue} overdue follow-up{k.overdue === 1 ? '' : 's'}</b><small>Target is zero</small></div><i>›</i>
      </a>}
      <div className="mcard">
        <div className="row between mh3"><h3>Conversion funnel</h3><small className="muted">{PERIOD_WORD[period]}</small></div>
        {funnel.map(([label, n]) => (
          <div key={label} className="mfun"><div className="row between"><span>{label}</span><span><b>{n}</b> · {pct(n, k.leads)}%</span></div><div className="track"><i style={{ width: pct(n, k.leads) + '%' }} /></div></div>
        ))}
        <div className="row between mfoot"><span>Lead to booking</span><b>{conv}%</b></div>
      </div>
      <div className="mcard">
        <div className="row between mh3"><h3>Lead sources</h3><small className="muted">{k.leads || 0} leads</small></div>
        <div className="mstack">{src.map(([s, n], i) => <i key={s} style={{ flex: n, background: SHADES[i] }} />)}</div>
        {src.map(([s, n], i) => <div key={s} className="msrc"><i style={{ background: SHADES[i] }} /><span>{s}</span><b>{n}</b><small>{pct(n, srcTotal)}%</small></div>)}
        {!src.length && <p className="muted">No leads in this period.</p>}
      </div>
      {isAgent ? (
        <div className="mcard">
          <div className="row between mh3"><h3>My follow-ups</h3><small className="muted">{d.mine.length}</small></div>
          {d.mine.map(l => <a key={l.id} className="magent" href={'#/leads/' + l.id}><span className="mav">{ini(l.name)}</span><div><b>{l.name}</b><small className={l.next_action_at && l.next_action_at < new Date().toISOString() ? 'error' : 'muted'}>{l.next_action || 'First contact'} · {fmt(l.next_action_at)}</small></div><Status s={l.status} /></a>)}
          {!d.mine.length && <p className="muted">Nothing due.</p>}
        </div>
      ) : (
        <div className="mcard">
          <div className="row between mh3"><h3>Top agents</h3><a href="#/reports" className="mlink">Team</a></div>
          {agents.map((a, i) => (
            <div key={a.id} className="magent"><span className="rank">{i + 1}</span><span className={'mav' + (i ? '' : ' solid')}>{ini(a.name)}</span>
              <div><div className="row between"><b>{a.name}</b><b>{a.booked} booked</b></div><div className="track"><i style={{ width: (100 * a.leads) / maxAgent + '%' }} /></div>
                <small className="muted">{a.leads} leads · {a.avg_response_min ?? '—'}m avg response</small></div>
            </div>
          ))}
          {!agents.length && <p className="muted">No assigned leads in this period.</p>}
        </div>
      )}
    </div>
  )
}

// one lead in the phone list
export function MLeadCard({ l }) {
  const now = new Date().toISOString(), due = l.next_action_at
  const tel = (l.phone || '').replace(/\D/g, '')
  const masked = (l.phone || '').includes('*')
  const sla = due ? (due < now ? <span className="sla late">Overdue {ago(due)}</span>
    : Date.parse(due) - Date.now() < 864e5 ? <span className="sla">Due in {ago(due)}</span> : <span className="sla calm">Follow up {fmt(due).split(',')[0]}</span>)
    : l.status === 'New' ? <span className="sla late">Not contacted yet</span>
    : <span className="mscore">Score <b>{l.score ?? 0}</b><i><u style={{ width: Math.min(100, l.score || 0) + '%' }} /></i></span>
  return (
    <div className="mcard mlead">
      <a className="mlead-top" href={'#/leads/' + l.id}>
        <span className="mav">{ini(l.name)}</span>
        <div><div className="row between"><b>{l.name}</b><Status s={l.status} /></div>
          <span className="req">{want(l) || 'No requirement yet'}</span>
          <small className="muted">{l.source} · {ago(l.created_at)} ago · {l.agent_name || 'Unassigned'}</small></div>
      </a>
      <div className="mlead-foot">
        {sla}
        {tel && !masked && <span className="acts">
          <a className="msq" href={'https://wa.me/' + tel} target="_blank" rel="noreferrer" aria-label={'WhatsApp ' + l.name}><Icon name="ask" size={19} /></a>
          <a className="msq" href={'tel:+' + tel} aria-label={'Call ' + l.name}><Icon name="phone" size={19} /></a>
        </span>}
      </div>
    </div>
  )
}

// pipeline as a list: value is the lead's budget, weight grows with the stage
export function MPipeline({ data }) {
  const m = useMeta()
  const [stage, setStage] = useState('')
  if (!data) return [0, 1, 2, 3].map(i => <Skeleton key={i} className="mcard" rows={2} />)
  const open = m.settings.statuses.filter(s => !m.settings.closed_statuses.includes(s))
  const prob = s => Math.round((100 * (open.indexOf(s) + 1)) / (open.length + 1))
  const val = l => l.budget_max || l.budget_min || 0
  const rows = data.rows.filter(l => open.includes(l.status))
  const total = rows.reduce((s, l) => s + val(l), 0)
  const weighted = rows.reduce((s, l) => s + (val(l) * prob(l.status)) / 100, 0)
  const by = open.map(s => [s, rows.filter(l => l.status === s)]).filter(([, ls]) => ls.length)
  const sum = ls => ls.reduce((s, l) => s + val(l), 0)
  const shade = i => SHADES[Math.max(0, SHADES.length - 2 - Math.round((i * (SHADES.length - 2)) / Math.max(1, by.length - 1)))]
  return (
    <>
      <div className="mcard mforecast">
        <small className="muted">{total ? 'Weighted forecast' : 'Open pipeline'}</small>
        <b className="big">{total ? money(weighted) : rows.length + ' leads'}</b>
        <small className="muted">{total ? `of ${money(total)} open · ${rows.length} leads` : 'Add budgets to leads to see a value forecast'}</small>
        <div className="mstack">{by.map(([s, ls], i) => <i key={s} style={{ flex: total ? sum(ls) || 0.0001 : ls.length, background: shade(i) }} />)}</div>
        <div className="mlegend">{by.map(([s, ls], i) => <span key={s}><i style={{ background: shade(i) }} />{s}<b>{total ? money(sum(ls)) : ls.length}</b></span>)}</div>
      </div>
      <div className="chips">
        <button className={stage ? '' : 'on'} onClick={() => setStage('')}>All {rows.length}</button>
        {by.map(([s, ls]) => <button key={s} className={stage === s ? 'on' : ''} onClick={() => setStage(s)}>{s} {ls.length}</button>)}
      </div>
      {[...by].reverse().filter(([s]) => !stage || s === stage).map(([s, ls]) => (
        <div key={s}>
          <div className="row between mgroup"><b>{s} · {ls.length}</b>{sum(ls) > 0 && <span className="muted">{money(sum(ls))}</span>}</div>
          <div className="mcard mdeals">
            {ls.map(l => (
              <a key={l.id} href={'#/leads/' + l.id} className="mdeal">
                <div><b>{[l.property_type, l.locations || l.project || l.city].filter(Boolean).join(', ') || l.name}</b><small className="muted">{l.name} · {l.agent_name || 'Unassigned'}</small></div>
                <div className="right">{val(l) > 0 && <b>{money(val(l))}</b>}<span className={'pill' + (prob(s) >= 60 ? ' good' : '')}>{prob(s)}%</span></div>
              </a>
            ))}
          </div>
        </div>
      ))}
      {!rows.length && <p className="muted">No open leads match.</p>}
    </>
  )
}
