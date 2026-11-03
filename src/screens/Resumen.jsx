import { useState } from 'react';
import { supabase } from '../supabase.js';
import MonthPicker from '../components/MonthPicker.jsx';
import { Icon } from '../components/Icons.jsx';
import { monthStats } from '../lib/useData.js';
import { GROUPS, GROUP, OUTFLOW, money, money2, monthOf, daysInMonth, dateLabel, initial, personColor, addMonths } from '../lib/format.js';

export default function Resumen({ data, user, month, setMonth, go, notify, edit, detail, setDetail }) {
  const [showAll, setShowAll] = useState(false);
  const st = monthStats(data, month);
  const g = (k) => st.groups[k] || { budget: 0, real: 0, cats: [] };

  const income = g('ingresos').real;
  const outReal = OUTFLOW.reduce((s, k) => s + g(k).real, 0);
  const outBudget = OUTFLOW.reduce((s, k) => s + g(k).budget, 0);
  const usedPct = outBudget ? Math.round((outReal / outBudget) * 100) : 0;
  const isCurrent = month === monthOf();
  const day = new Date().getDate();
  const dim = daysInMonth(month);
  const dayPct = isCurrent ? Math.round((day / dim) * 100) : month < monthOf() ? 100 : 0;

  const alerts = OUTFLOW.flatMap((k) => g(k).cats)
    .filter((c) => c.grp !== 'ahorro' && c.budget > 0 && c.real / c.budget >= 0.8)
    .sort((a, b) => b.real / b.budget - a.real / a.budget);

  const next = addMonths(month, 1);
  const moves = data.transactions.filter((t) => t.date >= month && t.date < next);
  const catById = Object.fromEntries(data.categories.map((c) => [c.id, c]));
  const memberIdx = Object.fromEntries(data.members.map((m, i) => [m.user_id, i]));

  const remove = async (t) => {
    if (!window.confirm(`¿Borrar ${money2(t.amount)} en ${catById[t.category_id]?.name}?`)) return;
    const { error } = await supabase.from('transactions').delete().eq('id', t.id);
    if (error) notify(error.message); else { notify('Movimiento borrado'); data.reload(); }
  };

  const open = (grp, cat = null) => { setDetail({ grp, cat }); window.scrollTo(0, 0); };
  const rowProps = { catById, memberIdx, members: data.members, edit, remove };

  if (detail) {
    return <GroupDetail {...{ data, st, month, setMonth, moves, detail, setDetail, rowProps }} />;
  }

  return (
    <main className="app">
      <header className="between">
        <div className="stack" style={{ gap: 2 }}>
          <MonthPicker month={month} setMonth={setMonth} />
          <h1 style={{ marginLeft: 6 }}>Resumen</h1>
        </div>
        <button className="avatars" style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer' }} aria-label="Miembros del hogar" onClick={() => go('hogar')}>
          {data.members.map((m, i) => <span key={m.user_id} className="avatar" style={{ background: personColor(i) }}>{initial(m.display_name)}</span>)}
        </button>
      </header>

      <section className="hero">
        <div style={{ fontSize: 13, fontWeight: 600, opacity: 0.85 }}>Disponible este mes</div>
        <div className="big num">{money(income - outReal)}</div>
        <div className="grid2">
          <div className="stack" style={{ gap: 2 }}><span className="lbl" style={{ color: '#fff', opacity: 0.85, fontWeight: 400, fontSize: 12 }}>Ingresos reales</span><span className="val num">{money(income)}</span></div>
          <div className="stack" style={{ gap: 2 }}><span className="lbl" style={{ color: '#fff', opacity: 0.85, fontWeight: 400, fontSize: 12 }}>Salidas reales</span><span className="val num">{money(outReal)}</span></div>
        </div>
        {outBudget > 0 && (
          <div className="stack">
            <div className="bar"><span style={{ width: `${Math.min(usedPct, 100)}%` }} />{isCurrent && <i style={{ left: `${dayPct}%` }} />}</div>
            <div style={{ fontSize: 12, opacity: 0.9 }}>
              Has usado el {usedPct}% del presupuesto{isCurrent ? ` · el mes va por el ${dayPct}% (día ${day} de ${dim})` : ''}
            </div>
          </div>
        )}
      </section>

      {!st.hasBudget && (
        <div className="note">Aún no hay presupuesto para este mes. <button className="link" onClick={() => go('presupuesto')}>Crear presupuesto</button></div>
      )}

      <section className="card">
        <div className="between"><h2>Presupuesto vs real</h2><button className="link" onClick={() => go('presupuesto')}>Editar</button></div>
        <span className="small" style={{ marginTop: -8 }}>Toca un grupo para ver sus gastos.</span>
        {GROUPS.map((gr) => {
          const x = g(gr.key);
          const pct = x.budget ? Math.round((x.real / x.budget) * 100) : null;
          let status; let color = 'var(--muted)';
          if (pct === null) status = x.real ? 'sin presupuesto' : '—';
          else if (gr.key === 'ingresos') { status = `${pct}% · ${x.real >= x.budget ? '+' : '−'}${money(Math.abs(x.real - x.budget))}`; color = 'var(--accent)'; }
          else if (pct > 100) { status = `Excedido ${pct}%`; color = 'var(--over)'; }
          else status = `${pct}% · quedan ${money(x.budget - x.real)}`;
          return (
            <button key={gr.key} className="stack tap" onClick={() => open(gr.key)} aria-label={`Ver detalle de ${gr.label}`}>
              <div className="between">
                <div className="row"><span className="dot" style={{ background: gr.color }} /><span style={{ fontSize: 14, fontWeight: 600 }}>{gr.label}</span></div>
                <span className="row num" style={{ fontSize: 13, color: 'var(--muted)', gap: 2 }}><b style={{ color: 'var(--ink)' }}>{money(x.real)}</b>&nbsp;/ {money(x.budget)}<Icon.right width="16" height="16" /></span>
              </div>
              <div className="bar"><span style={{ width: `${Math.min(pct ?? 0, 100)}%`, background: gr.color }} /></div>
              <div className="between small"><span>{gr.hint}</span><span className="num" style={{ fontWeight: 600, color }}>{status}</span></div>
            </button>
          );
        })}
      </section>

      {alerts.length > 0 && (
        <section className="stack" style={{ gap: 10 }}>
          <h2>Alertas</h2>
          {alerts.slice(0, 4).map((c) => {
            const pct = Math.round((c.real / c.budget) * 100);
            const over = pct > 100;
            return (
              <button key={c.id} className={`alert tap ${over ? 'over' : ''}`} onClick={() => open(c.grp, c.id)} aria-label={`Ver movimientos de ${c.name}`}>
                <span className="ic" style={{ background: over ? '#FBE9E6' : 'var(--warn-bg)', color: over ? 'var(--over)' : 'var(--warn)' }}>{over ? <Icon.alert /> : <Icon.bolt />}</span>
                <div className="stack" style={{ gap: 2 }}>
                  <span style={{ fontSize: 14, fontWeight: 600 }}>{c.name} {over ? 'superado' : 'cerca del límite'}</span>
                  <span className="small num">{money(c.real)} de {money(c.budget)} · {pct}% ({GROUP[c.grp].label.toLowerCase()})</span>
                </div>
              </button>
            );
          })}
        </section>
      )}

      <section className="card list">
        <div className="between" style={{ padding: '12px 0 4px' }}>
          <h2>Movimientos del mes</h2>
          {moves.length > 5 && <button className="link" onClick={() => setShowAll(!showAll)}>{showAll ? 'Ver menos' : `Ver todos (${moves.length})`}</button>}
        </div>
        {moves.length === 0 && <div className="item small">Todavía no hay movimientos. Pulsa + para añadir el primero.</div>}
        {(showAll ? moves : moves.slice(0, 5)).map((t) => <MoveRow key={t.id} t={t} {...rowProps} />)}
      </section>
    </main>
  );
}

