import { ChevronDown } from 'lucide-react';
import { Dropdown } from './Dropdown';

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
    <Dropdown
      triggerClassName={`menu-select ${className}`.trim()}
      triggerAriaLabel={label}
      triggerAriaDescription={ariaDescription}
      triggerTitle={title ?? current?.label}
      triggerDisabled={disabled}
      triggerDataValue={value}
      triggerContent={
        <>
          <span className="menu-select-label">{current?.label}</span>
          <ChevronDown size={14} aria-hidden="true" />
        </>
      }
      items={options.map((option) => ({
        id: option.value,
        label: option.label,
        checked: option.value === value,
      }))}
      checkable
      onSelect={(choice, anchor) => {
        if (choice !== value) onChange(choice, anchor);
      }}
    />
  );
}
