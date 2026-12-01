import { useMemo, useState } from 'react';
import { supabase } from '../supabase.js';
import { GROUPS, GROUP, money, money2, addMonths, monthLabel, dateLabel, initial, personColor } from '../lib/format.js';

const round2 = (n) => Math.round(n * 100) / 100;
const SPLITTABLE = GROUPS.filter((g) => g.key !== 'ingresos');
const DEFAULT_GROUPS = ['fijos', 'deudas'];

// Respaldo en el teléfono si todavía no se ejecutó migration-reparto.sql en Supabase.
const LKEY = (hid) => `pf-reparto-${hid}`;
const lload = (hid) => { try { return JSON.parse(localStorage.getItem(LKEY(hid)) || '{}'); } catch { return {}; } };
const lsave = (hid, v) => { try { localStorage.setItem(LKEY(hid), JSON.stringify(v)); } catch { /* sin almacenamiento */ } };

// Quién transfiere a quién para que cada uno quede con su parte.
function settle(rows) {
  const debt = rows.filter((b) => b.bal < -0.005).map((b) => ({ ...b, left: -b.bal })).sort((a, b) => b.left - a.left);
  const cred = rows.filter((b) => b.bal > 0.005).map((b) => ({ ...b, left: b.bal })).sort((a, b) => b.left - a.left);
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

export default function Reparto({ data, month, notify }) {
  const hh = data.household;
  const hid = hh.id;
  const synced = 'split_mode' in hh; // ¿se ejecutó la migración?
  const [local, setLocalState] = useState(() => lload(hid));
  const setLocal = (patch) => { const n = { ...local, ...patch }; setLocalState(n); lsave(hid, n); };
  const [basis, setBasis] = useState('plan');
  const [openPerson, setOpenPerson] = useState(null);
  const [pending, setPending] = useState({}); // cambios aún no confirmados por la base de datos

  // Ajustes del hogar (compartidos si hay migración; si no, en este teléfono)
  const cfg = synced
    ? { mode: pending.mode ?? hh.split_mode, pct: pending.pct ?? Number(hh.split_pct), groups: pending.groups ?? hh.split_groups ?? DEFAULT_GROUPS }
    : { mode: local.mode ?? 'igual', pct: local.pct ?? 50, groups: local.groups ?? DEFAULT_GROUPS };
  const catCfg = (c) => synced
    ? { payer: pending[`p-${c.id}`] !== undefined ? pending[`p-${c.id}`] : c.payer ?? null, inSplit: pending[`s-${c.id}`] ?? c.in_split ?? true }
    : { payer: local.payer?.[c.id] ?? null, inSplit: local.inSplit?.[c.id] ?? true };

  const saveHousehold = async (patch, dbPatch) => {
    if (!synced) { setLocal(patch); return; }
    setPending((p) => ({ ...p, ...patch }));
    const { error } = await supabase.from('households').update(dbPatch).eq('id', hid);
    if (error) notify(error.message);
    await data.reload();
    setPending((p) => { const n = { ...p }; Object.keys(patch).forEach((k) => delete n[k]); return n; });
  };
  const setMode = (mode) => saveHousehold({ mode }, { split_mode: mode });
  const setPct = (pct) => saveHousehold({ pct }, { split_pct: pct });
  const setGroups = (groups) => saveHousehold({ groups }, { split_groups: groups });

  const saveCats = async (ids, field, value) => {
    if (!synced) {
      const key = field === 'payer' ? 'payer' : 'inSplit';
      const map = { ...(local[key] || {}) };
      ids.forEach((id) => { map[id] = value; });
      setLocal({ [key]: map });
      return;
    }
    const pk = (id) => `${field === 'payer' ? 'p' : 's'}-${id}`;
    setPending((p) => ({ ...p, ...Object.fromEntries(ids.map((id) => [pk(id), value])) }));
    const { error } = await supabase.from('categories').update({ [field === 'payer' ? 'payer' : 'in_split']: value }).in('id', ids);
    if (error) notify(error.message);
    await data.reload();
    setPending((p) => { const n = { ...p }; ids.forEach((id) => delete n[pk(id)]); return n; });
  };

  const members = data.members;
  const two = members.length === 2;
  const nameOf = (m) => m.display_name;
  const memberById = Object.fromEntries(members.map((m) => [m.user_id, m]));
  const catById = Object.fromEntries(data.categories.map((c) => [c.id, c]));
  const next = addMonths(month, 1);

  const r = useMemo(() => {
    const ids = members.map((m) => m.user_id);
    const zero = () => Object.fromEntries(ids.map((id) => [id, 0]));

    // Porcentaje que le corresponde a cada uno
    let pct = Object.fromEntries(ids.map((id) => [id, 1 / Math.max(1, ids.length)]));
    let note = null;
    if (cfg.mode === 'ingresos') {
      // Ingresos reales del mes; si aún no hay, los del último mes que tenga.
      const incomeTx = data.transactions.filter((t) => catById[t.category_id]?.grp === 'ingresos' && ids.includes(t.paid_by) && t.date < next);
      const lastMonth = incomeTx.map((t) => `${t.date.slice(0, 7)}-01`).sort().pop();
      if (lastMonth) {
        const end = addMonths(lastMonth, 1);
        const inc = zero();
        incomeTx.filter((t) => t.date >= lastMonth && t.date < end).forEach((t) => { inc[t.paid_by] += Number(t.amount); });
        const tot = Object.values(inc).reduce((s, v) => s + v, 0);
        pct = Object.fromEntries(ids.map((id) => [id, inc[id] / tot]));
        if (lastMonth !== month) note = `Calculado con los ingresos de ${monthLabel(lastMonth).toLowerCase()} (este mes aún no hay).`;
      } else {
        note = 'No hay ingresos registrados con "Recibido por", así que se reparte a partes iguales.';
      }
    } else if (cfg.mode === 'manual' && two) {
      const a = Math.min(100, Math.max(0, Number(cfg.pct) || 0)) / 100;
      pct = { [ids[0]]: a, [ids[1]]: 1 - a };
    }

    // Partidas visibles (de los grupos elegidos), con su importe según la base
    const budgetByCat = {};
    for (const b of data.budgets) if (b.month === month) budgetByCat[b.category_id] = Number(b.amount);
    const monthTx = data.transactions.filter((t) => t.date >= month && t.date < next);
    const realByCat = {};
    for (const t of monthTx) realByCat[t.category_id] = (realByCat[t.category_id] || 0) + Number(t.amount);
    const cats = data.categories
      .filter((c) => cfg.groups.includes(c.grp) && (!c.archived || budgetByCat[c.id] || realByCat[c.id]))
      .map((c) => ({ ...c, ...catCfg(c), amount: basis === 'plan' ? budgetByCat[c.id] || 0 : realByCat[c.id] || 0 }))
      .sort((a, b) => GROUPS.findIndex((g) => g.key === a.grp) - GROUPS.findIndex((g) => g.key === b.grp) || a.sort - b.sort);
    const included = cats.filter((c) => c.inSplit);

    const pays = zero(); // lo que sale de la cuenta de cada uno
    const items = Object.fromEntries(ids.map((id) => [id, []]));
    let total = 0; let shared = 0;
    if (basis === 'plan') {
      for (const c of included) {
        if (!c.amount) continue;
        total += c.amount;
        if (c.payer && c.payer in pays) { pays[c.payer] += c.amount; items[c.payer].push({ key: c.id, label: c.name, amount: c.amount }); }
        else ids.forEach((id) => { const a = c.amount * pct[id]; pays[id] += a; items[id].push({ key: c.id, label: `${c.name} (su parte)`, amount: a }); });
      }
    } else {
      const incl = new Set(included.map((c) => c.id));
      for (const t of monthTx) {
        if (!incl.has(t.category_id)) continue;
        if (t.paid_by && t.paid_by in pays) {
          total += Number(t.amount); pays[t.paid_by] += Number(t.amount);
          items[t.paid_by].push({ key: t.id, label: `${t.note || catById[t.category_id]?.name} · ${dateLabel(t.date)}`, amount: Number(t.amount) });
        } else shared += Number(t.amount);
      }
    }
    const rows = members.map((m, i) => {
      const share = total * pct[m.user_id];
      return { m, i, pays: pays[m.user_id], share, pct: pct[m.user_id], bal: pays[m.user_id] - share, items: items[m.user_id] };
    });
    return { rows, total, shared, transfers: settle(rows), note, cats, includedCount: included.length };
  }, [data, month, basis, JSON.stringify(cfg), JSON.stringify(local), JSON.stringify(pending)]); // eslint-disable-line react-hooks/exhaustive-deps

  if (members.length < 2) {
    return (
      <section className="card">
        <h2>Reparto entre vosotros</h2>
        <p className="small" style={{ margin: 0 }}>Cuando tu pareja se una al hogar (pestaña Hogar → código de invitación) aquí verás qué transferencia hay que hacer cada mes.</p>
      </section>
    );
  }

  const plan = basis === 'plan';
  const monthName = monthLabel(month).split(' ')[0].toLowerCase();
  const allIds = r.cats.map((c) => c.id);
  const toggleGroup = (k) => setGroups(cfg.groups.includes(k) ? cfg.groups.filter((x) => x !== k) : [...cfg.groups, k]);
  const payerOpts = [...members.map((m) => ({ id: m.user_id, label: nameOf(m) })), { id: null, label: 'Los dos' }];

  return (
    <>
      <div className="seg" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }} role="group" aria-label="Calcular con">
        <button type="button" aria-pressed={plan} onClick={() => setBasis('plan')}>Según presupuesto</button>
        <button type="button" aria-pressed={!plan} onClick={() => setBasis('real')}>Según gastos reales</button>
      </div>

      <section className="hero" style={{ gap: 10 }}>
        <div style={{ fontSize: 13, fontWeight: 600, opacity: 0.85 }}>
          {plan ? `Transferencia prevista para ${monthName}` : `Transferencia para cuadrar ${monthName}`}
        </div>
        {r.total === 0 ? (
          <div style={{ fontSize: 17, fontWeight: 600 }}>
            {plan ? 'No hay importes de presupuesto en las partidas marcadas.' : 'Todavía no hay pagos registrados con "Pagado por" en las partidas marcadas.'}
          </div>
        ) : r.transfers.length === 0 ? (
          <div className="big" style={{ fontSize: 30 }}>Estáis en paz</div>
        ) : r.transfers.map((t, k) => (
          <div key={k} className="stack" style={{ gap: 4 }}>
            <div className="big num" style={{ fontSize: 40 }}>{money2(t.amount)}</div>
            <div style={{ fontSize: 16, fontWeight: 600 }}>{nameOf(t.from)} transfiere a {nameOf(t.to)}</div>
          </div>
        ))}
        {r.total > 0 && <div style={{ fontSize: 12, opacity: 0.9 }}>Sobre {money2(r.total)} de {r.includedCount} {r.includedCount === 1 ? 'partida' : 'partidas'}.</div>}
      </section>

      <section className="card list">
        <h2 style={{ padding: '12px 0 4px' }}>Cada uno</h2>
        {r.rows.map((x) => {
          const open = openPerson === x.m.user_id;
          return (
            <div key={x.m.user_id} style={{ borderTop: '1px solid var(--line)' }}>
              <button className="item tap" aria-expanded={open} onClick={() => setOpenPerson(open ? null : x.m.user_id)}>
                <span className="avatar" style={{ background: personColor(x.i) }}>{initial(x.m.display_name)}</span>
                <div className="grow">
                  <span className="title">{nameOf(x.m)}</span>
                  <span className="small num">{plan ? 'Debe tener en su cuenta' : 'Pagó'} <b style={{ color: 'var(--ink)' }}>{money2(x.pays)}</b> · le toca {money2(x.share)} ({Math.round(x.pct * 100)}%)</span>
                </div>
                <span className="num" style={{ fontSize: 14, fontWeight: 700, color: x.bal > 0.005 ? 'var(--accent)' : x.bal < -0.005 ? 'var(--over)' : 'var(--muted)', textAlign: 'right' }}>
                  {x.bal > 0.005 ? `+${money2(x.bal)}` : x.bal < -0.005 ? `−${money2(-x.bal)}` : '0 €'}
                  <span className="small" style={{ display: 'block', fontWeight: 400 }}>{x.bal > 0.005 ? 'recibe' : x.bal < -0.005 ? 'transfiere' : 'en paz'}</span>
                </span>
              </button>
              {open && (
                <div style={{ paddingBottom: 8 }}>
                  {x.items.length === 0 && <div className="small" style={{ padding: '4px 0 8px' }}>Nada a su cargo en las partidas marcadas.</div>}
                  {x.items.map((it) => (
                    <div key={it.key} className="between num" style={{ fontSize: 13, padding: '6px 0' }}><span>{it.label}</span><b>{money2(it.amount)}</b></div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
        <div className="small" style={{ padding: '10px 0 12px', borderTop: '1px solid var(--line)' }}>
          Toca a cada uno para ver el detalle.
          {!plan && r.shared > 0 && <> {money2(r.shared)} pagados como "Compartido" (cuenta común) no entran en el reparto.</>}
        </div>
      </section>

      <section className="card">
        <h2>Cómo repartís</h2>
        <div className="seg" style={{ gridTemplateColumns: `repeat(${two ? 3 : 2}, minmax(0, 1fr))` }} role="group" aria-label="Forma de reparto">
          <button type="button" aria-pressed={cfg.mode === 'igual'} onClick={() => setMode('igual')}>A partes iguales</button>
          <button type="button" aria-pressed={cfg.mode === 'ingresos'} onClick={() => setMode('ingresos')}>Según ingresos</button>
          {two && <button type="button" aria-pressed={cfg.mode === 'manual'} onClick={() => setMode('manual')}>Personalizado</button>}
        </div>
        {cfg.mode === 'manual' && two && (
          <div className="stack">
            <label className="lbl" htmlFor="pct">{nameOf(members[0])} el {Math.round(cfg.pct)}% · {nameOf(members[1])} el {100 - Math.round(cfg.pct)}%</label>
            <input id="pct" type="range" min="0" max="100" step="5" defaultValue={cfg.pct} key={cfg.pct}
              onMouseUp={(e) => setPct(Number(e.target.value))} onTouchEnd={(e) => setPct(Number(e.target.value))} onKeyUp={(e) => setPct(Number(e.target.value))}
              style={{ accentColor: '#1F5C46', width: '100%', height: 32 }} />
          </div>
        )}
        {cfg.mode === 'ingresos' && !r.note && <span className="small">Proporcional a lo que cobró cada uno: {r.rows.map((x) => `${nameOf(x.m)} ${Math.round(x.pct * 100)}%`).join(' · ')}.</span>}
        {r.note && <div className="note">{r.note}</div>}
        <span className="small">"Los dos" significa que esa partida se paga entre ambos con este mismo porcentaje.</span>
      </section>

      <section className="card list" style={{ paddingBottom: 12 }}>
        <div className="between" style={{ padding: '12px 0 6px' }}>
          <h2>Partidas del reparto</h2>
          <div className="row" style={{ gap: 12 }}>
            <button className="link" onClick={() => saveCats(allIds, 'in_split', true)}>Todas</button>
            <button className="link" onClick={() => saveCats(allIds, 'in_split', false)}>Ninguna</button>
          </div>
        </div>
        <div className="chips" style={{ paddingBottom: 10 }}>
          {SPLITTABLE.map((g) => <button key={g.key} type="button" className="chip" aria-pressed={cfg.groups.includes(g.key)} onClick={() => toggleGroup(g.key)}>{g.label}</button>)}
        </div>
        {r.cats.length === 0 && <div className="item small">Elige al menos un grupo.</div>}
        {r.cats.map((c) => (
          <div key={c.id} className="stack" style={{ padding: '10px 0', borderTop: '1px solid var(--line)', gap: 8, opacity: c.inSplit ? 1 : 0.55 }}>
            <div className="between">
              <label className="row" style={{ gap: 10, minHeight: 32, cursor: 'pointer', flex: 1, minWidth: 0 }}>
                <input type="checkbox" checked={c.inSplit} onChange={(e) => saveCats([c.id], 'in_split', e.target.checked)} style={{ width: 20, height: 20, accentColor: '#1F5C46', flexShrink: 0 }} />
                <span className="stack" style={{ gap: 0, minWidth: 0 }}>
                  <span style={{ fontSize: 14, fontWeight: 600 }}>{c.name}</span>
                  <span className="small">{GROUP[c.grp].label}</span>
                </span>
              </label>
              <span className="num" style={{ fontSize: 14, fontWeight: 700 }}>{money(c.amount)}</span>
            </div>
            {plan && c.inSplit && (
              <div className="row" role="group" aria-label={`Quién paga ${c.name}`} style={{ gap: 6, paddingLeft: 30, flexWrap: 'wrap' }}>
                <span className="small" style={{ marginRight: 2 }}>Lo paga</span>
                {payerOpts.map((o) => (
                  <button key={o.id ?? 'both'} type="button" className="chip" aria-pressed={c.payer === o.id || (o.id === null && !memberById[c.payer])}
                    style={{ minHeight: 32, padding: '0 12px', fontSize: 12 }} onClick={() => saveCats([c.id], 'payer', o.id)}>{o.label}</button>
                ))}
              </div>
            )}
          </div>
        ))}
        {!plan && <div className="small" style={{ paddingTop: 10 }}>En "Según gastos reales" quién paga lo dice cada movimiento ("Pagado por").</div>}
      </section>

      {!synced && (
        <div className="note">
          Estos ajustes se guardan solo en este teléfono. Para que Agustina y tú veáis lo mismo, ejecuta una vez el archivo <b>supabase/migration-reparto.sql</b> en Supabase (SQL Editor → New query → pegar → Run).
        </div>
      )}
    </>
  );
}
