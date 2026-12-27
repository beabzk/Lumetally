import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';

export function DetailsPopup({
  anchor,
  label,
  close,
  children,
  className = '',
  placement = 'row',
}: {
  anchor: DOMRect;
  label: string;
  close: () => void;
  children: ReactNode;
  className?: string;
  placement?: 'row' | 'bottom-end';
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const closeRef = useRef(close);
  useEffect(() => {
    closeRef.current = close;
  }, [close]);
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (!element.open) element.show();
    return () => {
      if (element.open) element.close();
    };
  }, []);
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !element.contains(event.target)) closeRef.current();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      closeRef.current();
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, []);
  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    const place = () => {
      const width = element.offsetWidth,
        height = element.offsetHeight;
      const left = placement === 'bottom-end' ? anchor.right - width : anchor.left + 12;
      const top = placement === 'bottom-end' ? anchor.bottom + 6 : anchor.top - 110;
      element.style.left = `${Math.max(8, Math.min(left, window.innerWidth - width - 8))}px`;
      element.style.top = `${Math.max(8, Math.min(top, window.innerHeight - height - 8))}px`;
    };
    const observer = new ResizeObserver(place);
    observer.observe(element);
    window.addEventListener('resize', place);
    place();
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', place);
    };
  }, [anchor, placement]);
  return (
    <dialog ref={dialog} className={`details-popup ${className}`} aria-label={label}>
      {children}
    </dialog>
  );
}
