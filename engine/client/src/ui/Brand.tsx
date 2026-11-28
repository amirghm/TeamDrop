import { useEffect, useRef, useState } from 'react';
import { IconButton } from './IconButton';

export const APP_VERSION = __TEAMDROP_VERSION__;
const icon = '/icon.png';
export const openAbout = () => window.dispatchEvent(new CustomEvent('teamdrop:about'));

/** All About entry points share one dialog, including the native desktop menu. */
export function AboutLauncher() {
  const [view, setView] = useState<{ changelog: boolean } | null>(null);
  useEffect(() => {
    const open = (event: Event) => setView({ changelog: (event as CustomEvent).detail?.changelog === true });
    window.addEventListener('teamdrop:about', open);
    return () => window.removeEventListener('teamdrop:about', open);
  }, []);
  return view ? <About key={String(view.changelog)} initialChangelog={view.changelog} onClose={() => setView(null)} /> : null;
}

export function BrandIcon({ size = 56 }: { size?: number }) {
  return <img className="brand-icon" src={icon} alt="TeamDrop icon" width={size} height={size} draggable={false} />;
}

export function About({ onClose }: { onClose: () => void; initialChangelog?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const pressedBackdrop = useRef(false);
    const outside = (dialog: HTMLDialogElement, x: number, y: number) => {
    const bounds = dialog.getBoundingClientRect();
    return x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom;
  };
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); onClose(); }
    };
    window.addEventListener('keydown', escape, true);
    return () => { window.removeEventListener('keydown', escape, true); dialog.close(); };
  }, [onClose]);
  return <dialog ref={ref} className="about-dialog panel" aria-labelledby="about-title"
    onPointerDown={event => { event.stopPropagation(); pressedBackdrop.current = event.target === event.currentTarget && outside(event.currentTarget, event.clientX, event.clientY); }}
    onPointerCancel={() => { pressedBackdrop.current = false; }}
    onClick={event => {
      event.stopPropagation();
      const backdrop = pressedBackdrop.current; pressedBackdrop.current = false;
      // Native dialogs retarget backdrop clicks AND clicks on inner padding to the dialog itself.
      if (backdrop && event.target === event.currentTarget && outside(event.currentTarget, event.clientX, event.clientY)) onClose();
    }}>
    <header className="row between"><span className="eyebrow">Your AI team, at the office</span><IconButton icon="close" title="Close about" onClick={onClose} /></header>
    <BrandIcon size={96} />
    <h2 id="about-title">TeamDrop</h2>
    <p className="about-version">Version {APP_VERSION}</p>
    <p className="about-tagline">Drop a link. Get your team.</p>
    <p>Paste your company's website and meet a team of AI agents that fits it, in an office in your brand's colors. You are the CEO: start projects and sign off on risky work.</p>
    <div className="about-facts"><span>Local first</span><span>Your files stay yours</span><span>MIT licensed</span></div>
  </dialog>;
}
