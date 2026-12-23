// A block of the subscription screen with a real heading, so a screen reader can
// jump between blocks. The heading takes focus when an action ends on its block.

import type { ReactNode } from 'react';

export function SubscriptionPanel(props: {
  readonly title?: string;
  readonly headingId?: string;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const className = props.className === undefined ? 'panel' : `panel ${props.className}`;
  if (props.title === undefined) return <div className={className}>{props.children}</div>;
  return (
    <section className={className} aria-labelledby={props.headingId}>
      <h3 id={props.headingId} tabIndex={-1} className="panel__label subscription-panel__title">
        {props.title}
      </h3>
      {props.children}
    </section>
  );
}
