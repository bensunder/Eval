import { type ReactNode, useState } from 'react';
import type { Span } from '../../backend/src/contracts';

export function Status({ ok, children }: { ok: boolean; children: ReactNode }) {
  return (
    <span className={ok ? 'status good' : 'status bad'}>
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d={ok ? 'M3 8.5 6.5 12 13 4.5' : 'M4 4l8 8M12 4l-8 8'} />
      </svg>
      {children}
    </span>
  );
}

export function ErrorNote({ message }: { message: string }) {
  return message ? (
    <p className="error" role="alert">
      {message}
    </p>
  ) : null;
}

export function Choice<T extends string>(props: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <label className="field">
      {props.label}
      <select value={props.value} onChange={(event) => props.onChange(event.target.value as T)}>
        {props.options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

const KIND: Record<Span['kind'], string> = {
  model: 'Model',
  retrieval: 'Search',
  tool: 'Tool',
  guardrail: 'Guardrail',
};

export function Trace({ spans }: { spans: Span[] }) {
  return (
    <ol className="trace">
      {spans.map((span, position) => (
        // Spans are an append-only log, so position is a stable identity.
        <li key={position} className={span.kind}>
          <span className="kind">{KIND[span.kind]}</span>
          <strong>{span.name}</strong>
          <p>{span.detail}</p>
        </li>
      ))}
    </ol>
  );
}

export function Code({ text, name, onDownload }: { text: string; name: string; onDownload: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <figure className="code">
      <figcaption>
        {name}
        <span>
          <button
            type="button"
            className="quiet"
            onClick={() => void navigator.clipboard?.writeText(text).then(() => setCopied(true))}
          >
            {copied ? 'Copied' : 'Copy'}
          </button>
          <button type="button" className="quiet" onClick={onDownload}>
            Download
          </button>
        </span>
      </figcaption>
      <pre>{text}</pre>
    </figure>
  );
}
