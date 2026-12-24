import { useId, type ReactNode } from 'react';

/** Related settings on one card, under a quiet title when they need one. */
export function SettingGroup({ title, setting, className, children }: {
  title?: string;
  /** The name the settings search finds the whole card by. */
  setting?: string;
  className?: string;
  children: ReactNode;
}) {
  const id = useId();
  return <section className={`settings-group${className ? ` ${className}` : ''}`} aria-labelledby={title ? id : undefined} data-setting={setting}>
    {title && <h3 id={id}>{title}</h3>}
    <div className="settings-card">{children}</div>
  </section>;
}

/** Label on the left and control on the right, on one line where the control fits. */
export function SettingRow({ label, description, setting, children }: {
  label: ReactNode;
  description?: ReactNode;
  /** The name the settings search finds this row by, when its label isn't that text. */
  setting?: string;
  children: ReactNode;
}) {
  return <div className="settings-row" data-setting={setting ?? (typeof label === 'string' ? label : undefined)}>
    <div className="settings-field-label"><strong>{label}</strong>{description ? <span>{description}</span> : null}</div>
    <div className="settings-row-control">{children}</div>
  </div>;
}
