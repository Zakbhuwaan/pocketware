import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from './db.js';
import { DEFAULT_THRESHOLD, laundryStatus } from './logic.js';
import { Wardrobe } from './components/Wardrobe.jsx';
import { Laundry, Gauge } from './components/Laundry.jsx';
import { Tiers } from './components/Tiers.jsx';
import { ItemSheet } from './components/ItemSheet.jsx';

const TABS = [['wardrobe', 'Wardrobe'], ['laundry', 'Laundry'], ['tiers', 'Tiers']];

export default function App() {
  const items = useLiveQuery(() => db.items.orderBy('createdAt').reverse().toArray(), []);
  const donations = useLiveQuery(() => db.donations.orderBy('donatedAt').reverse().toArray(), []);
  const threshold = useLiveQuery(async () => (await db.settings.get('threshold'))?.value ?? DEFAULT_THRESHOLD, []) ?? DEFAULT_THRESHOLD;
  const [tab, setTab] = useState('wardrobe');
  const [sheet, setSheet] = useState(null); // { item } | { item: null }

  // Ask the browser not to evict our data (iOS may still decline).
  useEffect(() => { navigator.storage?.persist?.().catch(() => {}); }, []);

  const status = useMemo(() => laundryStatus(items ?? [], threshold), [items, threshold]);

  if (!items || !donations) return <div className="loading">Loading…</div>;

  return (
    <div className="app">
      <header className="top">
        <h1>pocketware</h1>
        <button className="primary add" onClick={() => setSheet({ item: null })} aria-label="Add item">＋ Add</button>
      </header>

      {tab !== 'laundry' && items.length > 0 && <Gauge status={status} threshold={threshold} compact onClick={() => setTab('laundry')} />}

      <main>
        {tab === 'wardrobe' && <Wardrobe items={items} status={status} onEdit={(item) => setSheet({ item })} onAdd={() => setSheet({ item: null })} onGoLaundry={() => setTab('laundry')} />}
        {tab === 'laundry' && <Laundry items={items} status={status} threshold={threshold} />}
        {tab === 'tiers' && <Tiers items={items} donations={donations} />}
      </main>

      <nav className="tabs">
        {TABS.map(([k, label]) => (
          <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>
            {label}
            {k === 'laundry' && status.timeForLaundry && <span className="dot" aria-label="needs attention" />}
          </button>
        ))}
      </nav>

      {sheet && <ItemSheet item={sheet.item} onClose={() => setSheet(null)} />}
    </div>
  );
}
