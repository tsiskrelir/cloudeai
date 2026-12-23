import React from 'react';
import { Document, Page, View, Text, Image, StyleSheet, Font } from '@react-pdf/renderer';
import type { AuditResult } from './types';
import { buildReportModel, SEVERITY_ORDER, type ReportIssue, type ReportMetric } from '@/lib/report/model';

// Noto Sans in subsets (public/fonts, SIL Open Font License). react-pdf falls
// back from one family to the next per character, so Latin, Cyrillic
// (Russian, Ukrainian) and Georgian text from the audited page all print.
const FAMILIES = [
  ['NotoLatin', 'noto-sans-latin'],
  ['NotoLatinExt', 'noto-sans-latin-ext'],
  ['NotoCyrillic', 'noto-sans-cyrillic'],
  ['NotoGeorgian', 'noto-sans-georgian-georgian'],
] as const;
const FONT = FAMILIES.map(([f]) => f);
let registered = false;

/** Call once in the browser before rendering; fonts load from this site. */
export function registerPdfFonts(origin: string) {
  if (registered) return;
  for (const [family, file] of FAMILIES) {
    Font.register({ family, fonts: [400, 700].map((w) => ({ src: `${origin}/fonts/${file}-${w}-normal.woff`, fontWeight: w })) });
  }
  // URLs and other long strings wrap instead of running off the page.
  Font.registerHyphenationCallback((word) => (word.length > 24 ? word.match(/.{1,12}/g) ?? [word] : [word]));
  registered = true;
}

const NAVY = '#11225c';
const C = { good: '#047857', warn: '#b45309', bad: '#b91c1c', muted: '#6b7280', line: '#e5e7eb' };
const SEV = { critical: '#dc2626', high: '#ea580c', medium: '#ca8a04', low: '#2563eb' } as const;
const scoreColor = (n: number) => (n >= 90 ? '#059669' : n >= 70 ? '#65a30d' : n >= 50 ? '#d97706' : '#dc2626');
const ratingColor = (r?: ReportMetric['rating']) => (r === 'good' ? C.good : r === 'needs-improvement' ? C.warn : r === 'poor' ? C.bad : '#111827');

const s = StyleSheet.create({
  page: { paddingTop: 36, paddingBottom: 48, paddingHorizontal: 40, fontFamily: FONT as unknown as string, fontSize: 9.5, color: '#1f2937', lineHeight: 1.35 },
  header: { backgroundColor: NAVY, marginHorizontal: -40, marginTop: -36, paddingVertical: 22, paddingHorizontal: 40, marginBottom: 18 },
  h1: { color: '#fff', fontSize: 19, lineHeight: 1.25, fontWeight: 700, marginBottom: 4 },
  headSub: { color: '#cbd5e1', fontSize: 8.5 },
  h2: { fontSize: 12.5, lineHeight: 1.3, fontWeight: 700, color: NAVY, marginTop: 14, marginBottom: 7, paddingBottom: 3, borderBottomWidth: 1, borderBottomColor: C.line },
  h3: { fontSize: 10.5, lineHeight: 1.3, fontWeight: 700, marginTop: 8, marginBottom: 4 },
  row: { flexDirection: 'row' },
  tile: { flex: 1, borderWidth: 1, borderColor: C.line, borderRadius: 6, padding: 10, marginRight: 8 },
  big: { fontSize: 28, lineHeight: 1.2, fontWeight: 700 },
  muted: { color: C.muted },
  small: { fontSize: 8.5 },
  barRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 5 },
  barLabel: { width: 170 },
  track: { flex: 1, height: 6, backgroundColor: '#e5e7eb', borderRadius: 3, marginHorizontal: 8 },
  issue: { borderWidth: 1, borderColor: C.line, borderLeftWidth: 3, borderRadius: 4, padding: 7, marginBottom: 6 },
  badge: { color: '#fff', fontSize: 7, fontWeight: 700, paddingHorizontal: 4, paddingVertical: 1, borderRadius: 2, marginRight: 6 },
  kvRow: { flexDirection: 'row', paddingVertical: 3, borderBottomWidth: 1, borderBottomColor: '#f3f4f6' },
  kvKey: { width: '38%', color: C.muted, paddingRight: 6 },
  kvVal: { flex: 1 },
  footer: { position: 'absolute', bottom: 18, left: 40, right: 40, flexDirection: 'row', justifyContent: 'space-between', borderTopWidth: 1, borderTopColor: C.line, paddingTop: 5, fontSize: 7.5, color: '#9ca3af' },
});

