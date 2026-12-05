import { useEffect, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';

interface CardWindowProps {
  open: boolean;
  onClose: () => void;
  ariaLabel: string;
  children: ReactNode;
  testId?: string;
}

/** Centered, content-sized desktop editor with native two-axis resizing. */
export function CardWindow({ open, onClose, ariaLabel, children, testId }: CardWindowProps) {
  useEffect(() => {
    if (!open) return;
    // Lock the background on iOS too, without losing the desk's scroll position.
    const body = document.body;
    const saved = {
      overflow: body.style.overflow,
      position: body.style.position,
      top: body.style.top,
      width: body.style.width,
    };
    const scrollY = window.scrollY;
    body.style.overflow = 'hidden';
    body.style.position = 'fixed';
    body.style.top = `-${scrollY}px`;
    body.style.width = '100%';
    return () => {
      Object.assign(body.style, saved);
      window.scrollTo({ top: scrollY, behavior: 'instant' });
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            key="card-window-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 hidden bg-black/20 backdrop-blur-[2px] md:block"
            onClick={onClose}
            aria-hidden="true"
          />
          <div className="pointer-events-none fixed inset-0 z-50 flex">
            <motion.section
              key="card-window"
              initial={{ opacity: 0, scale: 0.98 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.98 }}
              transition={{ type: 'spring', damping: 28, stiffness: 220 }}
              className="pointer-events-auto fixed inset-0 flex flex-col overflow-hidden bg-background shadow-2xl md:static md:m-auto md:h-fit md:min-h-[320px] md:max-h-[calc(100dvh-3rem)] md:w-[min(720px,calc(100vw-3rem))] md:min-w-[min(420px,calc(100vw-3rem))] md:max-w-[calc(100vw-3rem)] md:resize md:rounded-2xl md:border md:border-border"
              role="dialog"
              aria-modal="true"
              aria-label={ariaLabel}
              data-testid={testId}
            >
              {children}
            </motion.section>
          </div>
        </>
      )}
    </AnimatePresence>
  );
}
