// The shared button, plus the `id` the question screen needs to put keyboard focus
// back on it. The shared Button takes no id and no aria-pressed, and is not this
// screen's to change; it renders the same classes.

import type { ReactNode } from 'react';

export function QuestionButton(props: {
  readonly id?: string;
  readonly children: ReactNode;
  readonly onClick?: () => void;
  readonly type?: 'button' | 'submit';
  readonly variant?: 'default' | 'primary';
  readonly disabled?: boolean;
  readonly label?: string;
  readonly pressed?: boolean;
  readonly describedBy?: string;
  readonly expanded?: boolean;
  readonly controls?: string;
}) {
  return (
    <button
      id={props.id}
      className={`button button--${props.variant ?? 'default'}`}
      type={props.type ?? 'button'}
      disabled={props.disabled}
      aria-label={props.label}
      aria-pressed={props.pressed}
      aria-describedby={props.describedBy}
      aria-expanded={props.expanded}
      aria-controls={props.controls}
      onClick={props.onClick}
    >
      {props.children}
    </button>
  );
}
