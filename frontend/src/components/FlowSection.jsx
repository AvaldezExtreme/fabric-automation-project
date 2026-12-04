import React from 'react';

// Collapsible section card for the Design step (styles/Flow.css).
// icon: an official Extreme icon under /icons; summary: one line describing
// the current values so a collapsed section still says what it holds.
export default function FlowSection({ id, icon, title, summary, pill, pillTone, open, onToggle, children }) {
  return (
    <section id={`sec-${id}`} className={`flow-section${open ? ' open' : ''}`}>
      <button type="button" className="flow-section-head" aria-expanded={open} aria-controls={`sec-${id}-body`} onClick={() => onToggle(id)}>
        <span className="flow-icon"><img src={`/icons/${icon}.svg`} alt="" /></span>
        <span style={{ minWidth: 0 }}>
          <span className="flow-title">{title}</span>
          {summary && <span className="flow-summary">{summary}</span>}
        </span>
        {pill ? <span className={`flow-pill ${pillTone || ''}`}>{pill}</span> : <span />}
        <svg className="flow-chevron" viewBox="0 0 20 20" fill="none" aria-hidden="true">
          <path d="M5 7.5l5 5 5-5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open && <div id={`sec-${id}-body`} className="flow-section-body">{children}</div>}
    </section>
  );
}