function MoveRow({ t, catById, memberIdx, members, edit, remove }) {
  const c = catById[t.category_id];
  const idx = memberIdx[t.paid_by];
  const who = t.paid_by ? members[idx] : null;
  const isIncome = c?.grp === 'ingresos';
  return (
    <div className="item">
      <span className="avatar" style={{ background: who ? personColor(idx) : '#5B6660' }} title={who ? who.display_name : 'Compartido'}>{who ? initial(who.display_name) : '='}</span>
      <button className="grow" style={{ background: 'none', border: 0, padding: 0, textAlign: 'left', cursor: 'pointer' }}
        aria-label={`Editar ${t.note || c?.name}, ${money2(t.amount)}`} onClick={() => edit(t)}>
        <span className="title">{t.note || c?.name}</span>
        <span className="small">{c?.name} · {GROUP[c?.grp]?.label.toLowerCase()} · {dateLabel(t.date)}{who ? ` · ${who.display_name}` : ' · compartido'}</span>
      </button>
      <span className="num" style={{ fontSize: 14, fontWeight: 700, color: isIncome ? 'var(--accent)' : 'var(--ink)' }}>{isIncome ? '+' : '−'}{money2(t.amount)}</span>
      <button className="iconbtn" aria-label="Editar movimiento" onClick={() => edit(t)}><Icon.edit /></button>
      <button className="iconbtn" aria-label="Borrar movimiento" onClick={() => remove(t)}><Icon.trash /></button>
    </div>
  );
}

