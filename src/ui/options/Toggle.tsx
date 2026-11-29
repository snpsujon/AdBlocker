import { useId, type ReactNode } from 'react';

interface Props {
  label: string;
  description?: ReactNode;
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}

/** A labelled on/off switch row. */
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
        className="tswitch"
        disabled={disabled}
        onClick={() => onChange(!checked)}
      >
        <span className="tswitch-knob" />
      </button>
    </div>
  );
}
