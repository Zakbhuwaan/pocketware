import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Toaster } from 'sonner';
import { db } from './db.js';
import { DEFAULT_THRESHOLD, laundryStatus } from './logic.js';
import { calm, gsap, useGSAP } from './motion.js';
import { Today } from './components/Today.jsx';
import { Wardrobe } from './components/Wardrobe.jsx';
import { Laundry } from './components/Laundry.jsx';
import { Insights } from './components/Insights.jsx';
// Drawers load on first use, keeping the first screen light.
const ItemSheet = lazy(() => import('./components/ItemSheet.jsx').then((m) => ({ default: m.ItemSheet })));
const CloudSheet = lazy(() => import('./components/CloudSheet.jsx').then((m) => ({ default: m.CloudSheet })));

const I = {
  today: <path d="M12 3v2M12 19v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M3 12h2M19 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z" />,
  wardrobe: <path d="M12 4a2 2 0 0 0-2 2c0 1 .8 1.5 2 2.2L3.5 13.5A1.5 1.5 0 0 0 4.4 16h15.2a1.5 1.5 0 0 0 .9-2.5L12 8.2" />,
  laundry: <><rect x="4" y="3" width="16" height="18" rx="3" /><circle cx="12" cy="13" r="4.5" /><path d="M8 6.5h.01M11 6.5h.01" /></>,
  insights: <path d="M5 20V11M12 20V4M19 20v-6" />,
};
const TABS = [['today', 'Today'], ['wardrobe', 'Wardrobe'], ['add'], ['laundry', 'Laundry'], ['insights', 'Insights']];
const TITLES = { today: 'pocketware', wardrobe: 'Wardrobe', laundry: 'Laundry', insights: 'Insights' };

export default function App() {
  const items = useLiveQuery(() => db.items.orderBy('createdAt').reverse().toArray(), []);
  const donations = useLiveQuery(() => db.donations.orderBy('donatedAt').reverse().toArray(), []);
  const threshold = useLiveQuery(async () => (await db.settings.get('threshold'))?.value ?? DEFAULT_THRESHOLD, []) ?? DEFAULT_THRESHOLD;
  const [tab, setTab] = useState('today');
  const [sheet, setSheet] = useState(null); // { item, n } | { item: null, n }
  const open = (item) => setSheet({ item, n: Date.now() }); // a fresh drawer every time
  const [cloudOpen, setCloudOpen] = useState(false);
  const main = useRef(null);

  // Ask the browser not to evict our data (iOS may still decline).
  useEffect(() => { navigator.storage?.persist?.().catch(() => {}); }, []);

  const status = useMemo(() => laundryStatus(items ?? [], threshold), [items, threshold]);

  useGSAP(() => {
    if (!calm() && main.current?.isConnected) gsap.fromTo(main.current, { opacity: 0, y: 10 }, { opacity: 1, y: 0, duration: 0.35, clearProps: 'transform' });
  }, { dependencies: [tab] });

  if (!items || !donations) return <div className="loading">Loading…</div>;
  const go = (t) => { setTab(t); window.scrollTo({ top: 0 }); };

  return (
    <div className="app">
      <header className="top">
        <h1 className={tab === 'today' ? 'brand' : ''}>{TITLES[tab]}</h1>
        <div className="top-actions">
          {items.length > 0 && <LaundryRing status={status} onClick={() => go('laundry')} />}
          <button className="icon-btn" onClick={() => setCloudOpen(true)} aria-label="Cloud and credits">⚙</button>
        </div>
      </header>

      <main ref={main} key={tab}>
        {tab === 'today' && <Today items={items} onGoWardrobe={() => go('wardrobe')} onAdd={() => open(null)} />}
        {tab === 'wardrobe' && <Wardrobe items={items} status={status} onEdit={(item) => open(item)} onAdd={() => open(null)} onGoLaundry={() => go('laundry')} />}
        {tab === 'laundry' && <Laundry items={items} status={status} threshold={threshold} />}
        {tab === 'insights' && <Insights items={items} donations={donations} status={status} />}
      </main>

      <nav className="tabbar" aria-label="Sections">
        {TABS.map(([k, label]) => k === 'add' ? (
          <button key={k} className="fab" onClick={() => open(null)} aria-label="Add item">
            <svg viewBox="0 0 24 24" aria-hidden><path d="M12 5v14M5 12h14" /></svg>
          </button>
        ) : (
          <button key={k} className={tab === k ? 'on' : ''} onClick={() => go(k)} aria-current={tab === k ? 'page' : undefined}>
            <svg viewBox="0 0 24 24" aria-hidden>{I[k]}</svg>
            <span>{label}</span>
            {k === 'laundry' && status.timeForLaundry && <span className="dot" aria-label="needs attention" />}
          </button>
        ))}
      </nav>

      <Suspense fallback={null}>
      {sheet && <ItemSheet key={sheet.n} item={sheet.item} onClose={() => setSheet((s) => (s?.n === sheet.n ? null : s))} />}
      {cloudOpen && <CloudSheet onClose={() => setCloudOpen(false)} />}
      </Suspense>
      <Toaster position="top-center" theme="system" richColors closeButton={false} offset={{ top: 'calc(env(safe-area-inset-top) + 8px)' }} />
    </div>
  );
}

/** How full the laundry pile is, at a glance. */
function LaundryRing({ status, onClick }) {
  const r = 15, c = 2 * Math.PI * r;
  const arc = useRef(null), num = useRef(null), last = useRef(0);
  useEffect(() => {
    const o = { v: last.current };
    const draw = () => {
      arc.current?.setAttribute('stroke-dashoffset', String(c * (1 - o.v / 100)));
      if (num.current) num.current.textContent = `${Math.round(o.v)}`;
    };
    if (calm()) { o.v = status.pct; draw(); } else gsap.to(o, { v: status.pct, duration: 0.8, ease: 'power2.out', onUpdate: draw });
    last.current = status.pct;
  }, [status.pct, c]);
  const state = status.timeForLaundry ? 'alert' : status.pct >= 40 ? 'warn' : 'ok';
  return (
    <button className={`ring ${state}`} onClick={onClick} aria-label={`Laundry ${status.pct}% full`}>
      <svg viewBox="0 0 36 36" aria-hidden>
        <circle cx="18" cy="18" r={r} className="ring-bg" />
        <circle ref={arc} cx="18" cy="18" r={r} className="ring-fg" strokeDasharray={c} strokeDashoffset={c} />
      </svg>
      <span><b ref={num}>0</b>%</span>
    </button>
  );
}
