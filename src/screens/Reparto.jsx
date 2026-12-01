import { useMemo, useState } from 'react';
import { GROUPS, GROUP, money2, addMonths, monthLabel, dateLabel, initial, personColor } from '../lib/format.js';

// Ajustes del reparto, guardados en este dispositivo (por hogar).
const KEY = (hid) => `pf-reparto-${hid}`;
const loadCfg = (hid) => {
  try { return { mode: 'igual', groups: ['fijos', 'deudas'], manual: 50, ...JSON.parse(localStorage.getItem(KEY(hid)) || '{}') }; }
  catch { return { mode: 'igual', groups: ['fijos', 'deudas'], manual: 50 }; }
};
const saveCfg = (hid, cfg) => { try { localStorage.setItem(KEY(hid), JSON.stringify(cfg)); } catch { /* sin almacenamiento */ } };

const round2 = (n) => Math.round(n * 100) / 100;
const SPLITTABLE = GROUPS.filter((g) => g.key !== 'ingresos');

// Calcula quién transfiere a quién para que cada uno pague su parte.
function settle(balances) {
  const debt = balances.filter((b) => b.bal < -0.005).map((b) => ({ ...b, left: -b.bal })).sort((a, b) => b.left - a.left);
  const cred = balances.filter((b) => b.bal > 0.005).map((b) => ({ ...b, left: b.bal })).sort((a, b) => b.left - a.left);
  const out = [];
  let i = 0; let j = 0;
  while (i < debt.length && j < cred.length) {
    const amt = round2(Math.min(debt[i].left, cred[j].left));
    if (amt > 0) out.push({ from: debt[i].m, to: cred[j].m, amount: amt });
    debt[i].left -= amt; cred[j].left -= amt;
    if (debt[i].left < 0.005) i += 1;
    if (cred[j].left < 0.005) j += 1;
  }
  return out;
}

