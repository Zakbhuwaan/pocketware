import { useEffect, useState } from 'react';

export function useObjectUrl(blob) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    if (!blob) return setUrl(null);
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);
  return url;
}

/** A photo or video of the item; for photos the clean cut-out is used once there is one. */
export function Media({ item, className = '', controls = false }) {
  const cut = Boolean(item?.cutout) && !controls;
  const url = useObjectUrl(cut ? item.cutout : item?.media);
  if (!url) return <div className={`media ${className}`} />;
  if (cut) return <img className={`media cut ${className}`} src={url} alt={item.name} loading="lazy" />;
  if (item.mediaType?.startsWith('video/')) {
    return <video className={`media ${className}`} src={url} muted playsInline loop autoPlay={!controls} controls={controls} />;
  }
  return <img className={`media ${className}`} src={url} alt={item.name} loading="lazy" />;
}
