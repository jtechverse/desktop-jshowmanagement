import { Maximize, Minimize } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { isMobileDevice } from '@/lib/platform';

/**
 * Floating fullscreen toggle for phones/tablets: on mobile browsers the
 * crew-facing screens (prompter, showtime, stage monitor) are far more
 * usable full-bleed. Renders only on mobile devices, as a fixed overlay
 * button in the bottom-right corner (safe-area aware).
 */
export function MobileFullscreenButton() {
  const [mobile, setMobile] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [purePresentation, setPurePresentation] = useState(false);

  useEffect(() => {
    setMobile(isMobileDevice());
    setPurePresentation(document.body.classList.contains('stage-pure-presentation'));
    const onChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
      setPurePresentation(document.body.classList.contains('stage-pure-presentation'));
    };
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  if (!mobile) return null;
  // Clean guest-screen rule: in fullscreen pure presentation the slide is
  // shown with zero overlays — no toggle button while already fullscreen.
  if (isFullscreen && purePresentation) return null;

  const toggle = async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await document.documentElement.requestFullscreen();
      }
    } catch {
      toast.error('Fullscreen tidak didukung browser ini, atau ditolak oleh perangkat.');
    }
  };

  return (
    <button
      type="button"
      onClick={() => void toggle()}
      aria-label={isFullscreen ? 'Keluar dari layar penuh' : 'Layar penuh'}
      aria-pressed={isFullscreen}
      className="fixed right-4 z-[65] inline-flex h-12 w-12 items-center justify-center rounded-full bg-brand-gradient text-white shadow-[0_10px_28px_-8px_rgba(255,106,0,0.8)] transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      style={{ bottom: 'max(1rem, env(safe-area-inset-bottom))' }}
    >
      {isFullscreen ? <Minimize className="h-5 w-5" /> : <Maximize className="h-5 w-5" />}
    </button>
  );
}
