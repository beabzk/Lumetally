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
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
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
    <dialog
      ref={dialog}
      className={`details-popup ${className}`}
      aria-label={label}
      onCancel={close}
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      {children}
    </dialog>
  );
}
