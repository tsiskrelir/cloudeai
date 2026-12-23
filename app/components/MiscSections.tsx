'use client';

import React from 'react';
import { Icons } from './Icons';
import { COLORS, safeHref } from './constants';
import { Section, CheckBadge } from './Section';
import { SocialSignalsBlock, TechStackBlock } from './TechSocial';
import { DonutChart } from './charts';
import { IndexStatus } from './IndexStatus';
import { WebmasterPage } from './WebmasterIndex';
import type { AuditResult } from './types';

interface SectionProps {
  results: AuditResult;
  expanded: Record<string, boolean>;
  setExpanded: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
}

/* ─── DOM Analysis ───────────────────────────────────────────────────── */
export const DomSection = ({ results, expanded, setExpanded }: SectionProps) => {
  if (!results.dom) return null;
  return (
    <Section title="DOM Analysis" icon={Icons.DOM} id="dom" expanded={expanded} setExpanded={setExpanded}>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mt-4">
        <div className="p-4 bg-gray-50 rounded-lg text-center">
          <div className={`text-2xl font-bold ${results.dom.totalElements > 1500 ? 'text-red-600' : 'text-gray-800'}`}>{results.dom.totalElements.toLocaleString()}</div>
          <div className="text-sm text-gray-500">Elements</div>
        </div>
        <div className="p-4 bg-gray-50 rounded-lg text-center">
          <div className={`text-2xl font-bold ${results.dom.maxDepth > 32 ? 'text-red-600' : 'text-gray-800'}`}>{results.dom.maxDepth}</div>
          <div className="text-sm text-gray-500">Max Depth</div>
        </div>
        <div className="p-4 bg-gray-50 rounded-lg text-center">
          <div className="text-2xl font-bold text-gray-800">{results.dom.averageDepth}</div>
          <div className="text-sm text-gray-500">Avg Depth</div>
        </div>
        <div className="p-4 bg-gray-50 rounded-lg text-center">
          <div className={`text-2xl font-bold ${results.dom.duplicateIds.length > 0 ? 'text-red-600' : 'text-green-600'}`}>{results.dom.duplicateIds.length}</div>
          <div className="text-sm text-gray-500">Duplicate IDs</div>
        </div>
      </div>
      {results.dom.deprecatedElements.length > 0 && (
        <div className="mt-4 p-3 bg-yellow-50 rounded-lg">
          <div className="text-sm font-medium text-yellow-800">Deprecated elements: {results.dom.deprecatedElements.join(', ')}</div>
        </div>
      )}
    </Section>
  );
};

