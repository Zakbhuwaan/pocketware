import { useEffect, useMemo, useRef, useState } from 'react';
import { CATEGORIES } from '../logic.js';
import { markWorn, undoWorn } from '../db.js';
import { Media } from './Media.jsx';

const fmt = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : null);

export function Wardrobe({ items, status, onEdit, onAdd, onGoLaundry }) {
  const [category, setCategory] = useState('All');
  const [availableOnly, setAvailableOnly] = useState(false);
  const track = useRef(null);

  const shown = useMemo(
    () => items.filter((i) => (category === 'All' || i.category === category) && (!availableOnly || !i.worn)),
    [items, category, availableOnly],
  );

  useEffect(() => { track.current?.scrollTo({ left: 0 }); }, [category, availableOnly]);

  const step = (dir) => {
    const el = track.current;
    if (el) el.scrollBy({ left: dir * el.clientWidth * 0.85, behavior: 'smooth' });
  };

  const counts = Object.fromEntries(status.perCategory.map((c) => [c.category, c]));

  return (
    <section>
      <div className="chips scroll" role="tablist" aria-label="Category">
        {['All', ...CATEGORIES].map((c) => (
          <button key={c} role="tab" aria-selected={c === category} className={`chip ${c === category ? 'on' : ''}`} onClick={() => setCategory(c)}>
            {c}
            {c !== 'All' && counts[c]?.total > 0 && <span className="count">{counts[c].available}/{counts[c].total}</span>}
          </button>
        ))}
      </div>

      <div className="toolbar">
        <label className="toggle">
          <input type="checkbox" checked={availableOnly} onChange={(e) => setAvailableOnly(e.target.checked)} />
          <span>Available only</span>
        </label>
        {category !== 'All' && counts[category]?.worn > 0 && <span className="muted">{counts[category].worn} worn</span>}
      </div>

      {items.length === 0 ? (
        <Empty title="Your wardrobe is empty" body="Add a photo of each piece of clothing to start." action="Add first item" onAction={onAdd} />
      ) : shown.length === 0 ? (
        availableOnly && items.some((i) => i.worn)
          ? <Empty title="Nothing clean here" body="Everything in this view is in the laundry pile." action="Go to laundry" onAction={onGoLaundry} />
          : <Empty title={`No ${category.toLowerCase()} yet`} body="Add one to see it here." action="Add item" onAction={onAdd} />
      ) : (
        <div className="carousel">
          <button className="nav prev" aria-label="Previous" onClick={() => step(-1)}>‹</button>
          <div className="track" ref={track}>
            {shown.map((item) => (
              <article key={item.id} className={`card ${item.worn ? 'worn' : ''}`}>
                <button className="card-media" onClick={() => onEdit(item)} aria-label={`Edit ${item.name}`}>
                  <Media item={item} />
                  {item.worn ? <span className="badge">Worn</span> : null}
                </button>
                <div className="card-body">
                  <div>
                    <h3>{item.name}</h3>
                    <p className="muted">{item.category}{item.lastWorn ? ` · worn ${fmt(item.lastWorn)}` : ''}</p>
                  </div>
                  {item.worn
                    ? <button className="secondary" onClick={() => undoWorn(item.id)}>Undo</button>
                    : <button className="primary" onClick={() => markWorn(item.id)}>Wore it</button>}
                </div>
              </article>
            ))}
          </div>
          <button className="nav next" aria-label="Next" onClick={() => step(1)}>›</button>
        </div>
      )}
    </section>
  );
}

export function Empty({ title, body, action, onAction }) {
  return (
    <div className="empty">
      <h3>{title}</h3>
      <p className="muted">{body}</p>
      {action && <button className="primary" onClick={onAction}>{action}</button>}
    </div>
  );
}