function GroupDetail({ data, st, month, setMonth, moves, detail, setDetail, rowProps }) {
  const gr = GROUP[detail.grp];
  const x = st.groups[detail.grp] || { budget: 0, real: 0, cats: [] };
  const isIncome = detail.grp === 'ingresos';
  const cats = [...x.cats].sort((a, b) => b.real - a.real || b.budget - a.budget);
  const catIds = new Set(data.categories.filter((c) => c.grp === detail.grp).map((c) => c.id));
  const list = moves.filter((t) => (detail.cat ? t.category_id === detail.cat : catIds.has(t.category_id)));
  const total = list.reduce((s, t) => s + Number(t.amount), 0);
  const selected = detail.cat ? data.categories.find((c) => c.id === detail.cat) : null;
  const pct = x.budget ? Math.round((x.real / x.budget) * 100) : null;
  const over = !isIncome && detail.grp !== 'ahorro' && x.budget > 0 && x.real > x.budget;

  return (
    <main className="app">
      <header className="stack" style={{ gap: 2 }}>
        <button className="link row" style={{ gap: 2, alignSelf: 'flex-start', minHeight: 36 }} onClick={() => setDetail(null)}><Icon.left /> Resumen</button>
        <MonthPicker month={month} setMonth={setMonth} />
        <h1 className="row" style={{ marginLeft: 6, gap: 10 }}><span className="dot" style={{ width: 14, height: 14, borderRadius: 4, background: gr.color }} />{gr.label}</h1>
      </header>

      <section className="card">
        <div className="grid3">
          <div className="stack" style={{ gap: 2 }}><span className="small">Real</span><span className="num" style={{ fontSize: 17, fontWeight: 700 }}>{money(x.real)}</span></div>
          <div className="stack" style={{ gap: 2 }}><span className="small">Presupuesto</span><span className="num" style={{ fontSize: 17, fontWeight: 700 }}>{money(x.budget)}</span></div>
          <div className="stack" style={{ gap: 2 }}>
            <span className="small">{isIncome ? 'Diferencia' : over ? 'Excedido' : 'Quedan'}</span>
            <span className="num" style={{ fontSize: 17, fontWeight: 700, color: over ? 'var(--over)' : 'var(--ink)' }}>{money(Math.abs(x.budget - x.real))}</span>
          </div>
        </div>
        <div className="bar"><span style={{ width: `${Math.min(pct ?? 0, 100)}%`, background: over ? 'var(--over)' : gr.color }} /></div>
        {pct !== null && <span className="small num">{pct}% del presupuesto</span>}
      </section>

      <section className="card list">
        <div className="between" style={{ padding: '12px 0 4px' }}>
          <h2>Por partida</h2>
          {detail.cat && <button className="link" onClick={() => setDetail({ ...detail, cat: null })}>Ver todas</button>}
        </div>
        {cats.length === 0 && <div className="item small">No hay partidas en este grupo.</div>}
        {cats.map((c) => {
          const p = c.budget ? Math.round((c.real / c.budget) * 100) : null;
          const cOver = !isIncome && c.grp !== 'ahorro' && c.budget > 0 && c.real > c.budget;
          const on = detail.cat === c.id;
          return (
            <button key={c.id} className="item tap" aria-pressed={on} onClick={() => setDetail({ ...detail, cat: on ? null : c.id })}
              style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6, background: on ? '#F1F5F2' : 'transparent', margin: '0 -18px', padding: '12px 18px', width: 'calc(100% + 36px)' }}>
              <div className="between">
                <span className="title">{c.name}</span>
                <span className="num" style={{ fontSize: 13, color: 'var(--muted)' }}><b style={{ color: cOver ? 'var(--over)' : 'var(--ink)' }}>{money(c.real)}</b> / {money(c.budget)}</span>
              </div>
              <div className="bar" style={{ height: 6 }}><span style={{ width: `${Math.min(p ?? 0, 100)}%`, background: cOver ? 'var(--over)' : gr.color }} /></div>
            </button>
          );
        })}
      </section>

      <section className="card list">
        <div className="between" style={{ padding: '12px 0 4px' }}>
          <h2>{selected ? `Movimientos · ${selected.name}` : 'Movimientos'}</h2>
          <span className="small num">{list.length} · {money2(total)}</span>
        </div>
        {list.length === 0 && <div className="item small">No hay movimientos registrados {selected ? 'en esta partida' : 'en este grupo'} este mes.</div>}
        {list.map((t) => <MoveRow key={t.id} t={t} {...rowProps} />)}
      </section>
    </main>
  );
}
