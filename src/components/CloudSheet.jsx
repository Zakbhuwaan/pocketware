import { useEffect, useRef, useState } from 'react';
import { Drawer } from 'vaul';
import { getCloud, getStatus, saveCloud } from '../api.js';

const INR_PER_USD = 92.44;
const inr = (usd) => `₹${Math.round(usd * INR_PER_USD).toLocaleString('en-IN')}`;
const day = (iso) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

/** Server key (enables enhancement and store links) and what's left of the Google credits. */
export function CloudSheet({ onClose }) {
  const [open, setOpen] = useState(true);
  const [apiUrl, setApiUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [msg, setMsg] = useState(null); // { ok, text }
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(null);
  const done = useRef(false);
  const finish = () => { if (!done.current) { done.current = true; onClose(); } };
  const close = () => { setOpen(false); setTimeout(finish, 600); };

  useEffect(() => {
    getCloud().then((c) => {
      setApiUrl(c.apiUrl); setApiKey(c.apiKey);
      if (c.ready) getStatus(c).then(setStatus).catch(() => {});
    });
  }, []);

  async function save() {
    setBusy(true);
    setMsg(null);
    const cloud = { apiUrl: apiUrl.trim().replace(/\/+$/, ''), apiKey: apiKey.trim(), ready: true };
    try {
      setStatus(await getStatus(cloud));
      await saveCloud(cloud);
      setMsg({ ok: true, text: 'Connected. New photos will be enhanced automatically.' });
    } catch (e) {
      setMsg({ ok: false, text: e.message });
    } finally {
      setBusy(false);
    }
  }

  const cr = status?.credits;
  return (
    <Drawer.Root open={open} onOpenChange={(o) => { if (!o) close(); }} onAnimationEnd={(o) => { if (!o) finish(); }}>
      <Drawer.Portal>
        <Drawer.Overlay className="drawer-overlay" />
        <Drawer.Content className="sheet drawer" aria-describedby={undefined}>
          <div className="grabber" aria-hidden />
          <div className="sheet-head">
            <Drawer.Title>Cloud</Drawer.Title>
            <button className="ghost" onClick={close}>Done</button>
          </div>

          {cr && (
            <div className="credit-card">
              <p className="eyebrow">Google AI credits</p>
              <p className="credit-big">{inr(cr.leftUsd)} <small>left · ${cr.leftUsd.toFixed(2)}</small></p>
              <div className="bar"><div className="fill" style={{ width: `${Math.min(100, (cr.leftUsd / 40) * 100)}%` }} /></div>
              <p className="small muted">
                About {Math.floor(cr.spendableUsd / 0.035)} more enhancements (₹3.2 each). AI stops itself ${(cr.leftUsd - cr.spendableUsd).toFixed(0)} before they run out.
                {cr.nextExpiry && <> {inr(cr.expiringUsd)} expires {day(cr.nextExpiry)}.</>}
              </p>
              {status.ai && <p className="small muted">This month: ${status.ai.spentUsd.toFixed(2)} of the ${status.ai.limitUsd} monthly cap. Store links and backups are free.</p>}
            </div>
          )}

          <p className="muted small">Enter your server key to sort and enhance photos and to add clothes from store links. Everything else works offline without it.</p>
          <label className="field">
            <span>Server address</span>
            <input type="text" inputMode="url" autoCapitalize="off" autoCorrect="off" value={apiUrl} onChange={(e) => setApiUrl(e.target.value)} placeholder="https://api.example.com" />
          </label>
          <label className="field">
            <span>Server key</span>
            <input type="password" autoComplete="off" value={apiKey} onChange={(e) => setApiKey(e.target.value)} />
          </label>
          {msg && <p className={msg.ok ? 'ok-text' : 'error'} role="status">{msg.text}</p>}
          <button className="primary block" disabled={busy || !apiUrl || !apiKey} onClick={save}>{busy ? 'Checking…' : 'Save and test'}</button>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
