import { useEffect, useRef, useState } from 'react';
import { Drawer } from 'vaul';
import { toast } from 'sonner';
import { CATEGORIES, formatMoney, validateUpload } from '../logic.js';
import { prepareMedia } from '../image.js';
import { addItem, updateItem, deleteItem } from '../db.js';
import { analyzeItem, base64ToBlob, canAnalyze, fetchShopImage, getCloud, importProduct, MAX_PHOTOS } from '../api.js';
import { makeCutouts } from '../cutout.js';
import { useObjectUrl } from './Media.jsx';
import { Showcase } from './Showcase.jsx';

const STEPS = ['Reading the photos', 'Making the studio shot', 'Cutting it out'];

/**
 * Add a new item (item = null) or edit one. Photos: a front and, optionally, a back (never more), taken
 * here or picked from a shop page. "Enhance" sends them to the server in one request: it sorts the item
 * and returns a studio shot, which is cut out on the phone. Without a connection photos are saved as they are.
 */
export function ItemSheet({ item, defaultCategory, onClose }) {
  const editing = Boolean(item);
  const [open, setOpen] = useState(true);
  const [name, setName] = useState(item?.name ?? '');
  const [category, setCategory] = useState(item?.category ?? defaultCategory ?? CATEGORIES[0]);
  const [shop, setShop] = useState(item?.shop ?? null);
  const [mode, setMode] = useState(editing ? 'view' : 'photos'); // view | photos | link
  const [front, setFront] = useState(null);   // { media, mediaType } newly chosen
  const [back, setBack] = useState(null);
  const [enhanced, setEnhanced] = useState(null); // { cutout, cutoutBack, analysis }
  const [stage, setStage] = useState('');     // preparing | importing | downloading | analysing | cutting | saving
  const [step, setStep] = useState(0);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [cloudReady, setCloudReady] = useState(false);
  const touched = useRef({ name: editing, category: editing });
  const abort = useRef(null);
  const closing = useRef(null);

  useEffect(() => { getCloud().then((c) => setCloudReady(c.ready)); return () => abort.current?.abort(); }, []);
  useEffect(() => {
    if (stage !== 'analysing') return;
    setStep(0);
    const t = setTimeout(() => setStep(1), 2500);
    return () => clearTimeout(t);
  }, [stage]);

  // Unmount once the slide-down ends (or shortly after, if the animation never reports back).
  const done = useRef(false);
  const finish = () => { if (!done.current) { done.current = true; onClose(closing.current ?? undefined); } };
  const close = (result) => { closing.current = result; setOpen(false); setTimeout(finish, 600); };

  async function choose(slot, e) {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    const msg = validateUpload(f);
    if (msg) { setError(msg); return; }
    setError('');
    setStage('preparing');
    const prepared = await prepareMedia(f);
    setStage('');
    (slot === 'front' ? setFront : setBack)(prepared);
    setEnhanced(null);
  }

  async function enhance(photos = { front, back }, hint = shop ? [shop.name, shop.brand && `by ${shop.brand}`].filter(Boolean).join(' ') : '') {
    const f = photos.front ?? (editing ? { media: item.media, mediaType: item.mediaType } : null);
    const b = photos.front ? photos.back : (editing && item.mediaBack ? { media: item.mediaBack, mediaType: item.mediaBackType } : null);
    if (!f || !cloudReady || !canAnalyze(f.mediaType)) return;
    abort.current?.abort();
    const ctrl = new AbortController();
    abort.current = ctrl;
    setStage('analysing');
    setNote('');
    try {
      const r = await analyzeItem({ front: f.media, back: b && canAnalyze(b.mediaType) ? b.media : null, hint }, ctrl.signal);
      if (ctrl.signal.aborted) return;
      const analysis = { category: r.category, suggestedName: r.name, colors: r.colors, pattern: r.pattern, confidence: r.confidence, at: new Date().toISOString() };
      if (r.isWearable) {
        if (!touched.current.category && CATEGORIES.includes(r.category)) setCategory(r.category);
        if (!touched.current.name && r.name) setName(r.name);
      }
      let cut = { front: null, back: null };
      if (r.enhanced) {
        setStage('cutting');
        setStep(2);
        cut = await makeCutouts(base64ToBlob(r.enhanced.data, r.enhanced.mimeType), r.enhanced.keyColor, r.enhanced.layout);
        if (!cut.front) setNote("The studio shot couldn't be cut out cleanly, so the photo is kept as it is.");
      }
      if (r.notice) setNote(r.notice);
      else if (r.isWearable && r.category === 'Other') setNote("Couldn't match a category. Pick one below.");
      setEnhanced({ cutout: cut.front, cutoutBack: cut.back, analysis });
      setMode('view');
    } catch (e) {
      if (e.name === 'AbortError' || ctrl.signal.aborted) return;
      setNote(e.title === 'offline' ? "You're offline, so the photos are saved as they are." : e.message);
    } finally {
      if (abort.current === ctrl) setStage('');
    }
  }

  async function useShopPhotos(product, urls) {
    setStage('downloading');
    setError('');
    try {
      const [f, b] = await Promise.all(urls.map(async (u) => prepareMedia(await fetchShopImage(u))));
      const info = { url: product.url, name: product.name, brand: product.brand, price: product.price, currency: product.currency, material: product.material, color: product.color };
      setShop(info);
      setFront(f); setBack(b ?? null);
      if (!touched.current.name && product.name) { setName(product.name.slice(0, 60)); touched.current.name = true; }
      setStage('');
      await enhance({ front: f, back: b ?? null }, [product.name, product.brand && `by ${product.brand}`, product.description].filter(Boolean).join('. '));
    } catch (e) {
      setStage('');
      setError(e.message);
    }
  }

  async function save() {
    if (!editing && !front) { setError('Add a front photo first.'); return; }
    abort.current?.abort();
    setStage('saving');
    const photos = front ? {
      media: front.media, mediaType: front.mediaType,
      mediaBack: back?.media ?? null, mediaBackType: back?.mediaType ?? null,
      ...(enhanced ? {} : { cutout: null, cutoutBack: null, analysis: null }),
    } : {};
    const extra = enhanced ? { cutout: enhanced.cutout, cutoutBack: enhanced.cutoutBack, analysis: enhanced.analysis } : {};
    const fields = { name: name.trim() || category, category, shop, ...photos, ...extra };
    try {
      if (editing) await updateItem(item.id, fields);
      else await addItem(fields);
      toast.success(editing ? 'Saved' : `${fields.name} added`);
      close(category);
    } catch (err) {
      setError(err?.name === 'QuotaExceededError' ? 'Your phone is out of storage space for the app.' : `Could not save: ${err?.message ?? err}`);
      setStage('');
    }
  }

  async function remove() {
    if (!confirm(`Delete "${item.name}"? This removes it from the laundry pile and tier list too.`)) return;
    await deleteItem(item.id);
    toast(`${item.name} deleted`);
    close();
  }

  // Preview: the new photos (enhanced or not), else the saved item.
  const base = front ? { ...front, mediaBack: back?.media, name: name || category, category }
    : editing ? { ...item, category } : null;
  const shown = base && {
    ...base,
    cutout: enhanced ? enhanced.cutout : front ? null : item?.cutout,
    cutoutBack: enhanced ? enhanced.cutoutBack : front ? null : item?.cutoutBack,
  };
  const busy = Boolean(stage);
  const working = stage === 'analysing' || stage === 'cutting';
  const canEnhance = cloudReady && !working && (front ? !enhanced : editing && !item.cutout && canAnalyze(item.mediaType));

  return (
    <Drawer.Root open={open} onOpenChange={(o) => { if (!o) close(); }} onAnimationEnd={(o) => { if (!o) finish(); }}>
      <Drawer.Portal>
        <Drawer.Overlay className="drawer-overlay" />
        <Drawer.Content className="sheet drawer" aria-describedby={undefined}>
          <div className="grabber" aria-hidden />
          <div className="sheet-head">
            <Drawer.Title>{editing ? 'Edit item' : 'Add item'}</Drawer.Title>
            <button className="ghost" onClick={() => close()}>Cancel</button>
          </div>

          {!editing && mode !== 'view' && (
            <div className="segmented" role="tablist">
              {[['photos', '📷 Photos'], ['link', '🔗 Store link']].map(([k, label]) => (
                <button key={k} role="tab" aria-selected={mode === k} className={mode === k ? 'on' : ''} onClick={() => setMode(k)}>{label}</button>
              ))}
            </div>
          )}

          {(mode === 'view' || working) && shown && (
            <div className={`preview-stage ${working ? 'working' : ''}`}>
              <Showcase item={shown} interactive />
              {working && <Steps step={step} />}
            </div>
          )}
          {mode === 'view' && shown && !busy && (
            <p className="hint">{shown.cutoutBack ? 'Drag to turn it all the way round.' : shown.cutout ? 'Drag to turn it.' : 'Not enhanced yet.'}</p>
          )}

          {mode === 'photos' && !working && (
            <PhotoSlots front={front} back={back} onPick={choose} preparing={stage === 'preparing'} />
          )}
          {mode === 'link' && !working && (
            <StoreLink cloudReady={cloudReady} busy={stage === 'downloading'} onUse={useShopPhotos} />
          )}

          {mode === 'view' && editing && !busy && (
            <button className="secondary block" onClick={() => { setMode('photos'); setFront(null); setBack(null); setEnhanced(null); }}>Replace photos</button>
          )}
          {!cloudReady && mode !== 'link' && <p className="hint">Connect the cloud (⚙) to sort and enhance photos automatically.</p>}
          {note && <p className="note" role="status">{note}</p>}
          {canEnhance && mode !== 'link' && (
            <button className="accent block" disabled={busy} onClick={() => enhance()}>
              ✨ Enhance{front && back ? ' front + back' : ''}
            </button>
          )}

          <label className="field">
            <span>Name</span>
            <input value={name} onChange={(e) => { touched.current.name = true; setName(e.target.value); }} placeholder={`e.g. Black ${category.toLowerCase()}`} maxLength={60} />
          </label>

          <div className="field">
            <span>Category</span>
            <div className="chips wrap">
              {CATEGORIES.map((c) => (
                <button key={c} className={`chip ${c === category ? 'on' : ''}`} onClick={() => { touched.current.category = true; setCategory(c); }}>{c}</button>
              ))}
            </div>
          </div>

          <details className="details" open={Boolean(shop)}>
            <summary>Details {shop?.price ? <span className="muted">· {formatMoney(shop.price, shop.currency || 'INR')}</span> : null}</summary>
            <div className="two-col">
              <label className="field">
                <span>Brand</span>
                <input value={shop?.brand ?? ''} onChange={(e) => setShop({ ...shop, brand: e.target.value })} maxLength={40} />
              </label>
              <label className="field">
                <span>Price ({shop?.currency || 'INR'})</span>
                <input inputMode="decimal" value={shop?.price ?? ''} onChange={(e) => setShop({ ...shop, price: Number(e.target.value.replace(/[^\d.]/g, '')) || null })} />
              </label>
            </div>
            {shop?.url && <p className="small muted">From <a href={shop.url} target="_blank" rel="noreferrer">{new URL(shop.url).hostname.replace(/^www\./, '')}</a></p>}
            <p className="small muted">The price lets Insights work out what each wear costs you.</p>
          </details>

          {error && <p className="error" role="alert">{error}</p>}

          <div className="sheet-actions">
            {editing && <button className="danger" onClick={remove}>Delete</button>}
            <button className="primary grow" disabled={stage === 'saving' || stage === 'preparing' || stage === 'downloading'} onClick={save}>
              {working ? 'Save without waiting' : editing ? 'Save changes' : 'Add to wardrobe'}
            </button>
          </div>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}

function Steps({ step }) {
  return (
    <ol className="steps" aria-live="polite">
      {STEPS.map((s, i) => <li key={s} className={i < step ? 'done' : i === step ? 'now' : ''}>{s}</li>)}
    </ol>
  );
}

/** Exactly two places: a front (needed) and a back (optional). There is no third. */
function PhotoSlots({ front, back, onPick, preparing }) {
  return (
    <>
      <div className="slots">
        <Slot label="Front" sub="Needed" photo={front} onPick={(e) => onPick('front', e)} />
        <Slot label="Back" sub="Optional · for 360°" photo={back} disabled={!front} onPick={(e) => onPick('back', e)} />
      </div>
      <p className="hint">{preparing ? 'Preparing…' : `Up to ${MAX_PHOTOS} photos: the front and the back. Lay it flat or hang it up.`}</p>
    </>
  );
}

function Slot({ label, sub, photo, onPick, disabled }) {
  const url = useObjectUrl(photo?.media);
  return (
    <label className={`slot ${photo ? 'filled' : ''} ${disabled ? 'disabled' : ''}`}>
      {url ? <img src={url} alt={label} /> : <span className="slot-plus" aria-hidden>＋</span>}
      <span className="slot-label"><strong>{label}</strong><small>{photo ? 'Tap to change' : sub}</small></span>
      <input type="file" accept="image/*" onChange={onPick} hidden disabled={disabled} />
    </label>
  );
}

/** Paste a product link; pick the front and (optionally) the back from the shop's photos. */
function StoreLink({ cloudReady, busy, onUse }) {
  const [url, setUrl] = useState('');
  const [product, setProduct] = useState(null);
  const [picked, setPicked] = useState([]); // indices: [front, back?]
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function fetchIt(e) {
    e.preventDefault();
    setLoading(true); setError(''); setProduct(null); setPicked([]);
    try {
      const href = /^https?:\/\//i.test(url.trim()) ? url.trim() : `https://${url.trim()}`;
      const p = await importProduct(href);
      setProduct(p);
      setPicked(p.images.length > 0 ? [0] : []);
    } catch (err) {
      setError(err.title === 'import-blocked' ? "This shop doesn't share its product details. Add photos instead." : err.message);
    } finally { setLoading(false); }
  }

  function toggle(i) {
    if (picked.includes(i)) return setPicked(picked.filter((x) => x !== i));
    if (picked.length >= MAX_PHOTOS) { toast.error('Front and back only: 2 photos max.'); return; }
    setPicked([...picked, i]);
  }

  if (!cloudReady) return <p className="note">Connect the cloud (⚙) to add clothes from a store link.</p>;
  return (
    <div className="store-link">
      <form className="link-row" onSubmit={fetchIt}>
        <input type="url" inputMode="url" autoCapitalize="off" autoCorrect="off" placeholder="Paste a product link (Myntra, Ajio, Snitch…)" value={url} onChange={(e) => setUrl(e.target.value)} />
        <button className="primary" disabled={!url.trim() || loading}>{loading ? '…' : 'Get'}</button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      {product && (
        <>
          <div className="product-head">
            <strong>{product.name}</strong>
            <span className="muted small">{[product.brand, product.price && formatMoney(product.price, product.currency || 'INR')].filter(Boolean).join(' · ')}</span>
          </div>
          <p className="hint">Tap the front, then the back if there's a photo of it.</p>
          <div className="gallery">
            {product.images.map((src, i) => (
              <GalleryPhoto key={src} src={src} role={picked[0] === i ? 'Front' : picked[1] === i ? 'Back' : null} onClick={() => toggle(i)} />
            ))}
          </div>
          <button className="accent block" disabled={!picked.length || busy} onClick={() => onUse(product, picked.map((i) => product.images[i]))}>
            {busy ? 'Getting photos…' : `✨ Use ${picked.length === 2 ? 'front + back' : 'this photo'}`}
          </button>
        </>
      )}
    </div>
  );
}

function GalleryPhoto({ src, role, onClick }) {
  const [blob, setBlob] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const ctrl = new AbortController();
    fetchShopImage(src, ctrl.signal, 320).then(setBlob).catch(() => !ctrl.signal.aborted && setFailed(true));
    return () => ctrl.abort();
  }, [src]);
  const url = useObjectUrl(blob);
  if (failed) return null;
  return (
    <button type="button" className={`gallery-photo ${role ? 'on' : ''}`} onClick={onClick} aria-pressed={Boolean(role)}>
      {url ? <img src={url} alt="" /> : <span className="shimmer" />}
      {role && <span className="role">{role}</span>}
    </button>
  );
}
