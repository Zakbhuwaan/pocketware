import { useState } from 'react';
import { CATEGORIES, validateUpload } from '../logic.js';
import { prepareMedia } from '../image.js';
import { addItem, updateItem, deleteItem } from '../db.js';
import { Media } from './Media.jsx';

/** Add a new item (item = null) or edit an existing one. */
export function ItemSheet({ item, defaultCategory, onClose }) {
  const editing = Boolean(item);
  const [name, setName] = useState(item?.name ?? '');
  const [category, setCategory] = useState(item?.category ?? defaultCategory ?? CATEGORIES[0]);
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function pick(e) {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    const msg = validateUpload(f);
    if (msg) { setError(msg); setFile(null); setPreview(null); return; }
    setError('');
    setBusy(true);
    const prepared = await prepareMedia(f);
    setBusy(false);
    setFile(prepared);
    setPreview({ ...prepared, name: name || category });
  }

  async function save() {
    if (!editing && !file) { setError('Add a photo first.'); return; }
    setBusy(true);
    try {
      if (editing) {
        await updateItem(item.id, { name: name.trim() || category, category, ...(file ?? {}) });
      } else {
        await addItem({ name, category, ...file });
      }
      onClose(category);
    } catch (err) {
      setError(err?.name === 'QuotaExceededError' ? 'Your phone is out of storage space for the app.' : `Could not save: ${err?.message ?? err}`);
      setBusy(false);
    }
  }

  async function remove() {
    if (!confirm(`Delete "${item.name}"? This removes it from the laundry pile and tier list too.`)) return;
    await deleteItem(item.id);
    onClose();
  }

  const shown = preview ?? (editing ? item : null);

  return (
    <div className="sheet-backdrop" onClick={() => onClose()}>
      <div className="sheet" role="dialog" aria-label={editing ? 'Edit item' : 'Add item'} onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <h2>{editing ? 'Edit item' : 'Add item'}</h2>
          <button className="ghost" onClick={() => onClose()}>Cancel</button>
        </div>

        <label className="photo-pick">
          {shown ? <Media item={shown} className="preview" /> : <span>{busy ? 'Preparing…' : 'Tap to take or choose a photo'}</span>}
          <input type="file" accept="image/*,video/mp4,video/quicktime" onChange={pick} hidden />
        </label>
        {shown && <p className="hint">Tap the photo to replace it.</p>}

        <label className="field">
          <span>Name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder={`e.g. Black ${category.toLowerCase()}`} maxLength={60} />
        </label>

        <div className="field">
          <span>Category</span>
          <div className="chips wrap">
            {CATEGORIES.map((c) => (
              <button key={c} className={`chip ${c === category ? 'on' : ''}`} onClick={() => setCategory(c)}>{c}</button>
            ))}
          </div>
        </div>

        {error && <p className="error" role="alert">{error}</p>}

        <button className="primary block" disabled={busy} onClick={save}>{editing ? 'Save changes' : 'Add to wardrobe'}</button>
        {editing && <button className="danger block" onClick={remove}>Delete item</button>}
      </div>
    </div>
  );
}