/* ─── Accessibility ──────────────────────────────────────────────────── */
export const AccessibilitySection = ({ results, expanded, setExpanded }: SectionProps) => (
  <Section title="Accessibility (A11y)" icon={Icons.Eye} id="accessibility" expanded={expanded} setExpanded={setExpanded}>
    <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mt-4">
      <div className={`p-4 rounded-lg text-center ${results.accessibility.buttonsWithoutLabel === 0 ? 'bg-green-50' : 'bg-red-50'}`}>
        <div className={`text-2xl font-bold ${results.accessibility.buttonsWithoutLabel === 0 ? 'text-green-700' : 'text-red-700'}`}>{results.accessibility.buttonsWithoutLabel}</div>
        <div className="text-sm text-gray-600">Buttons w/o label</div>
      </div>
      <div className={`p-4 rounded-lg text-center ${results.accessibility.inputsWithoutLabel === 0 ? 'bg-green-50' : 'bg-red-50'}`}>
        <div className={`text-2xl font-bold ${results.accessibility.inputsWithoutLabel === 0 ? 'text-green-700' : 'text-red-700'}`}>{results.accessibility.inputsWithoutLabel}</div>
        <div className="text-sm text-gray-600">Inputs w/o label</div>
      </div>
      <div className={`p-4 rounded-lg text-center ${results.accessibility.linksWithoutText === 0 ? 'bg-green-50' : 'bg-red-50'}`}>
        <div className={`text-2xl font-bold ${results.accessibility.linksWithoutText === 0 ? 'text-green-700' : 'text-red-700'}`}>{results.accessibility.linksWithoutText}</div>
        <div className="text-sm text-gray-600">Links w/o text</div>
      </div>
      <div className="p-4 bg-blue-50 rounded-lg text-center">
        <div className="text-2xl font-bold text-blue-700">{results.accessibility.aria?.ariaLabels || 0}</div>
        <div className="text-sm text-gray-600">ARIA Labels</div>
      </div>
    </div>
    {results.accessibility.aria?.missingLandmarks && results.accessibility.aria.missingLandmarks.length > 0 && (
      <div className="mt-4 p-3 bg-yellow-50 rounded-lg">
        <div className="text-sm font-medium text-yellow-800">Missing Landmarks: {results.accessibility.aria.missingLandmarks.join(', ')}</div>
      </div>
    )}

    {/* Contrast Issues */}
    {results.accessibility.colorContrastIssues > 0 && (
      <div className="mt-4 p-4 bg-red-50 rounded-lg border border-red-200">
        <div className="flex items-center gap-2 mb-3">
          <Icons.Alert />
          <span className="font-semibold text-red-800">Contrast Issues (WCAG AA: 4.5:1)</span>
          <span className="px-2 py-0.5 bg-red-200 text-red-800 rounded-full text-xs">{results.accessibility.colorContrastIssues} issues</span>
        </div>

        {results.accessibility.contrastIssuesList && results.accessibility.contrastIssuesList.length > 0 ? (
          <div className="space-y-3">
            <div className="text-sm text-red-700 font-medium">Sections with low contrast:</div>
            {results.accessibility.contrastIssuesList.map((category, i) => (
              <div key={i} className="bg-white/50 rounded-lg p-3">
                <div className="flex items-center justify-between mb-2">
                  <span className="font-medium text-gray-800">{category.type}</span>
                  <span className="text-sm text-red-600">{category.count} issues</span>
                </div>
                {category.details && category.details.slice(0, 5).map((detail, j) => (
                  <div key={j} className="mt-2 p-2 bg-gray-50 rounded border-l-2 border-red-400">
                    <div className="flex items-center gap-3 mb-2">
                      <div className="flex items-center gap-1">
                        <span className="text-xs text-gray-500">FG:</span>
                        <div className="w-5 h-5 rounded border border-gray-300" style={{ backgroundColor: detail.foreground }} title={detail.foreground} />
                        <code className="text-xs bg-gray-100 px-1 rounded">{detail.foreground}</code>
                      </div>
                      <div className="flex items-center gap-1">
                        <span className="text-xs text-gray-500">BG:</span>
                        <div className="w-5 h-5 rounded border border-gray-300" style={{ backgroundColor: detail.background }} title={detail.background} />
                        <code className="text-xs bg-gray-100 px-1 rounded">{detail.background}</code>
                      </div>
                      <div className="flex items-center gap-1">
                        <span className="text-xs text-gray-500">Ratio:</span>
                        <span className={`font-mono text-sm font-bold ${detail.ratio >= 4.5 ? 'text-green-600' : detail.ratio >= 3 ? 'text-yellow-600' : 'text-red-600'}`}>
                          {detail.ratio.toFixed(2)}:1
                        </span>
                      </div>
                    </div>
                    {detail.element && (
                      <code className="block text-xs bg-gray-800 text-green-400 p-2 rounded overflow-x-auto whitespace-pre">
                        {detail.element}
                      </code>
                    )}
                    {detail.css && (
                      <div className="mt-1 text-xs text-gray-600">
                        <span className="font-medium">CSS: </span>
                        <code className="bg-gray-100 px-1 rounded">{detail.css}</code>
                      </div>
                    )}
                    <div className="mt-2 flex gap-2">
                      <span className={`px-2 py-0.5 rounded text-xs ${detail.wcagAA ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>
                        WCAG AA: {detail.wcagAA ? '✓ Pass' : '✗ Failed'}
                      </span>
                      <span className={`px-2 py-0.5 rounded text-xs ${detail.wcagAAA ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>
                        WCAG AAA: {detail.wcagAAA ? '✓ Pass' : '✗ Failed'}
                      </span>
                    </div>
                  </div>
                ))}
                {category.details && category.details.length > 5 && (
                  <div className="mt-2 text-xs text-gray-500">+ {category.details.length - 5} more issues</div>
                )}
              </div>
            ))}
          </div>
        ) : (
          <div className="text-sm text-red-700">
            {results.accessibility.colorContrastIssues} elements have insufficient color contrast (below 4.5:1 ratio for normal text).
          </div>
        )}

        <div className="mt-3 text-xs text-gray-600 bg-white/50 p-2 rounded">
          <strong>WCAG Guidelines:</strong> Normal text requires 4.5:1 contrast ratio (AA) or 7:1 (AAA). Large text (18pt+) requires 3:1 (AA) or 4.5:1 (AAA).
        </div>
      </div>
    )}
  </Section>
);

/* ─── Mobile Friendliness ────────────────────────────────────────────── */
export const MobileSection = ({ results, expanded, setExpanded }: SectionProps) => {
  if (!results.mobile) return null;
  return (
    <Section title="Mobile hints from the HTML" icon={Icons.Globe} id="mobile" expanded={expanded} setExpanded={setExpanded} badge={<span className={`px-2 py-0.5 rounded-full text-sm ${results.mobile.score >= 80 ? 'bg-green-100 text-green-700' : results.mobile.score >= 50 ? 'bg-yellow-100 text-yellow-700' : 'bg-red-100 text-red-700'}`}>{results.mobile.score}/100</span>}>
      <div className="mt-4">
        <p className="text-sm text-gray-600 mb-4">
          {results.rendered?.mobile
            ? 'Estimates from the HTML and inline CSS. The browser measurement under "Rendered page" is more accurate and replaces them in the issues and the Mobile score.'
            : 'Estimates from the HTML and inline CSS only: sizes set in linked stylesheets are not seen. For a URL audit the page is also rendered in a browser, which measures the real layout.'}
        </p>
        <div className="flex items-center gap-6 mb-6">
          <div className="relative">
            <DonutChart value={results.mobile.score} size={100} strokeWidth={10} color={results.mobile.score >= 80 ? '#10b981' : results.mobile.score >= 50 ? '#f59e0b' : '#ef4444'} />
            <div className="absolute inset-0 flex items-center justify-center">
              <span className="text-2xl font-bold">{results.mobile.score}</span>
            </div>
          </div>
          <div>
            <div className={`text-lg font-medium ${results.mobile.score >= 80 ? 'text-green-700' : results.mobile.score >= 50 ? 'text-yellow-700' : 'text-red-700'}`}>
              {results.mobile.score >= 80 ? 'No problems in the HTML' : results.mobile.score >= 50 ? 'Some problems in the HTML' : 'Serious problems in the HTML'}
            </div>
            <div className="text-sm text-gray-500 mt-1">{results.mobile.issues?.length || 0} issues found</div>
          </div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-4">
          <div className={`p-3 rounded-lg text-center ${results.mobile.hasViewport ? 'bg-green-50' : 'bg-red-50'}`}>
            <div className={`text-xl font-bold ${results.mobile.hasViewport ? 'text-green-700' : 'text-red-700'}`}>{results.mobile.hasViewport ? '✓' : '✗'}</div>
            <div className="text-xs text-gray-600">Viewport Meta</div>
          </div>
          <div className={`p-3 rounded-lg text-center ${results.mobile.hasWidthDeviceWidth ? 'bg-green-50' : 'bg-yellow-50'}`}>
            <div className={`text-xl font-bold ${results.mobile.hasWidthDeviceWidth ? 'text-green-700' : 'text-yellow-700'}`}>{results.mobile.hasWidthDeviceWidth ? '✓' : '✗'}</div>
            <div className="text-xs text-gray-600">Width Device</div>
          </div>
          <div className={`p-3 rounded-lg text-center ${results.mobile.hasMediaQueries ? 'bg-green-50' : results.mobile.responsiveUnknown ? 'bg-gray-50' : 'bg-yellow-50'}`}>
            <div className={`text-xl font-bold ${results.mobile.hasMediaQueries ? 'text-green-700' : results.mobile.responsiveUnknown ? 'text-gray-500' : 'text-yellow-700'}`}>{results.mobile.hasMediaQueries ? '✓' : results.mobile.responsiveUnknown ? '?' : '✗'}</div>
            <div className="text-xs text-gray-600">{!results.mobile.hasMediaQueries && results.mobile.responsiveUnknown ? 'Media Queries (in linked CSS, not checked)' : 'Media Queries'}</div>
          </div>
          <div className={`p-3 rounded-lg text-center ${results.mobile.horizontalScrollRisk ? 'bg-red-50' : 'bg-green-50'}`}>
            <div className={`text-xl font-bold ${results.mobile.horizontalScrollRisk ? 'text-red-700' : 'text-green-700'}`}>{results.mobile.horizontalScrollRisk ? '✗' : '✓'}</div>
            <div className="text-xs text-gray-600">{results.mobile.horizontalScrollRisk ? 'Horizontal Scroll Risk' : 'No Horizontal Scroll'}</div>
          </div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-3 gap-4 mb-4">
          <div className="p-3 bg-gray-50 rounded-lg">
            <div className="text-lg font-bold" style={{ color: COLORS.primary }}>{results.mobile.mediaQueryCount || 0}</div>
            <div className="text-xs text-gray-600">Media Queries</div>
          </div>
          <div className="p-3 bg-gray-50 rounded-lg">
            <div className="text-lg font-bold" style={{ color: COLORS.primary }}>{results.mobile.responsiveImagesCount || 0}/{results.mobile.srcsetCandidates ?? 0}</div>
            <div className="text-xs text-gray-600">Responsive Images <span className="text-gray-400">(of {results.mobile.srcsetCandidates ?? 0} content images; icons and SVGs excluded)</span></div>
          </div>
          <div className={`p-3 rounded-lg ${results.mobile.smallTapTargets > 0 ? 'bg-yellow-50' : 'bg-green-50'}`}>
            <div className={`text-lg font-bold ${results.mobile.smallTapTargets > 0 ? 'text-yellow-700' : 'text-green-700'}`}>{results.mobile.smallTapTargets || 0}</div>
            <div className="text-xs text-gray-600">Small Tap Targets</div>
          </div>
        </div>

        {results.mobile.issues && results.mobile.issues.length > 0 && (
          <div className="p-4 bg-yellow-50 border border-yellow-200 rounded-lg">
            <div className="font-medium text-yellow-800 mb-2">Mobile Issues:</div>
            <div className="space-y-1">
              {results.mobile.issues.map((issue, i) => (
                <div key={i} className="text-sm text-yellow-700 flex items-start gap-2">
                  <span className="text-yellow-600">•</span>
                  {issue}
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="mt-4 flex flex-wrap gap-2">
          <span className={`px-3 py-1 rounded-full text-sm ${results.mobile.hasThemeColor ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-500'}`}>
            {results.mobile.hasThemeColor ? '✓' : '–'} Theme Color
          </span>
          <span className={`px-3 py-1 rounded-full text-sm ${results.mobile.hasManifest ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-500'}`}>
            {results.mobile.hasManifest ? '✓' : '–'} Manifest
          </span>
          <span className={`px-3 py-1 rounded-full text-sm ${results.mobile.hasAppleTouchIcon ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-500'}`}>
            {results.mobile.hasAppleTouchIcon ? '✓' : '–'} Apple Touch Icon
          </span>
          <span className={`px-3 py-1 rounded-full text-sm ${results.mobile.hasFlexbox || results.mobile.hasGrid ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-500'}`}>
            {results.mobile.hasFlexbox || results.mobile.hasGrid ? '✓' : '–'} CSS Layout
          </span>
        </div>

        {/* Fixed Width Elements */}
        {results.mobile.fixedWidthList && results.mobile.fixedWidthList.length > 0 && (
          <details className="mt-4">
            <summary className="cursor-pointer text-sm font-medium text-red-800 hover:text-red-600">Fixed-width elements ({results.mobile.fixedWidthList.length})</summary>
            <div className="mt-2 p-3 bg-red-50 rounded-lg max-h-48 overflow-auto space-y-2">
              {results.mobile.fixedWidthList.map((el, i) => (
                <div key={i} className="text-xs p-2 bg-white rounded border border-red-100">
                  <code className="text-red-700">width: {el.width}</code>
                  <span className="text-gray-500 ml-2">{el.context}</span>
                  {el.snippet && <pre className="mt-1 text-gray-600 bg-gray-50 p-1 rounded overflow-x-auto">{el.snippet}</pre>}
                </div>
              ))}
            </div>
          </details>
        )}

        {/* Small Tap Targets Detail */}
        {results.mobile.tapTargetsList && results.mobile.tapTargetsList.length > 0 && (
          <details className="mt-4">
            <summary className="cursor-pointer text-sm font-medium text-yellow-800 hover:text-yellow-600">Small tap targets ({results.mobile.tapTargetsList.length})</summary>
            <div className="mt-2 p-3 bg-yellow-50 rounded-lg max-h-48 overflow-auto space-y-1">
              {results.mobile.tapTargetsList.map((target, i) => (
                <div key={i} className="text-xs text-yellow-700 flex items-center gap-2">
                  <span className="text-yellow-600">•</span>
                  <code className="bg-white px-1 rounded">{target.element}</code>
                  <span className="text-gray-500">({target.size})</span>
                </div>
              ))}
            </div>
          </details>
        )}

        {/* Actionable Recommendations */}
        <div className="mt-6 p-4 bg-blue-50 border border-blue-200 rounded-lg">
          <div className="font-medium text-blue-800 mb-3">Step-by-Step Mobile Optimization Guide</div>
          <div className="space-y-3 text-sm text-blue-900">
            {!results.mobile.hasViewport && (
              <div className="p-3 bg-white rounded-lg border-l-3 border-red-500">
                <div className="font-medium text-red-800">1. Add viewport meta tag (Critical)</div>
                <p className="text-gray-600 mt-1">Add the following tag inside your <code className="bg-gray-100 px-1 rounded">&lt;head&gt;</code>:</p>
                <pre className="mt-2 p-2 bg-gray-800 text-green-400 rounded text-xs overflow-x-auto">{`<meta name="viewport" content="width=device-width, initial-scale=1">`}</pre>
                <p className="text-xs text-gray-500 mt-1">This tells the browser to scale the page to the device width. Without it, mobile devices render the page at desktop width (typically 980px) and zoom out.</p>
              </div>
            )}

            {!results.mobile.hasMediaQueries && !results.mobile.responsiveUnknown && (
              <div className="p-3 bg-white rounded-lg border-l-3 border-orange-500">
                <div className="font-medium text-orange-800">{results.mobile.hasViewport ? '1' : '2'}. Add CSS media queries for responsive layout</div>
                <p className="text-gray-600 mt-1">Add breakpoints to your CSS to adapt layout for different screen sizes:</p>
                <pre className="mt-2 p-2 bg-gray-800 text-green-400 rounded text-xs overflow-x-auto">{`/* Mobile first approach */
@media (min-width: 768px) {
  .container { max-width: 720px; }
  .sidebar { display: block; }
}
@media (min-width: 1024px) {
  .container { max-width: 960px; }
}`}</pre>
                <p className="text-xs text-gray-500 mt-1">Common breakpoints: 480px (small phone), 768px (tablet), 1024px (laptop), 1280px (desktop).</p>
              </div>
            )}

            {results.mobile.smallTapTargets > 0 && (
              <div className="p-3 bg-white rounded-lg border-l-3 border-yellow-500">
                <div className="font-medium text-yellow-800">Fix small tap targets ({results.mobile.smallTapTargets} found)</div>
                <p className="text-gray-600 mt-1">All interactive elements (buttons, links, inputs) should be at least <strong>48x48px</strong> (Google&apos;s recommendation). Add padding to increase the tap area:</p>
                <pre className="mt-2 p-2 bg-gray-800 text-green-400 rounded text-xs overflow-x-auto">{`/* Make links/buttons at least 48px tall */
a, button { min-height: 48px; padding: 12px 16px; }

/* Add spacing between close targets */
nav a { margin: 4px 0; }`}</pre>
              </div>
            )}

            {results.mobile.horizontalScrollRisk && (
              <div className="p-3 bg-white rounded-lg border-l-3 border-red-500">
                <div className="font-medium text-red-800">Fix horizontal scrolling</div>
                <p className="text-gray-600 mt-1">Elements wider than the viewport cause horizontal scroll. Common fixes:</p>
                <pre className="mt-2 p-2 bg-gray-800 text-green-400 rounded text-xs overflow-x-auto">{`/* Prevent overflow */
html, body { overflow-x: hidden; }
img, video, table { max-width: 100%; height: auto; }

/* Replace fixed widths */
.container { width: 100%; max-width: 1200px; /* instead of width: 1200px */ }`}</pre>
              </div>
            )}

            {results.mobile.fixedWidthElements > 0 && (
              <div className="p-3 bg-white rounded-lg border-l-3 border-orange-500">
                <div className="font-medium text-orange-800">Convert fixed widths to responsive ({results.mobile.fixedWidthElements} elements)</div>
                <p className="text-gray-600 mt-1">Replace pixel-based widths with percentage or max-width:</p>
                <pre className="mt-2 p-2 bg-gray-800 text-green-400 rounded text-xs overflow-x-auto">{`/* Instead of: */
.element { width: 800px; }

/* Use: */
.element { width: 100%; max-width: 800px; }`}</pre>
              </div>
            )}

            {(results.mobile.responsiveImagesCount || 0) < (results.mobile.srcsetCandidates ?? 0) && (
              <div className="p-3 bg-white rounded-lg border-l-3 border-blue-500">
                <div className="font-medium text-blue-800">Make images responsive ({results.mobile.responsiveImagesCount || 0}/{results.mobile.srcsetCandidates ?? 0} content images have srcset)</div>
                <p className="text-gray-600 mt-1">Use <code className="bg-gray-100 px-1 rounded">srcset</code> and <code className="bg-gray-100 px-1 rounded">sizes</code> for responsive images:</p>
                <pre className="mt-2 p-2 bg-gray-800 text-green-400 rounded text-xs overflow-x-auto">{`<img
  src="image-800.jpg"
  srcset="image-400.jpg 400w, image-800.jpg 800w, image-1200.jpg 1200w"
  sizes="(max-width: 768px) 100vw, 800px"
  alt="Description"
  loading="lazy"
/>`}</pre>
              </div>
            )}


            {!results.mobile.hasAppleTouchIcon && (
              <div className="p-3 bg-white rounded-lg border-l-3 border-gray-400">
                <div className="font-medium text-gray-800">Add Apple Touch Icon</div>
                <p className="text-gray-600 mt-1">For iOS home screen bookmarks, add a 180x180px PNG icon:</p>
                <pre className="mt-2 p-2 bg-gray-800 text-green-400 rounded text-xs overflow-x-auto">{`<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">`}</pre>
              </div>
            )}
          </div>
        </div>
      </div>
    </Section>
  );
};

/* ─── Performance ────────────────────────────────────────────────────── */
export const PerformanceSection = ({ results, expanded, setExpanded }: SectionProps) => (
  <Section title="Performance" icon={Icons.Zap} id="performance" expanded={expanded} setExpanded={setExpanded}>
    <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mt-4">
      <div className="p-4 bg-gray-50 rounded-lg text-center">
        <div className="text-2xl font-bold text-gray-800">{results.performance.totalScripts}</div>
        <div className="text-sm text-gray-500">Scripts</div>
      </div>
      <div className={`p-4 rounded-lg text-center ${results.performance.renderBlockingScripts > 3 ? 'bg-red-50' : 'bg-green-50'}`}>
        <div className={`text-2xl font-bold ${results.performance.renderBlockingScripts > 3 ? 'text-red-700' : 'text-green-700'}`}>{results.performance.renderBlockingScripts}</div>
        <div className="text-sm text-gray-500">Render-blocking scripts</div>
        {results.performance.parserBlockingBodyScripts > 0 && (
          <div className="text-xs text-gray-500 mt-1">+{results.performance.parserBlockingBodyScripts} blocking in body</div>
        )}
      </div>
      <div className="p-4 bg-gray-50 rounded-lg text-center">
        <div className="text-2xl font-bold text-gray-800">{results.performance.preloads}</div>
        <div className="text-sm text-gray-500">Preloads</div>
      </div>
      <div className="p-4 bg-gray-50 rounded-lg text-center">
        <div className="text-2xl font-bold text-gray-800">{results.performance.estimatedWeight || '—'}</div>
        <div className="text-sm text-gray-500">HTML Size</div>
      </div>
    </div>
  </Section>
);

/* ─── Loaded Files ───────────────────────────────────────────────────── */
export const LoadedFilesSection = ({ results, expanded, setExpanded }: SectionProps) => (
  <Section title="Loaded Files" icon={Icons.Folder} id="loaded-files" expanded={expanded} setExpanded={setExpanded}>
    <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mt-4">
      <div className="text-center p-4 rounded-lg bg-gray-50">
        <div className="text-2xl font-bold text-gray-700">{results.externalResources.cssCount}</div>
        <div className="text-sm text-gray-600">Stylesheets</div>
      </div>
      <div className="text-center p-4 rounded-lg bg-gray-50">
        <div className="text-2xl font-bold text-gray-700">{results.externalResources.jsCount}</div>
        <div className="text-sm text-gray-600">Scripts</div>
      </div>
      <div className="text-center p-4 rounded-lg bg-gray-50">
        <div className="text-2xl font-bold text-gray-700">{results.externalResources.fontCount}</div>
        <div className="text-sm text-gray-600">Fonts</div>
      </div>
      <div className="text-center p-4 rounded-lg bg-gray-50">
        <div className="text-2xl font-bold text-gray-700">{results.externalResources.thirdPartyCount}</div>
        <div className="text-sm text-gray-600">3rd-party Domains</div>
      </div>
    </div>

    <div className="mt-4 space-y-4">
      {results.externalResources.cssFiles.length > 0 && (
        <details className="group">
          <summary className="cursor-pointer font-medium text-gray-800 hover:text-gray-600">
            Stylesheets ({results.externalResources.cssFiles.length}) <span className="text-gray-400 text-sm">click to expand</span>
          </summary>
          <div className="mt-2 p-4 bg-gray-50 border border-gray-200 rounded-lg max-h-64 overflow-auto">
            <div className="space-y-2">
              {results.externalResources.cssFiles.map((file, i) => (
                <div key={i} className="flex items-start justify-between gap-3 text-sm">
                  <a href={safeHref(file.url, results.url)} target="_blank" rel="noopener noreferrer" className="text-blue-700 hover:underline break-all">{file.url}</a>
                  {file.isThirdParty && <span className="text-xs px-2 py-0.5 rounded-full bg-yellow-100 text-yellow-700">3rd-party</span>}
                </div>
              ))}
            </div>
          </div>
        </details>
      )}

      {results.externalResources.jsFiles.length > 0 && (
        <details className="group">
          <summary className="cursor-pointer font-medium text-gray-800 hover:text-gray-600">
            Scripts ({results.externalResources.jsFiles.length}) <span className="text-gray-400 text-sm">click to expand</span>
          </summary>
          <div className="mt-2 p-4 bg-gray-50 border border-gray-200 rounded-lg max-h-64 overflow-auto">
            <div className="space-y-2">
              {results.externalResources.jsFiles.map((file, i) => (
                <div key={i} className="space-y-1 text-sm">
                  <div className="flex items-start justify-between gap-3">
                    <a href={safeHref(file.url, results.url)} target="_blank" rel="noopener noreferrer" className="text-blue-700 hover:underline break-all">{file.url}</a>
                    {file.isThirdParty && <span className="text-xs px-2 py-0.5 rounded-full bg-yellow-100 text-yellow-700">3rd-party</span>}
                  </div>
                  <div className="text-xs text-gray-500">
                    {file.async && <span className="mr-2">async</span>}
                    {file.defer && <span className="mr-2">defer</span>}
                    {file.module && <span className="mr-2">module</span>}
                    {file.blocking === 'head' && <span className="text-red-600">render-blocking (in &lt;head&gt;)</span>}
                    {file.blocking === 'body' && <span className="text-amber-600">parser-blocking (in body)</span>}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </details>
      )}

      {results.externalResources.fontFiles.length > 0 && (
        <details className="group">
          <summary className="cursor-pointer font-medium text-gray-800 hover:text-gray-600">
            Fonts ({results.externalResources.fontFiles.length}) <span className="text-gray-400 text-sm">click to expand</span>
          </summary>
          <div className="mt-2 p-4 bg-gray-50 border border-gray-200 rounded-lg max-h-64 overflow-auto">
            <div className="space-y-2 text-sm">
              {results.externalResources.fontFiles.map((file, i) => (
                <div key={i} className="flex items-start justify-between gap-3">
                  <span className="text-gray-700 break-all">{file.url}</span>
                  {file.format && <span className="text-xs px-2 py-0.5 rounded-full bg-gray-200 text-gray-700">{file.format}</span>}
                </div>
              ))}
              {results.externalResources.googleFonts.length > 0 && (
                <div className="text-xs text-gray-500">
                  Google Fonts: {results.externalResources.googleFonts.join(', ')}
                </div>
              )}
            </div>
          </div>
        </details>
      )}
    </div>
  </Section>
);

/* ─── Security ───────────────────────────────────────────────────────── */
export const SecuritySection = ({ results, expanded, setExpanded }: SectionProps) => (
  <Section title="Security" icon={Icons.Lock} id="security" expanded={expanded} setExpanded={setExpanded}>
    <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mt-4">
      <div className={`text-center p-4 rounded-lg ${results.security.isHttps ? 'bg-green-50' : 'bg-red-50'}`}>
        <div className={`text-2xl font-bold ${results.security.isHttps ? 'text-green-700' : 'text-red-700'}`}>{results.security.isHttps ? '✓' : '✗'}</div>
        <div className="text-sm text-gray-600">HTTPS</div>
      </div>
      <div className={`text-center p-4 rounded-lg ${results.security.mixedContentCount === 0 ? 'bg-green-50' : 'bg-red-50'}`}>
        <div className={`text-2xl font-bold ${results.security.mixedContentCount === 0 ? 'text-green-700' : 'text-red-700'}`}>{results.security.mixedContentCount}</div>
        <div className="text-sm text-gray-600">Mixed Content</div>
      </div>
      <div className={`text-center p-4 rounded-lg ${results.links.unsafeExternalCount === 0 ? 'bg-green-50' : 'bg-yellow-50'}`}>
        <div className={`text-2xl font-bold ${results.links.unsafeExternalCount === 0 ? 'text-green-700' : 'text-yellow-700'}`}>{results.links.unsafeExternalCount}</div>
        <div className="text-sm text-gray-600" title="External links with target=_blank and no rel=noopener. Modern browsers add noopener themselves; this matters only for old browsers.">target=_blank without noopener</div>
      </div>
      <div className="text-center p-4 bg-gray-50 rounded-lg">
        <div className="text-2xl font-bold text-gray-700">{results.security.protocolRelativeCount}</div>
        <div className="text-sm text-gray-600">Protocol-relative</div>
      </div>
    </div>
    <SecurityHeaders results={results} />
  </Section>
);

const HEADER_HINT: Record<string, string> = {
  'Content-Security-Policy': 'Limits where scripts and frames may load from (XSS protection).',
  'Strict-Transport-Security': 'Forces HTTPS for later visits.',
  'X-Content-Type-Options': 'Stops browsers from guessing file types. Expected: nosniff.',
  'X-Frame-Options': 'Stops framing by other sites (clickjacking).',
  'Referrer-Policy': 'How much of the URL other sites receive.',
  'Permissions-Policy': 'Turns off unused browser features.',
};

/** Each security header of the page's response, with its value or what is missing. */
const SecurityHeaders = ({ results }: { results: AuditResult }) => {
  const sec = results.security.securityHeaders;
  if (!sec) return <p className="mt-4 mb-0 text-sm text-gray-500">Security headers were not checked: they need the live response (not available for pasted HTML).</p>;
  const missing = new Set(sec.issues.map((x) => x.replace(/^Missing /, '')));
  return (
    <div className="mt-5">
      <h4 className="m-0 mb-2 font-semibold text-gray-800">Security headers ({Object.keys(sec.headers).length - missing.size} of {Object.keys(sec.headers).length - (results.security.isHttps ? 0 : 1)} set)</h4>
      <div className="overflow-x-auto">
        <table className="w-full text-sm border-collapse">
          <thead><tr className="text-left text-gray-600"><th scope="col" className="py-2 pr-3">Header</th><th scope="col" className="py-2 pr-3">Status</th><th scope="col" className="py-2">Value or purpose</th></tr></thead>
          <tbody>
            {Object.entries(sec.headers).map(([name, value]) => {
              const notNeeded = !value && !missing.has(name);
              return (
                <tr key={name} className="border-t border-gray-200 align-top">
                  <th scope="row" className="py-2 pr-3 text-left font-mono font-medium text-gray-800 whitespace-nowrap">{name}</th>
                  <td className="py-2 pr-3 whitespace-nowrap">{value ? <span className="px-2 py-0.5 rounded text-xs bg-green-100 text-green-800">Set</span> : notNeeded ? <span className="px-2 py-0.5 rounded text-xs bg-gray-200 text-gray-600">Not needed</span> : <span className="px-2 py-0.5 rounded text-xs bg-yellow-100 text-yellow-800">Missing (warning)</span>}</td>
                  <td className="py-2 text-gray-700 [overflow-wrap:anywhere]">{value ? <code className="text-xs">{value}</code> : notNeeded ? (name === 'X-Frame-Options' ? 'Covered by CSP frame-ancestors.' : 'Only applies over HTTPS.') : HEADER_HINT[name]}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};

/* ─── Search index (Google, Bing) ─────────────────────────────────────── */
export const SearchIndexSection = ({ results, expanded, setExpanded }: SectionProps) => {
  let host = '';
  try { host = new URL(results.url).host; } catch { return null; }
  if (!/^https?:/i.test(results.url)) return null;
  return (
    <Section title="Indexed in Google and Bing" id="search-index" expanded={expanded} setExpanded={setExpanded}>
      <p className="mt-4 mb-3 text-sm text-gray-700">Whether Google and Bing show this page for a <code>site:</code> search, and roughly how many pages of the site they show. Technical blockers (noindex, robots.txt, canonical) are in Technical details.</p>
      <IndexStatus url={results.url} host={host} />
      <WebmasterPage url={results.url} />
    </Section>
  );
};

/* ─── International / Hreflang ───────────────────────────────────────── */
type AlternateCheck = NonNullable<AuditResult['international']['cluster']>['alternates'][number];

/** Short verdict for one alternate URL, worst problem first. */
function alternateStatus(a: AlternateCheck): { label: string; tone: 'ok' | 'bad' | 'warn' | 'muted'; title?: string } {
  if (a.state === 'broken') return { label: a.status ? `HTTP ${a.status}` : 'Not reachable', tone: 'bad', title: a.error };
  if (a.state === 'redirect') return { label: `Redirects (${a.status})`, tone: 'warn', title: a.location ? `→ ${a.location}` : undefined };
  if (a.state === 'unverified') return { label: 'Not verified', tone: 'muted', title: a.error || 'Blocked or timed out' };
  if (!a.returnLink) return { label: 'No return link', tone: 'bad', title: a.setSize ? `Has ${a.setSize} hreflang tag(s), none to this page` : 'Has no hreflang tags' };
  if (a.noindex) return { label: 'noindex', tone: 'warn' };
  if (a.canonicalIsOther) return { label: 'Canonical elsewhere', tone: 'warn', title: a.canonical ? `canonical → ${a.canonical}` : undefined };
  return { label: 'Links back', tone: 'ok' };
}

const TONES = { ok: 'bg-green-100 text-green-800', bad: 'bg-red-100 text-red-800', warn: 'bg-yellow-100 text-yellow-800', muted: 'bg-gray-200 text-gray-600' } as const;

/** English name of a language code, without loading the language detector in the browser. */
const langName = (code: string) => { try { return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) || code; } catch { return code; } };

export const InternationalSection = ({ results, expanded, setExpanded }: SectionProps) => {
  const intl = results.international;
  const langs = intl.contentLanguages ?? [];
  const languageLine = langs.length ? (
    <p className="mt-3 mb-0 text-sm text-gray-700">
      Languages in the text: {langs.map((l) => `${langName(l.lang)} ${Math.round(l.share * 100)}%`).join(', ')}
      <span className="text-gray-500"> (languages under 10% are ignored, so a few English terms do not count)</span>
    </p>
  ) : null;
  if (intl.hreflangs.length === 0) {
    return (
      <Section title="Hreflang / International" icon={Icons.Languages} id="international" expanded={expanded} setExpanded={setExpanded} badge={<span className="px-2 py-0.5 bg-amber-100 text-amber-800 rounded-full text-sm">No hreflang</span>}>
        <p className="mt-4 mb-0 text-sm text-gray-700">This page has no hreflang annotations. They are needed only when the page has versions in other languages or for other countries.</p>
        {languageLine}
      </Section>
    );
  }
  const cluster = intl.cluster;
  const resolveHref = (href: string) => { try { return new URL(href, results.url).href; } catch { return href; } };
  const checkFor = (h: { hreflang: string; href: string }) => cluster?.alternates.find((a) => a.codes.includes(h.hreflang) && a.href === resolveHref(h.href));
  const verified = cluster?.alternates.filter((a) => a.state === 'ok') ?? [];
  const thisPage = new Set([results.url, results.technical.canonical.href].filter((u): u is string => !!u).map((u) => resolveHref(u).replace(/\/$/, '')));
  return (
    <Section title="Hreflang / International" icon={Icons.Languages} id="international" expanded={expanded} setExpanded={setExpanded} badge={<span className="px-2 py-0.5 bg-blue-100 text-blue-700 rounded-full text-sm">{intl.hreflangs.length} languages</span>}>
      <div className="mt-4 space-y-2">
        {intl.hreflangs.map((h, i) => {
          const check = checkFor(h);
          const status = check ? alternateStatus(check) : null;
          return (
            <div key={i} className="flex items-center gap-3 p-2 bg-gray-50 rounded text-sm">
              <span className="font-mono font-semibold text-gray-700 w-20 shrink-0">{h.hreflang}</span>
              <span className="text-gray-600 truncate flex-1" title={h.href}>{h.href}</span>
              {h.source === 'header' && <span className="px-2 py-0.5 rounded text-xs bg-blue-50 text-blue-700" title="Sent in the HTTP Link header">Link header</span>}
              {status && <span className={`px-2 py-0.5 rounded text-xs whitespace-nowrap ${TONES[status.tone]}`} title={status.title}>{status.label}</span>}
              {!check && cluster && <span className="px-2 py-0.5 rounded text-xs text-gray-500 whitespace-nowrap">{thisPage.has(resolveHref(h.href).replace(/\/$/, '')) ? 'This page' : 'Not checked'}</span>}
            </div>
          );
        })}
      </div>
      {languageLine}
      {intl.nonIsoCodes && intl.nonIsoCodes.length > 0 && (
        <ul className="mt-3 mb-0 pl-5 text-sm text-amber-800">{intl.nonIsoCodes.map((x) => <li key={x}>{x}</li>)}</ul>
      )}
      <div className="mt-4 flex flex-wrap gap-3">
        <CheckBadge ok={intl.hasXDefault} label="x-default" />
        <CheckBadge ok={intl.hasSelfReference} label="Self-reference" />
        <CheckBadge ok={intl.canonicalInHreflang || false} label="Canonical in hreflang" />
        <CheckBadge ok={intl.langMatchesHreflang || false} label="Lang matches hreflang" />
        {cluster && verified.length > 0 && <CheckBadge ok={verified.every((a) => a.returnLink)} label={`Return links (${verified.filter((a) => a.returnLink).length}/${verified.length})`} />}
      </div>
      {cluster && (
        <p className="mt-3 text-xs text-gray-500">
          Fetched {cluster.checked} of {cluster.total} alternate URL(s) to check that each loads, is indexable and its own canonical, and lists this page in its hreflang set.
          {cluster.checked < cluster.total && ' The rest were not checked.'}
        </p>
      )}
    </Section>
  );
};

/* ─── Schema ─────────────────────────────────────────────────────────── */
export const SchemaSection = ({ results, expanded, setExpanded }: SectionProps) => {
  if (results.schema.count === 0) return null;
  return (
    <Section title="Schema.org" icon={Icons.Code} id="schema" expanded={expanded} setExpanded={setExpanded} badge={<span className="px-2 py-0.5 rounded-full text-sm" style={{ backgroundColor: `${COLORS.highlight}15`, color: COLORS.highlight }}>{results.schema.count}</span>}>
      <div className="mt-4">
        <div className="flex flex-wrap gap-2">
          {results.schema.types.map((t, i) => <span key={i} className="px-3 py-1 rounded-full text-sm" style={{ backgroundColor: `${COLORS.highlight}15`, color: COLORS.highlight }}>{t}</span>)}
        </div>

        <div className="mt-4 grid grid-cols-2 md:grid-cols-4 gap-3">
          <div className="p-3 rounded-lg text-center bg-gray-50">
            <div className="text-xl font-bold text-gray-700">{results.schema.count}</div>
            <div className="text-xs text-gray-500">Entities</div>
          </div>
          <div className={`p-3 rounded-lg text-center ${results.schema.valid > 0 ? 'bg-green-50' : 'bg-gray-50'}`}>
            <div className={`text-xl font-bold ${results.schema.valid > 0 ? 'text-green-700' : 'text-gray-500'}`}>{results.schema.valid}</div>
            <div className="text-xs text-gray-500">Without errors</div>
          </div>
          <div className={`p-3 rounded-lg text-center ${results.schema.invalid > 0 ? 'bg-red-50' : 'bg-gray-50'}`}>
            <div className={`text-xl font-bold ${results.schema.invalid > 0 ? 'text-red-700' : 'text-gray-500'}`}>{results.schema.invalid}</div>
            <div className="text-xs text-gray-500">With errors{results.schema.parseErrors ? ` (${results.schema.parseErrors} invalid JSON)` : ''}</div>
          </div>
          <div className={`p-3 rounded-lg text-center ${(results.schema.withWarnings ?? 0) > 0 ? 'bg-yellow-50' : 'bg-gray-50'}`}>
            <div className={`text-xl font-bold ${(results.schema.withWarnings ?? 0) > 0 ? 'text-yellow-700' : 'text-gray-500'}`}>{results.schema.withWarnings ?? 0}</div>
            <div className="text-xs text-gray-500">With warnings</div>
          </div>
        </div>

        {(() => {
          const features = results.schema.details.filter((d) => d.richResult);
          if (features.length === 0) return null;
          const label = { eligible: 'Eligible', 'missing-required': 'Required properties missing or invalid', retired: 'Retired by Google', restricted: 'Restricted' } as const;
          const tone = { eligible: 'bg-green-100 text-green-800', 'missing-required': 'bg-red-100 text-red-800', retired: 'bg-gray-200 text-gray-600', restricted: 'bg-yellow-100 text-yellow-800' } as const;
          return (
            <div className="mt-4 p-3 bg-gray-50 rounded-lg">
              <div className="text-sm font-medium text-gray-700 mb-2">Google rich results <span className="text-xs text-gray-400 font-normal">(rules as of {results.schema.rulesDate ?? 'unknown'}; Google decides whether to show them)</span></div>
              <div className="flex flex-wrap gap-2">
                {features.map((d, i) => (
                  <span key={i} className={`text-xs px-2 py-1 rounded ${tone[d.richResult!.status]}`} title={d.notes?.join(' ')}>
                    {d.richResult!.feature}: {label[d.richResult!.status]}
                  </span>
                ))}
              </div>
            </div>
          );
        })()}

        {((results.schema.duplicateEntities?.length ?? 0) > 0 || (results.schema.deprecatedTypes?.length ?? 0) > 0) && (
          <div className="mt-4 p-3 bg-yellow-50 border border-yellow-200 rounded-lg text-sm text-yellow-900 space-y-1">
            {results.schema.duplicateEntities?.map((d, i) => <p key={`d${i}`}>{d}</p>)}
            {results.schema.deprecatedTypes?.map((d, i) => <p key={`t${i}`}>{d.type} is deprecated: use {d.replacement}.</p>)}
          </div>
        )}

        {results.schema.details && results.schema.details.length > 0 && (
          <details className="mt-4">
            <summary className="cursor-pointer text-sm font-medium text-gray-700 hover:text-gray-900">Schema validation details</summary>
            <div className="mt-2 space-y-2 max-h-96 overflow-auto">
              {results.schema.details.map((schema, i) => {
                const errors = schema.errors ?? schema.issues ?? [];
                const warnings = schema.warnings ?? [];
                const status = !schema.valid ? 'errors' : warnings.length ? 'warnings' : 'ok';
                const box = { errors: 'bg-red-50 border-red-200', warnings: 'bg-yellow-50 border-yellow-200', ok: 'bg-green-50 border-green-200' }[status];
                const badge = { errors: 'bg-red-200 text-red-800', warnings: 'bg-yellow-200 text-yellow-800', ok: 'bg-green-200 text-green-800' }[status];
                return (
                  <div key={i} className={`p-3 rounded-lg border ${box}`}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-gray-800">{schema.type} <span className="text-xs text-gray-400">#{schema.index}</span></span>
                      <span className={`text-xs px-2 py-0.5 rounded ${badge}`}>
                        {status === 'errors' ? `✗ ${errors.length} error${errors.length === 1 ? '' : 's'}` : status === 'warnings' ? `${warnings.length} warning${warnings.length === 1 ? '' : 's'}` : '✓ No problems'}
                      </span>
                    </div>
                    {schema.id && <div className="text-xs text-gray-500 mt-1 break-all">@id: {schema.id}</div>}
                    {errors.length > 0 && <ul className="mt-2 text-xs text-red-700 space-y-1">{errors.map((e, j) => <li key={j}>• {e}</li>)}</ul>}
                    {warnings.length > 0 && <ul className="mt-2 text-xs text-yellow-800 space-y-1">{warnings.map((w, j) => <li key={j}>• {w}</li>)}</ul>}
                    {(schema.notes?.length ?? 0) > 0 && <ul className="mt-2 text-xs text-gray-600 space-y-1">{schema.notes.map((n, j) => <li key={j}>ℹ {n}</li>)}</ul>}
                  </div>
                );
              })}
            </div>
          </details>
        )}
      </div>
    </Section>
  );
};

/* ─── Social ─────────────────────────────────────────────────────────── */
export const SocialSection = ({ results, expanded, setExpanded }: SectionProps) => (
  <Section title="Social Media & Signals" icon={Icons.Share} id="social" expanded={expanded} setExpanded={setExpanded}>
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-4">
      <div className="p-4 bg-blue-50 rounded-lg">
        <div className="font-medium text-blue-800 mb-2">Open Graph</div>
        <div className="text-sm space-y-1">
          <CheckBadge ok={!!results.social.og.title} label="og:title" />
          <CheckBadge ok={!!results.social.og.description} label="og:description" />
          <CheckBadge ok={!!results.social.og.image} label="og:image" />
          <CheckBadge ok={!!results.social.og.url} label="og:url" />
        </div>
      </div>
      <div className="p-4 bg-sky-50 rounded-lg">
        <div className="font-medium text-sky-800 mb-2">Twitter Card</div>
        <div className="text-sm space-y-1">
          <CheckBadge ok={!!results.social.twitter.card} label={`card: ${results.social.twitter.card || '—'}`} />
          <CheckBadge ok={!!results.social.twitter.image} label="image" />
        </div>
      </div>
    </div>
    <SocialSignalsBlock results={results} />
  </Section>
);

/* ─── Platform ───────────────────────────────────────────────────────── */
export const PlatformSection = ({ results, expanded, setExpanded }: SectionProps) => (
  <Section title="Technology: platform, language, plugins" icon={Icons.Zap} id="platform" expanded={expanded} setExpanded={setExpanded}>
    <div className="mt-4 space-y-3">
      {results.platform.cms.length > 0 && <div className="flex items-center gap-2 flex-wrap"><span className="text-gray-500">CMS:</span>{results.platform.cms.map((c, i) => <span key={i} className="px-2 py-1 bg-blue-100 text-blue-700 rounded text-sm">{c}</span>)}</div>}
      {results.platform.frameworks.length > 0 && <div className="flex items-center gap-2 flex-wrap"><span className="text-gray-500">Framework:</span>{results.platform.frameworks.map((f, i) => <span key={i} className="px-2 py-1 bg-green-100 text-green-700 rounded text-sm">{f}</span>)}</div>}
      {results.platform.analytics && results.platform.analytics.length > 0 && <div className="flex items-center gap-2 flex-wrap"><span className="text-gray-500">Analytics:</span>{results.platform.analytics.map((a, i) => <span key={i} className="px-2 py-1 bg-orange-100 text-orange-700 rounded text-sm">{a}</span>)}</div>}
      <div className="flex items-center gap-2"><span className="text-gray-500">Render:</span><span className={`px-2 py-1 rounded text-sm ${results.platform.isCSR ? 'bg-yellow-100 text-yellow-700' : 'bg-green-100 text-green-700'}`}>{results.platform.renderMethod}</span></div>
    </div>
    <TechStackBlock results={results} />
  </Section>
);

/* ─── AI Content ─────────────────────────────────────────────────────── */
const AI_LEVEL = {
  strong: { label: 'Strong AI-style signals', badge: 'bg-red-100 text-red-700', box: 'bg-red-50 border-red-200', text: 'text-red-700', color: '#ef4444' },
  moderate: { label: 'Some AI-style signals', badge: 'bg-yellow-100 text-yellow-700', box: 'bg-yellow-50 border-yellow-200', text: 'text-yellow-700', color: '#f59e0b' },
  low: { label: 'Few AI-style signals', badge: 'bg-green-100 text-green-700', box: 'bg-green-50 border-green-200', text: 'text-green-700', color: '#10b981' },
} as const;
const AI_EXPLANATION = {
  strong: 'Several independent signals point the same way: even rhythm, stock phrases and constructions language models favour. That is typical of unedited model output, but it is not proof: formulaic marketing copy written by people can look the same. Varied sentences, concrete details and your own voice help readers whoever wrote the draft.',
  moderate: 'Some signals are present, others are not. Common in edited model drafts and in formal or templated human writing alike. Look at the strongest signals below to see what drives the figure.',
  low: 'The text reads like human writing on these measures: varied rhythm and few stock phrases. A low figure does not prove human authorship; carefully edited model text can avoid every signal.',
} as const;
const LANG_NAMES: Record<string, string> = { en: 'English', de: 'German', es: 'Spanish', pt: 'Portuguese', ru: 'Russian', uk: 'Ukrainian', ka: 'Georgian' };

export const AiContentSection = ({ results, expanded, setExpanded }: SectionProps) => {
  const ai = results.content.aiStyle;
  // Reports saved before v1.2 only have the stock-phrase count.
  if (!ai) {
    return (
      <Section title="AI-Style Signals" icon={Icons.Brain} id="ai" expanded={expanded} setExpanded={setExpanded}>
        <div className="mt-4 p-4 bg-gray-50 border border-gray-200 rounded-lg text-sm text-gray-700">
          This report was saved by an older version, which only counted stock phrases ({results.content.aiPhrases.length} found, figure {results.content.aiScore}%). Run the audit again for the full AI-style analysis.
        </div>
      </Section>
    );
  }
  const style = ai.level ? AI_LEVEL[ai.level] : null;
  return (
    <Section title="AI-Style Signals" icon={Icons.Brain} id="ai" expanded={expanded} setExpanded={setExpanded}
      badge={style && ai.score !== null ? <span className={`px-2 py-0.5 rounded-full text-sm ${style.badge}`}>{ai.score}/100</span> : undefined}
    >
      <div className="mt-4">
        {ai.score === null || !style ? (
          <div className="p-4 bg-blue-50 border border-blue-200 rounded-lg">
            <div className="flex items-start gap-3">
              <span className="text-blue-600 mt-0.5"><Icons.Alert /></span>
              <div>
                <div className="font-medium text-blue-800">Not assessed</div>
                <div className="text-sm text-blue-700 mt-1">{ai.reason}</div>
                <div className="text-xs text-blue-600 mt-2">Available for {Object.values(LANG_NAMES).join(', ')}, from {150} words of running text.</div>
              </div>
            </div>
          </div>
        ) : (
          <>
            <div className="flex items-center gap-6">
              <div className="relative">
                <DonutChart value={ai.score} size={100} strokeWidth={10} color={style.color} />
                <div className="absolute inset-0 flex items-center justify-center"><span className="text-2xl font-bold">{ai.score}</span></div>
              </div>
              <div>
                <div className={`text-lg font-medium ${style.text}`}>{style.label}</div>
                <div className="text-sm text-gray-500 mt-1">
                  {LANG_NAMES[ai.language || ''] || ai.language} · {ai.wordsAnalyzed.toLocaleString('en')} words analysed · {ai.confidence} confidence · informational, not scored
                </div>
              </div>
            </div>

            <div className={`mt-4 p-4 rounded-lg border ${style.box}`}>
              <div className={`text-sm font-medium mb-1 ${style.text}`}>What does this mean?</div>
              <div className="text-sm text-gray-700">{AI_EXPLANATION[ai.level!]}</div>
            </div>

            <div className="mt-4">
              <div className="text-sm font-medium text-gray-700 mb-2">Signals</div>
              <div className="space-y-2">
                {ai.signals.map((s) => (
                  <div key={s.id} className="p-3 border border-gray-200 rounded-lg">
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-sm font-medium text-gray-800">{s.label}</span>
                      <span className="text-xs text-gray-500">weight {Math.round(s.weight * 100)}%</span>
                    </div>
                    <div className="mt-2 h-2 bg-gray-100 rounded-full overflow-hidden" role="img" aria-label={`${s.label}: ${s.strength} of 100`}>
                      <div className="h-full rounded-full" style={{ width: `${s.strength}%`, background: s.strength >= 60 ? '#ef4444' : s.strength >= 35 ? '#f59e0b' : '#10b981' }} />
                    </div>
                    <div className="mt-1 text-xs text-gray-600">{s.measured}</div>
                  </div>
                ))}
              </div>
            </div>

            {ai.phrases.length > 0 && (
              <div className="mt-4">
                <div className="text-sm font-medium text-gray-700 mb-2">Stock phrases found:</div>
                <div className="flex flex-wrap gap-2">
                  {ai.phrases.map((phrase, i) => (
                    <span key={i} className="px-3 py-1.5 bg-gray-100 border border-gray-200 rounded-full text-sm text-gray-700">{phrase}</span>
                  ))}
                </div>
              </div>
            )}

            <details className="mt-4">
              <summary className="cursor-pointer text-sm font-medium text-gray-600 hover:text-gray-800">How this works, and its limits</summary>
              <div className="mt-2 p-3 bg-gray-50 rounded-lg text-sm text-gray-600 space-y-2">
                <p>Five signals are measured on the running text (menus, buttons and footers are left out): how much sentence and paragraph length vary (people mix short and long; models keep them even), stock phrases models overuse, constructions such as &quot;It&apos;s not just X, it&apos;s Y&quot; or &quot;Whether you&apos;re ... or ...&quot; (plus the em dash, in English only), and how many sentences open with a connector such as &quot;Additionally&quot;. Signals that cannot be measured on a short page are left out and the others are re-weighted.</p>
                <div className="grid grid-cols-3 gap-2 mt-2">
                  <div className="p-2 bg-green-50 rounded text-center"><div className="font-bold text-green-700">0-34</div><div className="text-xs">Few signals</div></div>
                  <div className="p-2 bg-yellow-50 rounded text-center"><div className="font-bold text-yellow-700">35-59</div><div className="text-xs">Some signals</div></div>
                  <div className="p-2 bg-red-50 rounded text-center"><div className="font-bold text-red-700">60-100</div><div className="text-xs">Strong signals</div></div>
                </div>
                <p className="text-xs text-gray-500 mt-2"><strong>It does not prove who wrote the text.</strong> Calibrated on human writing (encyclopedia and travel-guide articles in all seven languages, essays, novels: 0-13) and model drafts (55-96). Templated marketing copy written by people can score in the middle, and edited model text can score low. Google does not penalise AI text as such; it demotes generic text that adds no information. The figure does not affect the score.</p>
              </div>
            </details>
          </>
        )}
      </div>
    </Section>
  );
};

/* ─── Trust ───────────────────────────────────────────────────────────── */
export const TrustSection = ({ results, expanded, setExpanded }: SectionProps) => (
  <Section title="Trust (E-E-A-T)" icon={Icons.Users} id="trust" expanded={expanded} setExpanded={setExpanded}>
    <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mt-4">
      <div className={`p-3 rounded-lg text-center ${results.trustSignals.hasAboutPage ? 'bg-green-50' : 'bg-gray-50'}`}>
        <div className={`text-2xl mb-1 ${results.trustSignals.hasAboutPage ? 'text-green-600' : 'text-gray-400'}`}>{results.trustSignals.hasAboutPage ? '✓' : '—'}</div>
        <div className="text-sm text-gray-600">About Page</div>
      </div>
      <div className={`p-3 rounded-lg text-center ${results.trustSignals.hasContactPage ? 'bg-green-50' : 'bg-gray-50'}`}>
        <div className={`text-2xl mb-1 ${results.trustSignals.hasContactPage ? 'text-green-600' : 'text-gray-400'}`}>{results.trustSignals.hasContactPage ? '✓' : '—'}</div>
        <div className="text-sm text-gray-600">Contact</div>
      </div>
      <div className={`p-3 rounded-lg text-center ${results.trustSignals.hasPrivacyPage ? 'bg-green-50' : 'bg-gray-50'}`}>
        <div className={`text-2xl mb-1 ${results.trustSignals.hasPrivacyPage ? 'text-green-600' : 'text-gray-400'}`}>{results.trustSignals.hasPrivacyPage ? '✓' : '—'}</div>
        <div className="text-sm text-gray-600">Privacy</div>
      </div>
      <div className={`p-3 rounded-lg text-center ${results.trustSignals.hasAuthor ? 'bg-green-50' : 'bg-gray-50'}`}>
        <div className={`text-2xl mb-1 ${results.trustSignals.hasAuthor ? 'text-green-600' : 'text-gray-400'}`}>{results.trustSignals.hasAuthor ? '✓' : '—'}</div>
        <div className="text-sm text-gray-600">Author</div>
      </div>
      <div className={`p-3 rounded-lg text-center ${results.trustSignals.socialLinksCount > 0 ? 'bg-green-50' : 'bg-gray-50'}`}>
        <div className={`text-2xl font-bold mb-1 ${results.trustSignals.socialLinksCount > 0 ? 'text-green-600' : 'text-gray-400'}`}>{results.trustSignals.socialLinksCount || '—'}</div>
        <div className="text-sm text-gray-600">Social Links</div>
      </div>
    </div>
    {results.trustSignals.socialPlatforms && results.trustSignals.socialPlatforms.length > 0 && (
      <div className="mt-4 flex items-center gap-2 flex-wrap">
        <span className="text-gray-500 text-sm">Social platforms:</span>
        {results.trustSignals.socialPlatforms.map((s, i) => <span key={i} className="px-2 py-1 rounded text-sm" style={{ backgroundColor: `${COLORS.highlight}15`, color: COLORS.highlight }}>{s}</span>)}
      </div>
    )}
  </Section>
);

/* ─── AI search (GEO) ────────────────────────────────────────────────── */
export const GeoSection = ({ results, expanded, setExpanded }: SectionProps) => {
  const geo = results.geo;
  if (!geo) return null;
  const purposeLabel = { search: 'AI search index', user: 'Fetches when a user asks', training: 'Model training' } as const;
  const blockedSearch = geo.aiCrawlers.filter((c) => c.allowed === false && c.purpose !== 'training').length;
  return (
    <Section title="AI Search (GEO)" icon={Icons.Brain} id="geo" expanded={expanded} setExpanded={setExpanded}
      badge={<span className={`px-2 py-0.5 rounded-full text-sm ${blockedSearch || geo.snippet.nosnippet ? 'bg-red-100 text-red-700' : 'bg-green-100 text-green-700'}`}>{blockedSearch || geo.snippet.nosnippet ? 'Restricted' : 'Open'}</span>}>
      <div className="mt-4 space-y-4">
        <div>
          <div className="text-sm font-medium text-gray-700 mb-2">AI crawlers allowed by robots.txt for this page</div>
          {!geo.robotsTxtChecked ? (
            <p className="text-sm text-gray-500">robots.txt was not checked (pasted HTML or not reachable).</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr className="text-left text-gray-500"><th className="py-1 pr-4">Agent</th><th className="py-1 pr-4">Owner</th><th className="py-1 pr-4">Purpose</th><th className="py-1">Access</th></tr></thead>
                <tbody>
                  {geo.aiCrawlers.map((c) => (
                    <tr key={c.agent} className="border-t border-gray-100">
                      <td className="py-1 pr-4 font-mono text-xs">{c.agent}</td>
                      <td className="py-1 pr-4">{c.owner}</td>
                      <td className="py-1 pr-4 text-gray-600">{purposeLabel[c.purpose]}</td>
                      <td className="py-1">{c.allowed ? <span className="text-green-700">Allowed</span> : <span className={c.purpose === 'training' ? 'text-gray-600' : 'text-red-700 font-medium'}>Blocked</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="text-xs text-gray-500 mt-2">Search and user agents decide whether AI assistants can cite this page. Blocking training crawlers is a separate choice and does not affect citations. robots.txt only; a firewall or CDN can still block these agents.</p>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className={`p-3 rounded-lg ${geo.snippet.nosnippet || geo.snippet.maxSnippet === 0 ? 'bg-red-50' : 'bg-green-50'}`}>
            <div className="text-sm font-medium text-gray-800">Snippets</div>
            <div className="text-xs text-gray-600 mt-1">{geo.snippet.nosnippet || geo.snippet.maxSnippet === 0 ? 'Switched off: AI Overviews cannot quote this page' : geo.snippet.maxSnippet !== null ? `max-snippet:${geo.snippet.maxSnippet}` : 'No limit'}</div>
          </div>
          <div className="p-3 rounded-lg bg-gray-50">
            <div className="text-sm font-medium text-gray-800">data-nosnippet</div>
            <div className="text-xs text-gray-600 mt-1">{geo.snippet.dataNosnippet} element(s) excluded from snippets</div>
          </div>
          <div className={`p-3 rounded-lg ${results.platform.isCSR ? 'bg-red-50' : 'bg-green-50'}`}>
            <div className="text-sm font-medium text-gray-800">Content without JavaScript</div>
            <div className="text-xs text-gray-600 mt-1">{results.content.wordCount} words in the HTML as served{results.platform.isCSR ? ': the page needs JavaScript, which most AI crawlers do not run' : ''}</div>
          </div>
        </div>

        {geo.businessNames.length > 0 && (
          <div>
            <div className="text-sm font-medium text-gray-700 mb-2">Business name by source</div>
            <ul className="text-sm space-y-1">
              {geo.businessNames.map((n, i) => <li key={i}><span className="text-gray-500">{n.source}:</span> {n.name}</li>)}
            </ul>
            {geo.nameConflicts.length > 0 && <div className="mt-2 p-2 bg-yellow-50 border border-yellow-200 rounded text-xs text-yellow-900">{geo.nameConflicts.join('. ')}.</div>}
          </div>
        )}

        {(geo.blockedTrustPages.length > 0 || geo.schemaPageMismatches.length > 0 || geo.llmsDuplicateDescriptions.length > 0 || geo.authorArchivesBlocked) && (
          <div>
            <div className="text-sm font-medium text-gray-700 mb-2">Cross-checks</div>
            <ul className="text-sm text-gray-700 space-y-1">
              {geo.blockedTrustPages.map((b, i) => <li key={`b${i}`}>• robots.txt blocks the {b.kind} page <span className="break-all">{b.href}</span></li>)}
              {geo.authorArchivesBlocked && geo.blockedTrustPages.length === 0 && <li>• robots.txt blocks WordPress author archives (/author/)</li>}
              {geo.schemaPageMismatches.map((m, i) => <li key={`m${i}`}>• {m}</li>)}
              {geo.llmsDuplicateDescriptions.map((d, i) => <li key={`l${i}`}>• llms.txt gives these pages the same description: {d}</li>)}
            </ul>
          </div>
        )}
      </div>
    </Section>
  );
};

