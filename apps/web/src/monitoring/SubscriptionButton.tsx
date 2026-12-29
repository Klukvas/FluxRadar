// The shared button, plus the `id` and `aria-pressed` the subscription screen needs to
// put keyboard focus back on a control and to say which plan is chosen. The shared
// Button takes neither; it renders the same classes.

import type { ReactNode } from 'react';

export function SubscriptionButton(props: {
  readonly id?: string;
  readonly children: ReactNode;
  readonly onClick?: () => void;
  readonly type?: 'button' | 'submit';
  readonly variant?: 'default' | 'primary' | 'danger';
  readonly disabled?: boolean;
  readonly label?: string;
  readonly pressed?: boolean;
  readonly describedBy?: string;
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
      onClick={props.onClick}
    >
      {props.children}
    </button>
  );
}
