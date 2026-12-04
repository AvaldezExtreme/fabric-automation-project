import React, { useEffect, useRef, useState } from 'react';
import tokenService from '../services/tokenService.js';

// Fabric validation (backend fabricValidator.js, 29 checks) shown at the top
// of Review & Validate. Re-runs whenever the switches or settings change, so
// an edit below is re-checked right away. Errors block the download;
// warnings pass with a confirm (Claudio, 2026-12-02). onResult(result|null)
// lets the page gate its Continue buttons.

export const runFabricValidation = async (switches, settings) => {
  const response = await fetch('/api/validate/fabric', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': tokenService.getAuthHeader() },
    body: JSON.stringify({ switches: switches || [], settings: settings || {} })
  });
  if (!response.ok) {
    let msg = `HTTP ${response.status}`;
    try { msg = (await response.json()).error || msg; } catch { /* keep status */ }
    throw new Error(msg);
  }
  return (await response.json()).data;
};

const detailText = (d) => {
  if (d == null) return '';
  if (typeof d !== 'object') return String(d);
  return Object.entries(d).map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`).join(' · ');
};

const downloadReport = (results, districtName) => {
  const grouped = {};
  results.checks.forEach(c => { (grouped[c.category] = grouped[c.category] || []).push(c); });
  const icon = (t) => (t === 'pass' ? '✓' : t === 'error' ? '✕' : '⚠');
  const status = results.summary.errors > 0
    ? 'BLOCKED - fix the errors before downloading configurations'
    : results.summary.warnings > 0 ? 'Ready - warnings reviewed' : 'Ready';
  const lines = [
    'FACE - Fabric Auto Configuration Engine',
    'Validation Report',
    `District:  ${districtName || '-'}`,
    `Generated: ${new Date().toLocaleString()}`,
    '',
    `Checks: ${results.summary.total}   Passed: ${results.summary.passed}   Warnings: ${results.summary.warnings}   Errors: ${results.summary.errors}`,
    `Status: ${status}`,
    ''
  ];
  Object.entries(grouped).forEach(([cat, checks]) => {
    lines.push(cat, '-'.repeat(cat.length));
    checks.forEach(c => {
      lines.push(`${icon(c.type)} ${c.check}`, `   ${c.message}`);
      (c.details || []).forEach(d => lines.push(`     - ${detailText(d)}`));
    });
    lines.push('');
  });
  const blob = new Blob([lines.join('\n')], { type: 'text/plain' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `FACE-Validation-${(districtName || 'District').replace(/[^A-Za-z0-9-_]+/g, '')}-${new Date().toISOString().split('T')[0]}.txt`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
};

export default function ValidationPanel({ switches, settings, districtName, onResult }) {
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const seq = useRef(0);

  const run = async () => {
    const mine = ++seq.current;
    setLoading(true);
    setError(null);
    try {
      const r = await runFabricValidation(switches, settings);
      if (mine !== seq.current) return;
      setResult(r);
      if (onResult) onResult(r);
    } catch (e) {
      if (mine !== seq.current) return;
      setError(e.message || 'Validation failed');
      setResult(null);
      if (onResult) onResult(null);
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  };

  // Re-check (debounced) whenever an edit changes the data
  useEffect(() => {
    const t = setTimeout(run, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [switches, settings]);

  if (error) {
    return (
      <div className="vp">
        <div className="vp-body">
          <div className="vp-issue err">
            <span className="vp-issue-icon">!</span>
            <div><strong>Validation couldn't run</strong><p>{error}</p></div>
            <button type="button" className="flow-link" onClick={run}>Try again</button>
          </div>
        </div>
      </div>
    );
  }
  if (!result) return <div className="vp"><div className="vp-loading">Checking subnets, VLANs, I-SIDs and fabric settings…</div></div>;

  const { summary, checks } = result;
  const errors = checks.filter(c => c.type === 'error');
  const warnings = checks.filter(c => c.type === 'warning');
  const passed = checks.filter(c => c.type === 'pass');
  const tone = errors.length ? 'err' : warnings.length ? 'warn' : 'ok';
  const pct = summary.total ? Math.round((summary.passed / summary.total) * 100) : 0;
  const headline = errors.length
    ? `${errors.length} error${errors.length === 1 ? '' : 's'} block the download`
    : warnings.length
      ? `Ready, with ${warnings.length} warning${warnings.length === 1 ? '' : 's'} to review`
      : 'Ready to download';
  const sub = errors.length
    ? 'Fix them below (click a switch, then Edit) or go back to Design. The download unlocks as soon as they are gone.'
    : warnings.length
      ? 'Warnings don\'t stop you - you\'ll be asked to confirm before moving on. Make sure each one is intentional.'
      : `All ${summary.total} checks passed: subnets, VLANs, I-SIDs, fabric and DHCP settings look right.`;

  return (
    <div className="vp" aria-live="polite">
      <div className={`vp-hero ${tone}`}>
        <div className="vp-ring" style={{ '--p': pct }}>
          <div className="vp-ring-inner"><b>{summary.passed}/{summary.total}</b><span>passed</span></div>
        </div>
        <div className="vp-status">
          <div className="vp-eyebrow">Fabric validation{loading ? ' · re-checking…' : ''}</div>
          <h3>{headline}</h3>
          <p>{sub}</p>
        </div>
        <div className="vp-counts">
          <div className="vp-count ok"><b>{summary.passed}</b><span>Passed</span></div>
          <div className="vp-count warn"><b>{summary.warnings}</b><span>Warnings</span></div>
          <div className="vp-count err"><b>{summary.errors}</b><span>Errors</span></div>
        </div>
      </div>
      <div className="vp-body">
        {[...errors, ...warnings].map((c, i) => (
          <div key={`${c.check}-${i}`} className={`vp-issue ${c.type === 'error' ? 'err' : ''}`}>
            <span className="vp-issue-icon">{c.type === 'error' ? '✕' : '!'}</span>
            <div>
              <strong>{c.check}</strong>
              <p>{c.message}</p>
              {c.details && c.details.length > 0 && (
                <details>
                  <summary>{c.details.length} detail{c.details.length === 1 ? '' : 's'}</summary>
                  <ul>{c.details.slice(0, 50).map((d, j) => <li key={j}>{detailText(d)}</li>)}</ul>
                </details>
              )}
            </div>
            <small>{c.category}</small>
          </div>
        ))}
        {passed.length > 0 && (
          <details className="vp-passed" open={!errors.length && !warnings.length ? false : undefined}>
            <summary>{errors.length || warnings.length ? `${passed.length} checks passed` : `Show all ${passed.length} passed checks`}</summary>
            <ul className="vp-passed-list">
              {passed.map((c, i) => <li key={i}><b>{c.check}</b> - {c.message}</li>)}
            </ul>
          </details>
        )}
        <div className="vp-actions">
          <button type="button" className="flow-link" onClick={run} disabled={loading}>Run again</button>
          <button type="button" className="flow-link" onClick={() => downloadReport(result, districtName)}>Download report (.txt)</button>
        </div>
      </div>
    </div>
  );
}
