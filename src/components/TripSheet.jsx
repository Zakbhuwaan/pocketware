import { useEffect, useRef, useState } from 'react';
import { Drawer } from 'vaul';
import { useLiveQuery } from 'dexie-react-hooks';
import { toast } from 'sonner';
import { db } from '../db.js';
import { packingList } from '../logic.js';
import { findPlaces, tripForecast } from '../weather.js';
import { Media } from './Media.jsx';

const DEFAULT = { days: 3, place: '', forecast: null, packed: {} };

/** Packing list for a trip: how many of each, which pieces, and what needs washing first. Saved on the phone. */
export function TripSheet({ items, onClose }) {
  const [open, setOpen] = useState(true);
  const trip = useLiveQuery(async () => ({ ...DEFAULT, ...(await db.settings.get('trip'))?.value }), []);
  const [place, setPlace] = useState('');
  const [looking, setLooking] = useState(false);
  const [options, setOptions] = useState(null); // places to choose from
  const done = useRef(false);
  const refresh = useRef(null);
  useEffect(() => () => clearTimeout(refresh.current), []);
  const finish = () => { if (!done.current) { done.current = true; onClose(); } };
  const close = () => { setOpen(false); setTimeout(finish, 600); };

  useEffect(() => { if (trip) setPlace((p) => p || trip.place); }, [trip?.place]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!trip) return null;
  const save = (patch) => db.settings.put({ key: 'trip', value: { ...trip, ...patch } });

  async function lookUp(e) {
    e.preventDefault();
    if (!place.trim()) { save({ place: '', forecast: null }); return; }
    setLooking(true);
    try {
      const found = await findPlaces(place);
      if (!found.length) toast.error(`Couldn't find "${place}". Try a nearby town.`);
      else if (found.length === 1) await choose(found[0]);
      else setOptions(found);
    } catch (err) { toast.error(err.message); }
    finally { setLooking(false); }
  }

  async function choose(p) {
    setOptions(null);
    setLooking(true);
    try { await save({ place: place.trim(), at: p, forecast: await tripForecast(p, trip.days) }); }
    catch (err) { toast.error(err.message); }
    finally { setLooking(false); }
  }

  // A longer trip needs more forecast days: refresh it (still free) once the count settles.
  async function setDays(days) {
    await save({ days });
    if (!trip.at) return;
    clearTimeout(refresh.current);
    refresh.current = setTimeout(async () => {
      try { await db.settings.put({ key: 'trip', value: { ...trip, days, forecast: await tripForecast(trip.at, days) } }); }
      catch { /* keep the old forecast */ }
    }, 700);
  }

  const list = packingList(items, trip.days, trip.forecast);
  const all = list.flatMap((r) => r.items);
  const packedCount = all.filter((i) => trip.packed[i.id]).length;
  const toWash = list.reduce((n, r) => n + r.toWash, 0);
  const short = list.filter((r) => r.short > 0);
  const f = trip.forecast;

  return (
    <Drawer.Root open={open} onOpenChange={(o) => { if (!o) close(); }} onAnimationEnd={(o) => { if (!o) finish(); }}>
      <Drawer.Portal>
        <Drawer.Overlay className="drawer-overlay" />
        <Drawer.Content className="sheet drawer" aria-describedby={undefined}>
          <div className="grabber" aria-hidden />
          <div className="sheet-head">
            <Drawer.Title>Pack for a trip</Drawer.Title>
            <button className="ghost" onClick={close}>Done</button>
          </div>

          <div className="trip-controls">
            <div className="stepper" role="group" aria-label="Days">
              <button onClick={() => setDays(Math.max(1, trip.days - 1))} aria-label="Fewer days">−</button>
              <span><b>{trip.days}</b> day{trip.days === 1 ? '' : 's'}</span>
              <button onClick={() => setDays(Math.min(30, trip.days + 1))} aria-label="More days">＋</button>
            </div>
            <form className="link-row grow" onSubmit={lookUp}>
              <input type="text" placeholder="Where to? (optional)" value={place} onChange={(e) => setPlace(e.target.value)} enterKeyHint="search" />
              <button className="secondary" disabled={looking}>{looking ? '…' : '☁︎'}</button>
            </form>
          </div>
          {options && (
            <div className="place-options">
              <p className="hint">Which one?</p>
              <div className="chips wrap">{options.map((p) => <button key={p.id} className="chip" onClick={() => choose(p)}>{p.label}</button>)}</div>
            </div>
          )}
          {f ? (
            <p className="note">{f.place}: {f.low}° to {f.high}°{f.sunnyDays ? ` · ${f.sunnyDays} sunny` : ''}{f.rainDays ? ` · ${f.rainDays} wet` : ''} day{(f.rainDays || f.sunnyDays) === 1 ? '' : 's'}{f.days < trip.days ? ` (forecast covers ${f.days})` : ''}</p>
          ) : <p className="hint">Add where you're going to pack for its weather.</p>}

          <div className="trip-progress">
            <div className="bar"><div className="fill" style={{ width: `${all.length ? (packedCount / all.length) * 100 : 0}%` }} /></div>
            <span className="small muted">{packedCount}/{all.length} packed</span>
          </div>
          {f && f.low < 12 && <div className="notice">It gets down to {f.low}° there: take a jacket or warm layers (pocketware doesn't track those yet).</div>}
          {toWash > 0 && <div className="notice">Wash {toWash} piece{toWash === 1 ? '' : 's'} before you go: they're in the laundry pile.</div>}

          {list.map((r) => (
            <div key={r.category} className="pack-group">
              <h4 className="section-title">{r.category} <span className="muted">×{r.count} · {r.why}</span></h4>
              <div className="list">
                {r.items.map((i) => (
                  <label key={i.id} className={`list-row pack-row ${trip.packed[i.id] ? 'packed' : ''}`}>
                    <Media item={i} className="thumb-img" />
                    <div className="grow"><strong>{i.name}</strong>{i.worn ? <p className="small warn-text">In the wash</p> : null}</div>
                    <input type="checkbox" checked={!!trip.packed[i.id]} onChange={(e) => save({ packed: { ...trip.packed, [i.id]: e.target.checked } })} />
                  </label>
                ))}
                {r.short > 0 && <p className="small muted short">You own {r.count - r.short} of {r.count}. Rewear, or pack {r.short} more.</p>}
              </div>
            </div>
          ))}
          {short.length === 0 && all.length > 0 && <p className="hint">Everything's covered from your wardrobe.</p>}
          <button className="secondary block" onClick={() => save({ packed: {} })}>Start over</button>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
