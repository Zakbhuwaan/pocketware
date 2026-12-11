import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { toast } from 'sonner';
import { db, markWorn, undoWorn } from '../db.js';
import { suggestOutfit } from '../logic.js';
import { SLOTS, layoutOutfit } from '../relief.js';
import { webglSupported } from '../relief-gl.js';
import { enableWeather, getWeather, weatherOn, disableWeather } from '../weather.js';
import { calm, gsap, useGSAP } from '../motion.js';
import { useObjectUrl } from './Media.jsx';
import { Relief3D } from './Relief3D.jsx';
import { Empty } from './Wardrobe.jsx';

const TripSheet = lazy(() => import('./TripSheet.jsx').then((m) => ({ default: m.TripSheet })));

const arrange = (ls) => {
  const placed = layoutOutfit(ls.map((l) => ({ slot: l.slot, category: l.category, width: l.mesh.width, height: l.mesh.height })));
  return ls.map((l, i) => ({ ...l, ...placed[i] }));
};

const greeting = (h = new Date().getHours()) => (h < 5 ? 'Late night' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening');

/** Today: what to wear, suggested from clean clothes (and the weather, if allowed), shown in 3D. */
export function Today({ items, onGoWardrobe, onAdd }) {
  const saved = useLiveQuery(async () => (await db.settings.get('outfit'))?.value ?? null, []);
  const [weather, setWeather] = useState(null);
  const [weatherAllowed, setWeatherAllowed] = useState(false);
  const [editing, setEditing] = useState(false);
  const [tripOpen, setTripOpen] = useState(false);
  const [sharing, setSharing] = useState(false);
  const stage = useRef(null);
  const root = useRef(null);
  const enhanced = useMemo(() => items.filter((i) => i.cutout), [items]);
  const save = (value) => db.settings.put({ key: 'outfit', value });

  useEffect(() => {
    weatherOn().then(async (on) => { setWeatherAllowed(on); if (on) setWeather(await getWeather()); });
  }, []);

  // Start with a suggestion rather than an empty stage, and keep it fresh as clothes are added or worn,
  // until the user picks pieces themselves.
  const cleanCount = enhanced.filter((i) => !i.worn).length;
  const suggest = (w = weather) => ({ ...suggestOutfit(enhanced, SLOTS, w), auto: true, basis: `${enhanced.length}:${cleanCount}` });
  useEffect(() => {
    if (saved === undefined || !enhanced.length) return;
    if (saved === null || (saved.auto && saved.basis !== `${enhanced.length}:${cleanCount}`)) save(suggest());
  }, [saved, enhanced.length, cleanCount]); // eslint-disable-line react-hooks/exhaustive-deps

  const slots = SLOTS.map((sl) => {
    const options = enhanced.filter((i) => sl.categories.includes(i.category));
    return { ...sl, options, chosen: options.find((i) => i.id === saved?.[sl.key]) ?? null };
  }).filter((sl) => sl.options.length);
  const chosen = slots.filter((sl) => sl.chosen);
  const layers = chosen.map((sl) => ({ blob: sl.chosen.cutout, back: sl.chosen.cutoutBack ?? undefined, slot: sl.key, category: sl.chosen.category, dim: !!sl.chosen.worn }));
  const arr = useCallback(arrange, []);
  const allWorn = chosen.length > 0 && chosen.every((sl) => sl.chosen.worn);

  const ready = saved !== undefined;
  useGSAP(() => {
    if (!ready || calm()) return;
    gsap.from('.today-head > *, .today-actions > *', { y: 14, opacity: 0, stagger: 0.06, clearProps: 'all' });
  }, { scope: root, dependencies: [ready] });

  function shuffle() {
    if (stage.current && !calm()) gsap.fromTo(stage.current, { scale: 0.96, opacity: 0.4 }, { scale: 1, opacity: 1, duration: 0.5, ease: 'back.out(1.6)' });
    save(suggest());
  }

  async function wear() {
    const ids = chosen.filter((sl) => !sl.chosen.worn).map((sl) => sl.chosen.id);
    for (const id of ids) await markWorn(id);
    toast.success(`Outfit worn · ${ids.length} piece${ids.length === 1 ? '' : 's'} to the laundry`, {
      action: { label: 'Undo', onClick: async () => { for (const id of ids) await undoWorn(id); } },
    });
  }

  async function share() {
    setSharing(true);
    try {
      const { renderOutfitCard, shareImage } = await import('../share.js');
      const pieces = chosen.map((sl) => ({ blob: sl.chosen.cutout, slot: sl.key, category: sl.chosen.category, name: sl.chosen.name, brand: sl.chosen.shop?.brand }));
      const subtitle = [new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' }), weather && `${weather.icon} ${weather.temp}°`].filter(Boolean).join(' · ');
      const how = await shareImage(await renderOutfitCard(pieces, { subtitle }), 'pocketware-outfit.png', "Today's fit");
      if (how === 'saved') toast.success('Outfit card saved');
    } catch (e) { toast.error(`Couldn't make the card: ${e.message}`); }
    finally { setSharing(false); }
  }

  async function askWeather() {
    try {
      await enableWeather();
      setWeatherAllowed(true);
      const w = await getWeather();
      setWeather(w);
      if (w) save(suggest(w));
    } catch (e) { toast.error(e.message); }
  }

  if (saved === undefined) return null;
  const date = new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });

  return (
    <section ref={root} className="today">
      <div className="today-head">
        <div>
          <p className="eyebrow">{date}</p>
          <h2 className="display">{greeting()}</h2>
        </div>
        {weather ? (
          <button className="weather-chip" onClick={async () => { await disableWeather(); setWeather(null); setWeatherAllowed(false); toast('Weather turned off'); }} title="Tap to turn weather off">
            <span className="wx-icon">{weather.icon}</span>
            <span><strong>{weather.temp}°</strong><small>{weather.label} · {weather.low}–{weather.high}°{weather.rain >= 40 ? ` · ${weather.rain}% rain` : ''}</small></span>
          </button>
        ) : !weatherAllowed && (
          <button className="weather-chip off" onClick={askWeather}><span className="wx-icon">🌤️</span><span><strong>Weather</strong><small>Dress for it</small></span></button>
        )}
      </div>

      {!enhanced.length ? (
        <Empty
          title={items.length ? 'Enhance a few items' : 'Start your wardrobe'}
          body={items.length ? 'Outfits use enhanced photos. Open an item and tap ✨ Enhance, or add new ones with the cloud connected (⚙).' : 'Add the front (and back) of a piece, or paste a store link. It becomes a 3D studio shot you can dress up here.'}
          action={items.length ? 'Go to wardrobe' : 'Add first item'} onAction={items.length ? onGoWardrobe : onAdd}
        />
      ) : (
        <>
          <div ref={stage} className="hero-stage showcase">
            {!chosen.length ? <p className="muted stage-hint">Nothing clean to suggest. Time for laundry?</p>
              : webglSupported() ? <Relief3D layers={layers} kind="outfit" interactive arrange={arr} />
              : <p className="muted stage-hint">3D isn't available on this device.</p>}
            {chosen.length > 0 && <span className="floor" aria-hidden />}
            <span className="hero-tag">{weather ? `Picked for ${weather.temp}° and ${weather.label.toLowerCase()}` : 'Picked from clean clothes'}</span>
          </div>

          <div className="today-actions">
            <button className="secondary icon-label" onClick={shuffle} aria-label="Shuffle the outfit">🔀<span>Shuffle</span></button>
            <button className="primary grow big" disabled={!chosen.length || allWorn} onClick={wear}>{allWorn ? 'Worn today ✓' : 'Wear this'}</button>
            <button className={`secondary icon-label ${editing ? 'on' : ''}`} onClick={() => setEditing(!editing)} aria-expanded={editing}>✎<span>Pieces</span></button>
          </div>

          {editing && slots.map((sl) => (
            <div key={sl.key} className="slot-row">
              <h4 className="section-title">{sl.label}</h4>
              <div className="picks">
                <button className={`pick none ${sl.chosen ? '' : 'on'}`} onClick={() => save({ ...saved, auto: false, [sl.key]: null })}>None</button>
                {sl.options.map((i) => (
                  <Pick key={i.id} item={i} on={sl.chosen?.id === i.id} onClick={() => save({ ...saved, auto: false, [sl.key]: i.id })} />
                ))}
              </div>
            </div>
          ))}
          {chosen.length > 0 && <p className="hint">Drag to turn the outfit{layers.every((l) => l.back) ? ' all the way round' : ''}.</p>}
        </>
      )}

      {items.length > 0 && (
        <div className="quick-row">
          <button className="quick" onClick={() => setTripOpen(true)}><span aria-hidden>🧳</span>Pack for a trip</button>
          {chosen.length > 0 && <button className="quick" onClick={share} disabled={sharing}><span aria-hidden>↗</span>{sharing ? 'Making card…' : 'Share outfit'}</button>}
        </div>
      )}
      <Suspense fallback={null}>{tripOpen && <TripSheet items={items} onClose={() => setTripOpen(false)} />}</Suspense>
    </section>
  );
}

function Pick({ item, on, onClick }) {
  const url = useObjectUrl(item.cutout);
  return (
    <button className={`pick ${on ? 'on' : ''} ${item.worn ? 'worn' : ''}`} onClick={onClick} aria-pressed={on} aria-label={`${item.name}${item.worn ? ' (worn)' : ''}`}>
      {url && <img src={url} alt="" draggable={false} />}
      {item.worn ? <span className="pick-badge">Worn</span> : null}
    </button>
  );
}
