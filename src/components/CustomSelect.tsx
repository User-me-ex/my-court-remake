import React, { useState, useRef } from 'react';
import { DownIcon } from './Icons';
import { useClickOutside } from '../hooks/useClickOutside';

interface Option {
  value: string;
  label: string;
  disabled?: boolean;
}

interface CustomSelectProps {
  selectedValue: string;
  onSelect: (value: string) => void;
  options: Option[];
  id?: string;
  className?: string;
  disabled?: boolean;
  ariaLabel?: string;
  compact?: boolean;
}

export const CustomSelect: React.FC<CustomSelectProps> = ({ selectedValue, onSelect, options, id, className, disabled, ariaLabel, compact = false }) => {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useClickOutside(ref, () => setOpen(false));
  const selected = options.find((o) => o.value === selectedValue);

  return (
    <div ref={ref} className={`relative ${className || ''}`}>
      <button
        type="button"
        id={id}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        className={`flex w-full items-center justify-between gap-2 rounded-lg border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-gray-800 dark:text-gray-200 focus:outline-none focus:ring-2 focus:ring-primary-500 disabled:opacity-50 ${
          compact ? 'px-2 py-1 text-xs' : 'px-3 py-2 text-sm'
        }`}
      >
        <span className="truncate">{selected?.label || selectedValue}</span>
        <DownIcon className={`${compact ? 'h-3.5 w-3.5' : 'h-4 w-4'} text-gray-400`} />
      </button>
      {open && (
        <div className="absolute z-30 mt-1 max-h-64 w-full overflow-y-auto rounded-lg border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-lg">
          {options.map((o) => (
            <button
              key={o.value}
              type="button"
              disabled={o.disabled}
              onClick={() => {
                onSelect(o.value);
                setOpen(false);
              }}
              className={`block w-full ${compact ? 'px-2 py-1.5 text-xs' : 'px-3 py-2 text-sm'} text-left hover:bg-gray-50 dark:hover:bg-slate-700 ${o.value === selectedValue ? 'bg-primary-50 text-primary-700 dark:bg-primary-900/30' : 'text-gray-700 dark:text-gray-300'} ${o.disabled ? 'opacity-50 cursor-not-allowed' : ''}`}
            >
              {o.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
