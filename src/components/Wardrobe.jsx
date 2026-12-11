import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { CATEGORIES } from '../logic.js';
import { markWorn, undoWorn } from '../db.js';
import { calm, Flip, gsap, useGSAP } from '../motion.js';
import { Showcase } from './Showcase.jsx';

const fmt = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : null);

export function Wardrobe({ items, status, onEdit, onAdd, onGoLaundry }) {
  const [category, setCategory] = useState('All');
  const [cleanOnly, setCleanOnly] = useState(false);
  const grid = useRef(null);
  const flip = useRef(null);

  const shown = useMemo(
    () => items.filter((i) => (category === 'All' || i.category === category) && (!cleanOnly || !i.worn)),
    [items, category, cleanOnly],
  );
  const counts = Object.fromEntries(status.perCategory.map((c) => [c.category, c]));

  // Cards glide to their new places when the filter changes.
  const filter = (fn) => {
    if (grid.current && !calm()) flip.current = Flip.getState(grid.current.querySelectorAll('.wcard'));
    fn();
  };
  useLayoutEffect(() => {
    if (!flip.current) return;
    // React has already removed filtered-out cards; new ones fade in, the rest move.
    Flip.from(flip.current, {
      targets: grid.current?.querySelectorAll('.wcard'), duration: 0.45, ease: 'power2.inOut',
      onEnter: (els) => gsap.fromTo(els, { opacity: 0, scale: 0.92 }, { opacity: 1, scale: 1, duration: 0.35 }),
    });
    flip.current = null;
  }, [category, cleanOnly]);

  useGSAP(() => {
    if (!calm() && grid.current) gsap.from('.wcard', { y: 18, opacity: 0, stagger: 0.04, duration: 0.5, clearProps: 'all' });
  }, { scope: grid, dependencies: [items.length > 0] });

  async function toggleWorn(item) {
    if (item.worn) { await undoWorn(item.id); return; }
    await markWorn(item.id);
    toast.success(`${item.name} → laundry`, { action: { label: 'Undo', onClick: () => undoWorn(item.id) } });
  }

  return (
    <section>
      <div className="sticky-bar">
        <div className="chips scroll" role="tablist" aria-label="Category">
          {['All', ...CATEGORIES].map((c) => (
            <button key={c} role="tab" aria-selected={c === category} className={`chip ${c === category ? 'on' : ''}`} onClick={() => filter(() => setCategory(c))}>
              {c}
              {c !== 'All' && counts[c]?.total > 0 && <span className="count">{counts[c].available}/{counts[c].total}</span>}
            </button>
          ))}
        </div>
        <div className="toolbar">
          <span className="muted small">{shown.length} item{shown.length === 1 ? '' : 's'}</span>
          <label className="switch">
            <input type="checkbox" checked={cleanOnly} onChange={(e) => { const v = e.target.checked; filter(() => setCleanOnly(v)); }} />
            <span className="track" aria-hidden /><span>Clean only</span>
          </label>
        </div>
      </div>

      {items.length === 0 ? (
        <Empty title="Your wardrobe is empty" body="Add the front (and back) of each piece, or paste a store link." action="Add first item" onAction={onAdd} />
      ) : shown.length === 0 ? (
        cleanOnly && items.some((i) => i.worn)
          ? <Empty title="Nothing clean here" body="Everything in this view is in the laundry pile." action="Go to laundry" onAction={onGoLaundry} />
          : <Empty title={`No ${category.toLowerCase()} yet`} body="Add one to see it here." action="Add item" onAction={onAdd} />
      ) : (
        <div className="wgrid" ref={grid}>
          {shown.map((item) => (
            <article key={item.id} data-flip-id={item.id} className={`wcard ${item.worn ? 'worn' : ''}`}>
              <button className="wcard-media" onClick={() => onEdit(item)} aria-label={`Open ${item.name}`}>
                <Showcase item={item} />
                {item.cutoutBack && <span className="tag360" aria-label="Has a back view">360°</span>}
              </button>
              <div className="wcard-body">
                <div className="grow">
                  <h3>{item.name}</h3>
                  <p className="muted">{item.worn ? `Worn ${fmt(item.lastWorn)}` : item.shop?.brand || item.category}</p>
                </div>
                <button className={`wear-toggle ${item.worn ? 'on' : ''}`} onClick={() => toggleWorn(item)} aria-pressed={!!item.worn} aria-label={item.worn ? `Undo wearing ${item.name}` : `Wore ${item.name}`}>
                  {item.worn ? '↺' : '✓'}
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

export function Empty({ title, body, action, onAction }) {
  return (
    <div className="empty">
      <div className="empty-art" aria-hidden>🧺</div>
      <h3>{title}</h3>
      <p className="muted">{body}</p>
      {action && <button className="primary" onClick={onAction}>{action}</button>}
    </div>
  );
}
