import type { ReactNode } from 'react';

type FormFieldProps = {
  label: string;
  htmlFor: string;
  optional?: boolean;
  hint?: string;
  children: ReactNode;
};

export function FormField({ label, htmlFor, optional = false, hint, children }: FormFieldProps) {
  return (
    <div className="form-field">
      <label className="form-field-label" htmlFor={htmlFor}>
        {label}
        {optional ? <span className="form-field-optional"> (optional)</span> : null}
      </label>
      {children}
      {hint ? <small className="form-field-hint">{hint}</small> : null}
    </div>
  );
}
