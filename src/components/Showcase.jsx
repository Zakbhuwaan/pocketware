import { useEffect, useRef, useState } from 'react';
import { showcaseFor } from '../logic.js';
import { webglSupported } from '../relief-gl.js';
import { useObjectUrl, Media } from './Media.jsx';
import { Relief3D } from './Relief3D.jsx';

/**
 * The enhanced item. In 3D (a lit relief built on the phone from the cut-out, no extra cost) when the
 * device can draw it, moving the way its category moves; `interactive` lets you drag it to turn it.
 * Falls back to the flat animated cut-out, and to the plain photo until an item is enhanced.
 */
export function Showcase({ item, className = '', interactive = false }) {
  const [failed, setFailed] = useState(false);
  if (!item?.cutout) return <Media item={item} className={className} />;
  const kind = showcaseFor(item.category);
  if (!failed && webglSupported()) {
    return (
      <div className={`showcase three anim-${kind} ${className}`}>
        <Relief3D layers={[{ blob: item.cutout, back: item.cutoutBack ?? undefined }]} kind={kind} interactive={interactive} onFail={() => setFailed(true)} />
        <span className="floor" aria-hidden />
      </div>
    );
  }
  return <FlatShowcase item={item} kind={kind} className={className} />;
}

function FlatShowcase({ item, kind, className }) {
  const url = useObjectUrl(item.cutout);
  const ref = useRef(null);
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    const el = ref.current;
    if (!el || !('IntersectionObserver' in window)) return;
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { threshold: 0.1 });
    io.observe(el);
    return () => io.disconnect();
  }, [url]);

  if (!url) return <div className={`showcase ${className}`} />;
  return (
    <div ref={ref} className={`showcase anim-${kind} ${visible ? '' : 'paused'} ${className}`} style={{ '--cutout': `url(${url})` }}>
      <div className="stage">
        <img className="item" src={url} alt={item.name} draggable={false} />
        {kind === 'glint' && <span className="shine" aria-hidden />}
      </div>
      <span className="floor" aria-hidden />
    </div>
  );
}
