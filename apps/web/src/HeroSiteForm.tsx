// Home and GEO share one address validation and analytics path.

import { useId, useState, type FormEvent } from 'react';

import { Button } from './components';
import { submitFreeCheckSite } from './free-check-link';
import type { Language } from './i18n';
import type { PublicNavigationGuard } from './plan-actions';
import './styles/hero-site-form.css';

// The label, placeholder and note belong to the hero's copy; only the
// validation message is the form's own.
const INVALID_ADDRESS: Record<Language, string> = {
  en: 'Enter a public website address, like yoursite.com.',
  uk: 'Введіть адресу публічного сайту, наприклад yoursite.com.',
  ru: 'Введите адрес публичного сайта, например yoursite.com.',
};

export function HeroSiteForm(props: {
  language: Language;
  signedIn?: boolean;
  navigation?: PublicNavigationGuard;
  label: string;
  placeholder: string;
  submitLabel: string;
  /** The check and payment terms stay visible even after invalid input. */
  note: string;
  /** The normalised origin the visitor typed, or null when they left the field empty. */
  onStart: (site: string | null) => void;
}) {
  const [address, setAddress] = useState('');
  const [invalid, setInvalid] = useState(false);
  const inputId = useId();
  const hintId = useId();
  const errorId = useId();
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (props.navigation && !props.navigation.beginSite()) return;
    if (address.trim() === '') {
      props.onStart(null);
      return;
    }
    const normalized = submitFreeCheckSite(address, props.signedIn ?? false);
    if (!normalized.ok) {
      props.navigation?.release();
      setInvalid(true);
      return;
    }
    setInvalid(false);
    props.onStart(normalized.origin);
  };
  return (
    <form className="home__site-form" onSubmit={submit} noValidate>
      <label className="home__site-label" htmlFor={inputId}>
        {props.label}
      </label>
      <div className="home__site-row">
        <input
          id={inputId}
          className="control technical-input home__site-input"
          type="text"
          inputMode="url"
          autoComplete="url"
          spellCheck={false}
          placeholder={props.placeholder}
          value={address}
          disabled={props.navigation?.disabled}
          onChange={(event) => {
            setAddress(event.target.value);
            if (invalid) setInvalid(false);
          }}
          aria-invalid={invalid ? true : undefined}
          aria-describedby={invalid ? `${hintId} ${errorId}` : hintId}
        />
        <Button type="submit" variant="primary" disabled={props.navigation?.disabled}>
          {props.submitLabel}
        </Button>
      </div>
      {invalid ? (
        <p id={errorId} className="home__site-hint home__site-hint--error" role="alert">
          {INVALID_ADDRESS[props.language]}
        </p>
      ) : null}
      <p id={hintId} className="home__site-hint">
        {props.note}
      </p>
    </form>
  );
}
