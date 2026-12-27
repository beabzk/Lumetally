import { useRef, useState, type KeyboardEvent } from 'react';

export function copyText(text: string) {
  if (!text) return;
  void navigator.clipboard.writeText(text).catch(() => console.warn('Clipboard write cancelled'));
}

export function tableCellsText(row: HTMLElement): string[] {
  return Array.from(row.querySelectorAll('td')).map((cell) =>
    (cell as HTMLElement).innerText.replace(/\s+/g, ' ').trim(),
  );
}

export function useRovingRows<T extends HTMLElement = HTMLElement>({
  count,
  page = 8,
  onCopy,
  onContextMenu,
  onActivate,
}: {
  count: number;
  page?: number;
  onCopy?: (index: number, element: T) => void;
  onContextMenu?: (index: number, element: T) => void;
  onActivate?: (index: number) => void;
}) {
  const [stored, setStored] = useState(0);
  const elements = useRef(new Map<number, T>());
  const activeIndex = count > 0 ? Math.min(stored, count - 1) : -1;

  function focusIndex(next: number) {
    if (count === 0) return;
    const index = Math.max(0, Math.min(next, count - 1));
    setStored(index);
    elements.current.get(index)?.focus();
  }

  function onKeyDown(event: KeyboardEvent<T>, index: number) {
    if (event.ctrlKey || event.metaKey) {
      if (!event.altKey && !event.shiftKey && event.key.toLowerCase() === 'c' && onCopy) {
        event.preventDefault();
        onCopy(index, event.currentTarget);
      }
      return;
    }
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        focusIndex(index + 1);
        break;
      case 'ArrowUp':
        event.preventDefault();
        focusIndex(index - 1);
        break;
      case 'Home':
        event.preventDefault();
        focusIndex(0);
        break;
      case 'End':
        event.preventDefault();
        focusIndex(count - 1);
        break;
      case 'PageDown':
        event.preventDefault();
        focusIndex(index + page);
        break;
      case 'PageUp':
        event.preventDefault();
        focusIndex(index - page);
        break;
      case 'Enter':
        if (onActivate && !(event.currentTarget instanceof HTMLButtonElement)) {
          event.preventDefault();
          onActivate(index);
        }
        break;
      case 'ContextMenu':
        if (onContextMenu) {
          event.preventDefault();
          onContextMenu(index, event.currentTarget);
        }
        break;
      case 'F10':
        if (event.shiftKey && onContextMenu) {
          event.preventDefault();
          onContextMenu(index, event.currentTarget);
        }
        break;
    }
  }

  function rowProps(index: number) {
    return {
      tabIndex: index === activeIndex ? 0 : -1,
      ref: (element: T | null) => {
        if (element) elements.current.set(index, element);
        else elements.current.delete(index);
      },
      onFocus: () => setStored(index),
      onKeyDown: (event: KeyboardEvent<T>) => onKeyDown(event, index),
    };
  }

  return { activeIndex, setActiveIndex: setStored, focusIndex, rowProps };
}
