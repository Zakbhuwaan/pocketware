import { useState } from 'react';
import { laundryDone, markClean, setThreshold } from '../db.js';
import { Media } from './Media.jsx';
import { Empty } from './Wardrobe.jsx';

export function Gauge({ status, threshold, compact = false, onClick }) {
  const { pct, timeForLaundry, total } = status;
  const level = timeForLaundry ? 'alert' : pct >= threshold * 0.75 ? 'warn' : 'ok';
  return (
    <button className={`gauge ${level} ${compact ? 'compact' : ''}`} onClick={onClick} aria-label={`Laundry ${pct}% full`}>
      <div className="gauge-row">
        <span>{total === 0 ? 'Laundry' : timeForLaundry ? 'Time to do laundry' : 'Laundry pile'}</span>
        <strong>{pct}%</strong>
      </div>
      <div className="bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div className="fill" style={{ width: `${pct}%` }} />
        <div className="mark" style={{ left: `${threshold}%` }} title={`Threshold ${threshold}%`} />
      </div>
    </button>
  );
}

export function Laundry({ items, status, threshold }) {
  const pile = items.filter((i) => i.worn);
  const [selected, setSelected] = useState(new Set());

  const toggle = (id) => setSelected((s) => {
    const n = new Set(s);
    n.has(id) ? n.delete(id) : n.add(id);
    return n;
  });

  async function cleanSelected() {
    await markClean([...selected]);
    setSelected(new Set());
  }

  return (
    <section>
      <Gauge status={status} threshold={threshold} />

      {status.total === 0 && <p className="muted center">Add clothes to your wardrobe and the gauge will track what's in the wash.</p>}

      {status.lowStock.length > 0 && (
        <div className="notice">
          Running low: {status.lowStock.map((c) => `${c.category} (${c.available} clean)`).join(', ')}
        </div>
      )}

      {pile.length === 0 ? (
        status.total > 0 && <Empty title="Laundry pile is empty" body="Items you mark as worn show up here." />
      ) : (
        <>
          <div className="toolbar">
            <span className="muted">{pile.length} in the pile{selected.size ? ` · ${selected.size} selected` : ''}</span>
            {selected.size > 0
              ? <button className="secondary" onClick={cleanSelected}>Mark selected clean</button>
              : <button className="primary" onClick={() => laundryDone()}>Laundry done</button>}
          </div>
          <div className="grid">
            {pile.map((item) => (
              <button key={item.id} className={`tile ${selected.has(item.id) ? 'selected' : ''}`} onClick={() => toggle(item.id)} aria-pressed={selected.has(item.id)}>
                <Media item={item} />
                <span className="tile-label">{item.name}</span>
              </button>
            ))}
          </div>
          <p className="hint">Tap items to wash only some of them.</p>
        </>
      )}

      <label className="field slider">
        <span>Alert me at <strong>{threshold}%</strong> of the wardrobe in the wash</span>
        <input type="range" min={20} max={95} step={5} value={threshold} onChange={(e) => setThreshold(Number(e.target.value))} />
      </label>
    </section>
  );
}
