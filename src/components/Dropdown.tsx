import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Check } from 'lucide-react';

export interface DropdownItem {
  id?: string;
  label?: string;
  enabled?: boolean;
  checked?: boolean;
  accelerator?: string;
  separator?: boolean;
}

export function Dropdown({
  triggerClassName = '',
  triggerAriaLabel,
  triggerAriaDescription,
  triggerTitle,
  triggerDisabled = false,
  triggerDataValue,
  triggerContent,
  items,
  checkable = false,
  align = 'start',
  menuClassName = '',
  onSelect,
}: {
  triggerClassName?: string;
  triggerAriaLabel: string;
  triggerAriaDescription?: string;
  triggerTitle?: string;
  triggerDisabled?: boolean;
  triggerDataValue?: string;
  triggerContent: ReactNode;
  items: DropdownItem[];
  checkable?: boolean;
  align?: 'start' | 'end';
  menuClassName?: string;
  onSelect: (id: string, anchor: DOMRect) => void;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  function isEnabled(item: DropdownItem | undefined): item is DropdownItem {
    return Boolean(item && !item.separator && item.enabled !== false);
  }

  function initialIndex() {
    if (checkable) {
      const checked = items.findIndex((item) => isEnabled(item) && item.checked);
      if (checked >= 0) return checked;
    }
    return items.findIndex((item) => isEnabled(item));
  }

  function openMenu(index = initialIndex()) {
    setActive(index);
    setOpen(true);
  }

  function close(restoreFocus: boolean) {
    setOpen(false);
    setActive(-1);
    if (restoreFocus) triggerRef.current?.focus();
  }

  function step(delta: number) {
    if (!items.length) return;
    let index = active;
    for (let attempt = 0; attempt < items.length; attempt++) {
      index += delta;
      if (index < 0) index = items.length - 1;
      if (index >= items.length) index = 0;
      if (isEnabled(items[index])) {
        setActive(index);
        return;
      }
    }
  }

  function edge(last: boolean) {
    const indices = items.map((item, index) => (isEnabled(item) ? index : -1)).filter((index) => index >= 0);
    if (!indices.length) return;
    setActive(last ? indices[indices.length - 1] : indices[0]);
  }

  function choose(item: DropdownItem) {
    if (!isEnabled(item) || !item.id) return;
    const rect = triggerRef.current?.getBoundingClientRect() ?? new DOMRect();
    close(true);
    onSelect(item.id, rect);
  }

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (menuRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      close(false);
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      close(true);
    };
    const onResize = () => close(false);
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('resize', onResize);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;
    const menu = menuRef.current;
    const trigger = triggerRef.current;
    if (!menu || !trigger) return;
    const rect = trigger.getBoundingClientRect();
    const menuRect = menu.getBoundingClientRect();
    const margin = 8;
    let left = align === 'end' ? rect.right - menuRect.width : rect.left;
    left = Math.max(margin, Math.min(left, window.innerWidth - menuRect.width - margin));
    let top = rect.bottom + 4;
    if (top + menuRect.height > window.innerHeight - margin) {
      top = Math.max(margin, rect.top - menuRect.height - 4);
    }
    menu.style.left = `${Math.round(left)}px`;
    menu.style.top = `${Math.round(top)}px`;
  }, [open, align]);

  useLayoutEffect(() => {
    if (!open) return;
    menuRef.current?.focus();
  }, [open]);

  useEffect(() => {
    if (!open || active < 0) return;
    menuRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [open, active]);

  function onTriggerKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (open) {
        step(event.key === 'ArrowDown' ? 1 : -1);
      } else if (event.key === 'ArrowUp') {
        openMenu(
          items
            .map((item, index) => (isEnabled(item) ? index : -1))
            .filter((index) => index >= 0)
            .at(-1),
        );
      } else {
        openMenu();
      }
    }
  }

  function onMenuKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        step(1);
        break;
      case 'ArrowUp':
        event.preventDefault();
        step(-1);
        break;
      case 'Home':
        event.preventDefault();
        edge(false);
        break;
      case 'End':
        event.preventDefault();
        edge(true);
        break;
      case 'Enter':
      case ' ':
        event.preventDefault();
        if (active >= 0) choose(items[active]);
        break;
      case 'Tab':
        event.preventDefault();
        close(true);
        break;
      default:
        if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
          const character = event.key.toLowerCase();
          const start = active >= 0 ? active + 1 : 0;
          for (let offset = 0; offset < items.length; offset++) {
            const index = (start + offset) % items.length;
            const item = items[index];
            if (isEnabled(item) && item.label?.toLowerCase().startsWith(character)) {
              setActive(index);
              break;
            }
          }
        }
    }
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`dropdown-trigger ${triggerClassName}`.trim()}
        aria-label={triggerAriaLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-description={triggerAriaDescription}
        title={triggerTitle}
        disabled={triggerDisabled}
        data-value={triggerDataValue}
        onClick={(event) => (open ? close(false) : openMenu(event.detail === 0 ? initialIndex() : -1))}
        onKeyDown={onTriggerKeyDown}
      >
        {triggerContent}
      </button>
      {open && (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          tabIndex={-1}
          aria-label={triggerAriaLabel}
          aria-activedescendant={active >= 0 ? `${menuId}-item-${active}` : undefined}
          className={`dropdown-menu ${menuClassName}`.trim()}
          onKeyDown={onMenuKeyDown}
        >
          {items.map((item, index) =>
            item.separator ? (
              <div key={`separator-${index}`} role="separator" className="dropdown-separator" />
            ) : (
              <button
                key={item.id ?? index}
                id={`${menuId}-item-${index}`}
                type="button"
                role={checkable ? 'menuitemradio' : 'menuitem'}
                aria-checked={checkable ? Boolean(item.checked) : undefined}
                data-value={item.id}
                data-active={index === active || undefined}
                tabIndex={-1}
                disabled={item.enabled === false}
                className={`dropdown-item ${checkable ? 'checkable' : ''}`.trim()}
                onMouseEnter={() => {
                  if (isEnabled(item)) setActive(index);
                }}
                onClick={() => choose(item)}
              >
                {checkable && (
                  <span className="dropdown-check" aria-hidden="true">
                    {item.checked && <Check size={13} />}
                  </span>
                )}
                <span className="dropdown-label">{item.label}</span>
                {item.accelerator && (
                  <span className="dropdown-accelerator" aria-hidden="true">
                    {item.accelerator}
                  </span>
                )}
              </button>
            ),
          )}
        </div>
      )}
    </>
  );
}
