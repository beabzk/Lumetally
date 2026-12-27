import { ChevronDown } from 'lucide-react';
import { showNativeMenu } from '../lib/menu';

export interface MenuSelectOption {
  value: string;
  label: string;
}

export function MenuSelect({
  label,
  value,
  options,
  onChange,
  disabled = false,
  className = '',
  title,
  ariaDescription,
}: {
  label: string;
  value: string;
  options: MenuSelectOption[];
  onChange: (value: string, anchor: DOMRect) => void;
  disabled?: boolean;
  className?: string;
  title?: string;
  ariaDescription?: string;
}) {
  const current = options.find((option) => option.value === value) ?? options[0];
  return (
    <button
      type="button"
      className={`menu-select ${className}`.trim()}
      aria-label={label}
      aria-haspopup="menu"
      aria-description={ariaDescription}
      title={title ?? current?.label}
      data-value={value}
      disabled={disabled}
      onClick={(event) => {
        const anchor = event.currentTarget.getBoundingClientRect();
        void showNativeMenu(
          options.map((option) => ({
            type: 'check' as const,
            id: option.value,
            label: option.label,
            checked: option.value === value,
          })),
          { x: anchor.left, y: anchor.bottom + 2 },
        ).then((choice) => {
          if (choice !== null && choice !== value) onChange(choice, anchor);
        });
      }}
    >
      <span className="menu-select-label">{current?.label}</span>
      <ChevronDown size={14} aria-hidden="true" />
    </button>
  );
}
