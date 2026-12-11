import { useRef } from 'react';
import { formatMoney, wearStats, wearsOf } from '../logic.js';
import { calm, gsap, useGSAP } from '../motion.js';
import { Media } from './Media.jsx';
import { Tiers } from './Tiers.jsx';

/** What the wardrobe is actually used for: wears, cost per wear, never-worn pieces, then the tier list. */
export function Insights({ items, donations, status }) {
  const root = useRef(null);
  const s = wearStats(items);
  const enhanced = items.filter((i) => i.cutout).length;

  useGSAP(() => {
    if (calm()) return;
    gsap.from('.stat', { y: 16, opacity: 0, stagger: 0.05, clearProps: 'all' });
    root.current.querySelectorAll('.stat-num[data-n]').forEach((el) => {
      const n = Number(el.dataset.n), o = { v: 0 };
      gsap.to(o, { v: n, duration: 0.9, ease: 'power2.out', onUpdate: () => { el.textContent = Math.round(o.v); } });
    });
  }, { scope: root });

  return (
    <section ref={root}>
      <div className="stats">
        <Stat n={items.length} label="Pieces" />
        <Stat n={items.filter((i) => !i.worn).length} label="Clean now" />
        <Stat n={s.totalWears} label="Wears logged" />
        <Stat n={enhanced} label="In 3D" />
      </div>

      {s.priced.length > 0 && (
        <>
          <h3 className="section-title">Cost per wear</h3>
          <div className="list">
            {s.priced.slice(0, 6).map(({ item, wears, perWear, currency }) => (
              <div key={item.id} className="list-row">
                <Media item={item} className="thumb-img" />
                <div className="grow"><strong>{item.name}</strong><p className="muted small">{formatMoney(item.shop.price, currency)} · {wears} wear{wears === 1 ? '' : 's'}</p></div>
                <span className="per-wear">{formatMoney(perWear, currency)}<small>/wear</small></span>
              </div>
            ))}
          </div>
        </>
      )}

      {s.mostWorn.length > 0 && (
        <>
          <h3 className="section-title">Most worn</h3>
          <div className="picks">
            {s.mostWorn.map((i) => (
              <div key={i.id} className="pick static"><Media item={i} /><span className="pick-badge">×{wearsOf(i)}</span></div>
            ))}
          </div>
        </>
      )}

      {s.neverWorn.length > 0 && (
        <div className="notice">Not worn in over a month: {s.neverWorn.slice(0, 4).map((i) => i.name).join(', ')}{s.neverWorn.length > 4 ? ` and ${s.neverWorn.length - 4} more` : ''}. Wear them, or tier them D to donate.</div>
      )}

      <h3 className="section-title">Tier list</h3>
      <Tiers items={items} donations={donations} />
    </section>
  );
}

function Stat({ n, label }) {
  return <div className="stat"><span className="stat-num" data-n={n}>{n}</span><span className="muted small">{label}</span></div>;
}