const Footer = ({ url }: { url: string }) => (
  <View style={s.footer} fixed>
    <Text>SEO audit · {url.length > 70 ? `${url.slice(0, 70)}…` : url}</Text>
    <Text render={({ pageNumber, totalPages }) => `${pageNumber} / ${totalPages}`} />
  </View>
);

const KV = ({ rows }: { rows: ReportMetric[] }) => (
  <View>
    {rows.map((m, i) => (
      <View key={i} style={s.kvRow} wrap={false}>
        <Text style={s.kvKey}>{m.label}</Text>
        <Text style={[s.kvVal, { color: ratingColor(m.rating) }]}>{m.value}</Text>
      </View>
    ))}
  </View>
);

const Issue = ({ i }: { i: ReportIssue }) => (
  <View style={[s.issue, { borderLeftColor: SEV[i.severity] }]} wrap={false}>
    <View style={[s.row, { alignItems: 'center', marginBottom: 2 }]}>
      <Text style={[s.badge, { backgroundColor: SEV[i.severity] }]}>{i.severity.toUpperCase()}</Text>
      <Text style={{ fontWeight: 700, flex: 1 }}>{i.title}</Text>
      <Text style={[s.muted, s.small]}>{i.area}</Text>
    </View>
    {i.location ? <Text style={[s.muted, s.small]}>{i.location}</Text> : null}
    {i.current ? <Text style={s.small}><Text style={s.muted}>Found: </Text>{i.current.length > 300 ? `${i.current.slice(0, 300)}…` : i.current}</Text> : null}
    <Text style={s.small}><Text style={s.muted}>Fix: </Text>{i.fix}</Text>
  </View>
);