export default function Reparto({ data, month }) {
  const hid = data.household.id;
  const [cfg, setCfgState] = useState(() => loadCfg(hid));
  const setCfg = (patch) => { const next = { ...cfg, ...patch }; setCfgState(next); saveCfg(hid, next); };
  const [openPerson, setOpenPerson] = useState(null);

  const members = data.members;
  const two = members.length === 2;
  const next = addMonths(month, 1);
  const catById = Object.fromEntries(data.categories.map((c) => [c.id, c]));

  const r = useMemo(() => {
    const inMonth = data.transactions.filter((t) => t.date >= month && t.date < next);
    const txs = inMonth.filter((t) => cfg.groups.includes(catById[t.category_id]?.grp));
    const paid = Object.fromEntries(members.map((m) => [m.user_id, 0]));
    const byPerson = Object.fromEntries(members.map((m) => [m.user_id, []]));
    let shared = 0; const sharedTx = [];
    for (const t of txs) {
      if (t.paid_by && t.paid_by in paid) { paid[t.paid_by] += Number(t.amount); byPerson[t.paid_by].push(t); }
      else { shared += Number(t.amount); sharedTx.push(t); }
    }
    // Porcentaje que le toca a cada uno
    let pct = Object.fromEntries(members.map((m) => [m.user_id, 1 / Math.max(1, members.length)]));
    let note = null;
    if (cfg.mode === 'ingresos') {
      const inc = Object.fromEntries(members.map((m) => [m.user_id, 0]));
      for (const t of inMonth) if (catById[t.category_id]?.grp === 'ingresos' && t.paid_by in inc) inc[t.paid_by] += Number(t.amount);
      const tot = Object.values(inc).reduce((s, v) => s + v, 0);
      if (tot > 0) pct = Object.fromEntries(members.map((m) => [m.user_id, inc[m.user_id] / tot]));
      else note = 'Aún no hay ingresos registrados este mes con "Recibido por", así que se reparte a partes iguales.';
    } else if (cfg.mode === 'manual' && two) {
      const a = Math.min(100, Math.max(0, Number(cfg.manual) || 0)) / 100;
      pct = { [members[0].user_id]: a, [members[1].user_id]: 1 - a };
    }
    const total = Object.values(paid).reduce((s, v) => s + v, 0);
    const rows = members.map((m, i) => {
      const share = total * pct[m.user_id];
      return { m, i, paid: paid[m.user_id], share, pct: pct[m.user_id], bal: paid[m.user_id] - share, txs: byPerson[m.user_id] };
    });
    return { rows, total, shared, sharedTx, transfers: settle(rows), note, count: txs.length };
  }, [data, month, cfg, members]); // eslint-disable-line react-hooks/exhaustive-deps

  const nameOf = (m) => m.display_name;
  const toggleGroup = (k) => setCfg({ groups: cfg.groups.includes(k) ? cfg.groups.filter((x) => x !== k) : [...cfg.groups, k] });

  if (members.length < 2) {
    return (
      <section className="card">
        <h2>Reparto entre vosotros</h2>
        <p className="small" style={{ margin: 0 }}>Cuando tu pareja se una al hogar (pestaña Hogar → código de invitación) aquí verás qué transferencia hay que hacer cada mes.</p>
      </section>
    );
  }

  return (
    <>
      <section className="hero" style={{ gap: 10 }}>
        <div style={{ fontSize: 13, fontWeight: 600, opacity: 0.85 }}>Transferencia para cuadrar {monthLabel(month).split(' ')[0].toLowerCase()}</div>
        {r.total === 0 ? (
          <div style={{ fontSize: 17, fontWeight: 600 }}>Todavía no hay pagos registrados con "Pagado por" en los grupos elegidos.</div>
        ) : r.transfers.length === 0 ? (
          <div className="big" style={{ fontSize: 30 }}>Estáis en paz</div>
        ) : r.transfers.map((t, k) => (
          <div key={k} className="stack" style={{ gap: 4 }}>
            <div className="big num" style={{ fontSize: 40 }}>{money2(t.amount)}</div>
            <div style={{ fontSize: 16, fontWeight: 600 }}>{nameOf(t.from)} transfiere a {nameOf(t.to)}</div>
          </div>
        ))}
        {r.total > 0 && <div style={{ fontSize: 12, opacity: 0.9 }}>Sobre {money2(r.total)} pagados en {cfg.groups.map((g) => GROUP[g].label.toLowerCase()).join(', ')}.</div>}
      </section>

      <section className="card">
        <h2>Cómo repartís</h2>
        <div className="seg" style={{ gridTemplateColumns: `repeat(${two ? 3 : 2}, minmax(0, 1fr))` }} role="group" aria-label="Forma de reparto">
          <button type="button" aria-pressed={cfg.mode === 'igual'} onClick={() => setCfg({ mode: 'igual' })}>A partes iguales</button>
          <button type="button" aria-pressed={cfg.mode === 'ingresos'} onClick={() => setCfg({ mode: 'ingresos' })}>Según ingresos</button>
          {two && <button type="button" aria-pressed={cfg.mode === 'manual'} onClick={() => setCfg({ mode: 'manual' })}>Personalizado</button>}
        </div>
        {cfg.mode === 'manual' && two && (
          <div className="stack">
            <label className="lbl" htmlFor="pct">{nameOf(members[0])} paga el {Math.round(cfg.manual)}% · {nameOf(members[1])} el {100 - Math.round(cfg.manual)}%</label>
            <input id="pct" type="range" min="0" max="100" step="5" value={cfg.manual} onChange={(e) => setCfg({ manual: Number(e.target.value) })} style={{ accentColor: '#1F5C46', width: '100%', height: 32 }} />
          </div>
        )}
        {cfg.mode === 'ingresos' && !r.note && (
          <span className="small">Proporcional a lo que cobró cada uno este mes: {r.rows.map((x) => `${nameOf(x.m)} ${Math.round(x.pct * 100)}%`).join(' · ')}.</span>
        )}
        {r.note && <div className="note">{r.note}</div>}
        <div className="stack">
          <span className="lbl">Qué gastos se reparten</span>
          <div className="chips">
            {SPLITTABLE.map((g) => <button key={g.key} type="button" className="chip" aria-pressed={cfg.groups.includes(g.key)} onClick={() => toggleGroup(g.key)}>{g.label}</button>)}
          </div>
        </div>
      </section>

      <section className="card list">
        <h2 style={{ padding: '12px 0 4px' }}>Quién pagó qué</h2>
        {r.rows.map((x) => {
          const open = openPerson === x.m.user_id;
          return (
            <div key={x.m.user_id} style={{ borderTop: '1px solid var(--line)' }}>
              <button className="item tap" aria-expanded={open} onClick={() => setOpenPerson(open ? null : x.m.user_id)}>
                <span className="avatar" style={{ background: personColor(x.i) }}>{initial(x.m.display_name)}</span>
                <div className="grow">
                  <span className="title">{nameOf(x.m)}</span>
                  <span className="small num">Pagó {money2(x.paid)} · le toca {money2(x.share)} ({Math.round(x.pct * 100)}%)</span>
                </div>
                <span className="num" style={{ fontSize: 14, fontWeight: 700, color: x.bal > 0.005 ? 'var(--accent)' : x.bal < -0.005 ? 'var(--over)' : 'var(--muted)', textAlign: 'right' }}>
                  {x.bal > 0.005 ? `+${money2(x.bal)}` : x.bal < -0.005 ? `−${money2(-x.bal)}` : '0 €'}
                  <span className="small" style={{ display: 'block', fontWeight: 400 }}>{x.bal > 0.005 ? 'le deben' : x.bal < -0.005 ? 'debe' : 'en paz'}</span>
                </span>
              </button>
              {open && (
                <div style={{ paddingBottom: 8 }}>
                  {x.txs.length === 0 && <div className="small" style={{ padding: '4px 0 8px' }}>No hay pagos suyos en estos grupos este mes.</div>}
                  {x.txs.map((t) => {
                    const c = catById[t.category_id];
                    return (
                      <div key={t.id} className="between num" style={{ fontSize: 13, padding: '6px 0' }}>
                        <span>{t.note || c?.name} <span className="small">· {c?.name} · {dateLabel(t.date)}</span></span>
                        <b>{money2(t.amount)}</b>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
        <div className="small" style={{ padding: '10px 0 12px', borderTop: '1px solid var(--line)' }}>
          Toca a cada uno para ver sus pagos.
          {r.shared > 0 && <> {money2(r.shared)} pagados desde la cuenta común ("Compartido") no entran en el reparto.</>}
        </div>
      </section>

      <p className="small" style={{ textAlign: 'center', margin: 0 }}>
        Para que el cálculo sea correcto, al cargar cada gasto indica en <b>Pagado por</b> desde la cuenta de quién salió.
      </p>
    </>
  );
}
