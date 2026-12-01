import { useState } from 'react';
import { TIERS, UNRANKED, shoppingInsights, donationCandidates } from '../logic.js';
import { updateItem, donate } from '../db.js';
import { Media } from './Media.jsx';
import { Empty } from './Wardrobe.jsx';

const fmt = (iso) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

export function Tiers({ items, donations }) {
  const [view, setView] = useState('rank');
  const [picked, setPicked] = useState(null);

  if (items.length === 0 && donations.length === 0) {
    return <Empty title="Nothing to rank yet" body="Add clothes first, then sort them into tiers here." />;
  }

  async function place(tier) {
    if (!picked) return;
    await updateItem(picked, { tier });
    setPicked(null);
  }

  const rows = [...TIERS, UNRANKED];
  const candidates = donationCandidates(items);

  return (
    <section>
      <div className="segmented">
        {[['rank', 'Rank'], ['donate', `Donate${candidates.length ? ` (${candidates.length})` : ''}`], ['shop', 'Shopping']].map(([k, label]) => (
          <button key={k} className={view === k ? 'on' : ''} onClick={() => setView(k)}>{label}</button>
        ))}
      </div>

      {view === 'rank' && (
        <>
          <p className="hint">{picked ? 'Now tap a tier to move it there.' : 'Tap an item, then tap the tier it belongs in.'}</p>
          {rows.map((tier) => {
            const inTier = items.filter((i) => (i.tier || UNRANKED) === tier);
            return (
              <div key={tier} className={`tier-row t-${tier} ${picked ? 'droppable' : ''}`} onClick={() => place(tier)}>
                <div className="tier-label">{tier === UNRANKED ? 'Unranked' : tier}</div>
                <div className="tier-items">
                  {inTier.length === 0 && <span className="muted small">{picked ? 'Tap to place here' : '—'}</span>}
                  {inTier.map((item) => (
                    <button
                      key={item.id}
                      className={`thumb ${picked === item.id ? 'picked' : ''}`}
                      onClick={(e) => { e.stopPropagation(); setPicked(picked === item.id ? null : item.id); }}
                      aria-label={`${item.name}, tier ${tier}`}
                    >
                      <Media item={item} />
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </>
      )}

      {view === 'donate' && (
        <>
          {candidates.length === 0
            ? <Empty title="No donation candidates" body="Items you put in tier D show up here." />
            : (
              <div className="list">
                {candidates.map((item) => (
                  <div key={item.id} className="list-row">
                    <Media item={item} className="thumb-img" />
                    <div className="grow"><strong>{item.name}</strong><p className="muted small">{item.category}</p></div>
                    <button className="secondary" onClick={() => confirm(`Mark "${item.name}" as donated? It leaves your wardrobe.`) && donate(item.id)}>Donated</button>
                  </div>
                ))}
              </div>
            )}
          {donations.length > 0 && (
            <>
              <h3 className="section-title">Donation history</h3>
              <div className="list">
                {donations.map((d) => (
                  <div key={d.id} className="list-row faded">
                    <Media item={d} className="thumb-img" />
                    <div className="grow"><strong>{d.name}</strong><p className="muted small">{d.category} · {fmt(d.donatedAt)}</p></div>
                  </div>
                ))}
              </div>
            </>
          )}
        </>
      )}

      {view === 'shop' && (
        <div className="list">
          {shoppingInsights(items).map((row) => (
            <div key={row.category} className="list-row insight">
              <div className="grow">
                <strong>{row.category}</strong> <span className="muted">· {row.count}</span>
                <div className="tier-bar">
                  {[...TIERS, UNRANKED].map((t) => row.tiers[t] > 0 && (
                    <span key={t} className={`seg t-${t}`} style={{ flex: row.tiers[t] }}>{t === UNRANKED ? '?' : t}{row.tiers[t] > 1 ? `×${row.tiers[t]}` : ''}</span>
                  ))}
                </div>
              </div>
              <div className="hints">{row.hints.map((h) => <span key={h} className="pill">{h}</span>)}</div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