export const PdfReport = ({ result }: { result: AuditResult }) => {
  const m = buildReportModel(result);
  const pt = m.pageType;
  const ps = m.pageSpeed;
  const rd = m.rendered;
  const ai = m.aiStyle;
  const cov = m.coverage;
  const shot = rd && !('error' in rd) && rd.screenshot && /^data:image\/(jpeg|png);base64,/.test(rd.screenshot) ? rd.screenshot : null;

  return (
    <Document title={`SEO audit: ${m.url}`} author="SEO Audit Tool" language="en">
      <Page size="A4" style={s.page}>
        <View style={s.header}>
          <Text style={s.h1}>SEO audit report</Text>
          <Text style={s.headSub}>{m.url}</Text>
          <Text style={s.headSub}>{m.date} · audit v{m.version} · {m.source}</Text>
        </View>

        <View style={s.row}>
          <View style={s.tile}>
            <Text style={[s.muted, s.small]}>SEO score</Text>
            <Text style={[s.big, { color: scoreColor(m.score) }]}>{m.score}</Text>
            <Text>{m.scoreLabel}</Text>
          </View>
          <View style={s.tile}>
            <Text style={[s.muted, s.small]}>Weighted for {pt ? pt.label.toLowerCase() : 'this page'}</Text>
            <Text style={[s.big, { color: scoreColor(m.profileScore) }]}>{m.profileScore}</Text>
            <Text style={[s.muted, s.small]}>Areas weighted by page type</Text>
          </View>
          <View style={[s.tile, { marginRight: 0 }]}>
            <Text style={[s.muted, s.small]}>Scored issues</Text>
            {SEVERITY_ORDER.map((sev) => (
              <View key={sev} style={[s.row, { justifyContent: 'space-between' }]}>
                <Text style={{ color: SEV[sev] }}>{sev[0].toUpperCase() + sev.slice(1)}</Text>
                <Text style={{ fontWeight: 700 }}>{m.severityCounts[sev]}</Text>
              </View>
            ))}
          </View>
        </View>
        <Text style={[s.small, s.muted, { marginTop: 6 }]}>
          Checks: {cov.counts.passed} passed, {cov.counts.failed} failed, {cov.counts.warning} warnings, {cov.counts.inconclusive ? `${cov.counts.inconclusive} inconclusive, ` : ''}{cov.counts['not-tested']} not tested, {cov.counts['not-applicable']} not applicable. Verification coverage: {cov.assessment.percent == null ? 'unavailable' : cov.assessment.percent + '%'}{cov.assessment.provisional ? ' (provisional score)' : ''}. {m.scoreRules}
        </Text>

        {m.priorities.length > 0 && <Text style={s.h2}>Fix first</Text>}
        {m.priorities.map((i, k) => <Issue key={k} i={i} />)}

        <Text style={s.h2} minPresenceAhead={120}>Scores by area</Text>
        {m.categories.filter((c) => c.applicable).map((c) => (
          <View key={c.id} style={s.barRow} wrap={false}>
            <Text style={s.barLabel}>{c.label}<Text style={[s.muted, s.small]}>  {['', 'minor', 'normal', 'major'][c.weight]}</Text></Text>
            <View style={s.track}><View style={{ width: `${c.score}%`, height: 6, borderRadius: 3, backgroundColor: scoreColor(c.score) }} /></View>
            <Text style={{ width: 24, textAlign: 'right', fontWeight: 700, color: scoreColor(c.score) }}>{c.score}</Text>
          </View>
        ))}

        {pt && (
          <View wrap={false}>
            <Text style={s.h2}>Page type: {pt.label}</Text>
            <Text style={[s.small, s.muted]}>Detection {pt.confidence}{pt.evidence.length ? `: ${pt.evidence.join(', ')}` : ''}</Text>
            <Text style={{ marginVertical: 3 }}>{pt.focus}</Text>
            {pt.expectations.map((e, k) => (
              <Text key={k} style={{ color: e.met === true ? C.good : e.met === false ? C.warn : C.muted }}>
                {e.met === true ? 'Yes' : e.met === false ? 'Missing' : 'Unclear'} · {e.label}{e.detail ? ` (${e.detail})` : ''}
              </Text>
            ))}
          </View>
        )}
        {m.siteProfiles.length > 0 && (
          <View wrap={false}>
            <Text style={s.h2}>Site profile</Text>
            <Text style={[s.small, s.muted]}>Considerations for this kind of site. Suggestions only; they do not change any score.</Text>
            {m.siteProfiles.map((p, k) => (
              <View key={k} style={{ marginTop: 4 }}>
                <Text style={{ fontWeight: 700 }}>{p.label} ({p.reason})</Text>
                {p.considerations.map((c, j) => <Text key={j}>• {c}</Text>)}
              </View>
            ))}
          </View>
        )}
        <Footer url={m.url} />
      </Page>

      {(m.issuesByArea.length > 0 || m.recommendations.length > 0) && (
        <Page size="A4" style={s.page}>
          {m.issuesByArea.length > 0 && <Text style={[s.h2, { marginTop: 0 }]}>All issues by area</Text>}
          {m.issuesByArea.map((g) => (
            <View key={g.area}>
              <Text style={s.h3} minPresenceAhead={60}>{g.area}{g.score != null ? `  ${g.score}` : ''}</Text>
              {g.issues.map((i, k) => <Issue key={k} i={i} />)}
            </View>
          ))}
          {m.recommendations.length > 0 && <Text style={s.h2} minPresenceAhead={60}>Warnings and recommendations</Text>}
          {m.recommendations.map((i, k) => <Issue key={`r${k}`} i={i} />)}
          <Footer url={m.url} />
        </Page>
      )}

      <Page size="A4" style={s.page}>
        <Text style={[s.h2, { marginTop: 0 }]}>Core Web Vitals</Text>
        {!ps ? <Text style={s.muted}>Not tested with this report.</Text>
          : 'error' in ps ? <Text style={{ color: C.warn }}>{ps.error}</Text>
          : (
            <View>
              <Text>{ps.verdict} <Text style={s.muted}>({ps.strategy}, tested {ps.testedAt})</Text></Text>
              {ps.field.length > 0 && <Text style={s.h3}>Real users</Text>}
              {ps.field.length > 0 && <KV rows={ps.field} />}
              <Text style={s.h3}>Lab (Lighthouse)</Text>
              <KV rows={[...ps.lab, ...ps.categories]} />
              {ps.opportunities.length > 0 && <Text style={s.h3}>Biggest improvements</Text>}
              {ps.opportunities.map((o, k) => <Text key={k}>· {o}</Text>)}
            </View>
          )}

        <Text style={s.h2} minPresenceAhead={100}>Rendered page (JavaScript and mobile)</Text>
        {!rd ? <Text style={s.muted}>Not rendered with this report.</Text>
          : 'error' in rd ? <Text style={{ color: C.warn }}>{rd.error}</Text>
          : (
            <View style={s.row}>
              <View style={{ flex: 1, paddingRight: shot ? 12 : 0 }}>
                <Text>{rd.summary}</Text>
                {rd.differences.map((d, k) => (
                  <View key={k} style={[s.issue, { borderLeftColor: d.impact === 'high' ? C.bad : d.impact === 'medium' ? C.warn : C.line, marginTop: 5 }]} wrap={false}>
                    <Text style={{ fontWeight: 700 }}>{d.label} <Text style={[s.muted, s.small]}>{d.impact} impact</Text></Text>
                    <Text style={s.small}><Text style={s.muted}>Server HTML: </Text>{d.raw}</Text>
                    <Text style={s.small}><Text style={s.muted}>After JavaScript: </Text>{d.rendered}</Text>
                    <Text style={s.small}>{d.note}</Text>
                  </View>
                ))}
                {rd.differences.length === 0 && <Text style={{ color: C.good, marginTop: 4 }}>The server HTML already holds the title, meta tags, headings, text and links.</Text>}
                <Text style={s.h3}>Mobile layout</Text>
                <KV rows={rd.mobile} />
              </View>
              {/* eslint-disable-next-line jsx-a11y/alt-text */}
              {shot && <Image src={shot} style={{ width: 120, borderWidth: 1, borderColor: C.line, borderRadius: 6 }} />}
            </View>
          )}

        <View style={s.row} wrap={false}>
          <View style={{ flex: 1, paddingRight: 12 }}>
            <Text style={s.h2}>Key facts</Text>
            <KV rows={m.keyFacts} />
          </View>
          {m.canonical.length > 0 && (
            <View style={{ flex: 1 }}>
              <Text style={s.h2}>Canonical</Text>
              <KV rows={m.canonical} />
            </View>
          )}
        </View>

        {ai && (
          <View wrap={false}>
            <Text style={s.h2}>AI-style signals{'reason' in ai ? '' : `: ${ai.score}/100 (${ai.level})`}</Text>
            {'reason' in ai ? <Text style={s.muted}>{ai.reason}</Text> : (
              <View>
                <Text style={[s.small, s.muted]}>An estimate of writing style from five signals, {ai.confidence} confidence. Not proof of authorship and not scored.</Text>
                <KV rows={ai.signals.map((x) => ({ label: x.label, value: `${x.measured} (${x.strength}/100)` }))} />
                {ai.phrases.length > 0 && <Text style={s.small}><Text style={s.muted}>Stock phrases: </Text>{ai.phrases.join(', ')}</Text>}
              </View>
            )}
          </View>
        )}

        {(cov.failed.length > 0 || cov.warnings.length > 0 || cov.notTested.length > 0) && <Text style={s.h2} minPresenceAhead={60}>Verification coverage</Text>}
        {([['Failed', cov.failed, C.bad], ['Warnings', cov.warnings, C.warn], ['Not tested', cov.notTested, C.muted]] as const).map(([title, list, color]) => list.length > 0 && (
          <View key={title}>
            <Text style={[s.h3, { color }]}>{title} ({list.length})</Text>
            {list.map((c) => <Text key={c.id} style={[s.small, { marginBottom: 2 }]}><Text style={{ fontWeight: 700 }}>{c.label}: </Text>{c.evidence}</Text>)}
          </View>
        ))}
        <Footer url={m.url} />
      </Page>
    </Document>
  );
};
