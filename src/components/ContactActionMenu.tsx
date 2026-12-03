import { useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';

export function ContactActionMenu({
  label,
  primary,
  disabled,
  actions,
}: {
  label: string;
  primary?: boolean;
  disabled?: boolean;
  actions: { label: string; run: () => void; disabled?: boolean }[];
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    function dismiss(event: Event) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('focusin', dismiss);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('focusin', dismiss);
    };
  }, [open]);

  return (
    <div
      className="contact-action-menu"
      ref={root}
      onKeyDown={(event) => {
        if (open && event.key === 'Escape') {
          event.preventDefault();
          setOpen(false);
          trigger.current?.focus();
        }
      }}
    >
      <button
        ref={trigger}
        type="button"
        className={primary ? 'btn primary' : 'btn secondary'}
        disabled={disabled}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {label}
        <ChevronDown size={16} />
      </button>
      {open && (
        <div className="contact-action-options" role="group" aria-label={label}>
          {actions.map((action) => (
            <button
              type="button"
              key={action.label}
              disabled={action.disabled}
              onClick={() => {
                setOpen(false);
                trigger.current?.focus();
                action.run();
              }}
            >
              {action.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
