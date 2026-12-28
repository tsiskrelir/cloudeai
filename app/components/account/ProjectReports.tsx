'use client';
// Project reports: executive (client) and detailed technical reports from the
// data saved in this project, as PDF (printed on the server), a printable
// page, HTML file, JSON, and the issues with every URL as CSV.
import React, { useState } from 'react';
import { btn } from '../shell/Brand';
import { card } from '../crawl/ui';

export function ProjectReports({ projectId, domain, hasCrawl }: { projectId: string; domain: string; hasCrawl: boolean }) {
  const [mode, setMode] = useState<'executive' | 'technical'>('executive');
  const base = `/api/projects/${projectId}/report?mode=${mode}`;
  const day = new Date().toISOString().slice(0, 10);
  return (
    <div className={`${card} p-4`}>
      <fieldset className="m-0 p-0 border-0 flex flex-wrap gap-4 text-[15px]">
        <legend className="sr-only">Report</legend>
        <label className="inline-flex items-center gap-2"><input type="radio" name="report-mode" checked={mode === 'executive'} onChange={() => setMode('executive')} /> Executive report (for clients and managers)</label>
        <label className="inline-flex items-center gap-2"><input type="radio" name="report-mode" checked={mode === 'technical'} onChange={() => setMode('technical')} /> Detailed technical audit</label>
      </fieldset>
      <div className="mt-3 flex flex-wrap gap-2">
        <a className={btn.primary} href={`${base}&format=pdf`} download>Download PDF</a>
        <a className={btn.secondary} href={`${base}&format=html&inline=1`} target="_blank" rel="noopener">Open printable report</a>
        <a className={btn.secondary} href={`${base}&format=html`} download>Download HTML</a>
        <a className={btn.secondary} href={`${base}&format=json`} download>Download JSON</a>
        <a className={btn.secondary} href={`${base}&format=issues-csv`} download>Issues with all URLs (CSV)</a>
      </div>
      <p className="mt-3 mb-0 text-[13px] text-ink-muted">
        Files are named “{domain} – SEO Report – {day}”. The PDF is the printable report with page numbers; building it takes a few seconds. Reports are built from the data saved in this project (latest crawl, imports, snapshots and observations) and request nothing from any provider.
        {!hasCrawl && ' No crawl is saved yet, so the technical sections are empty.'} Reports contain private data from connected accounts: they open only for members of this workspace and are never shared publicly.
      </p>
    </div>
  );
}
