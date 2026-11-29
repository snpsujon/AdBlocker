import { useId, type ReactNode } from 'react';

interface Props {
  label: string;
  description?: ReactNode;
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}

/**
 * A labelled on/off switch row. While disabled (a save is in flight) the switch stays focusable
 * (aria-disabled, clicks ignored) so keyboard users don't lose their place (T9).
 */
export function Toggle({ label, description, checked, disabled, onChange }: Props) {
  const id = useId();
  return (
    <div className="toggle-row">
      <div className="toggle-text">
        <span id={id} className="toggle-label">{label}</span>
        {description ? <span className="toggle-desc">{description}</span> : null}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={id}
        aria-disabled={disabled ? true : undefined}
        className="tswitch"
        onClick={() => {
          if (disabled) return;
          onChange(!checked);
        }}
      >
        <span className="tswitch-knob" />
      </button>
    </div>
  );
}
