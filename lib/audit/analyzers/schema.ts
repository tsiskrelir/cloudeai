// lib/audit/analyzers/schema.ts
import { PATTERNS } from '../../checks/patterns';
import type { SchemaItem, SchemaData } from '../types';

const normalizeSchemaType = (typeValue: unknown): string[] => {
  if (!typeValue) return [];
  if (Array.isArray(typeValue)) {
    return typeValue.flatMap((value) => normalizeSchemaType(value));
  }
  if (typeof typeValue === 'string') {
    const trimmed = typeValue.trim();
    if (!trimmed) return [];
    const withoutUrl = trimmed.replace(/^https?:\/\/schema\.org\//i, '');
    const withoutNamespace = withoutUrl.includes(':') ? withoutUrl.split(':').pop() || withoutUrl : withoutUrl;
    const normalized = withoutNamespace.split('/').pop() || withoutNamespace;
    return [normalized];
  }
  return [];
};

const extractSchemaItems = (data: unknown): unknown[] => {
  if (!data) return [];
  if (Array.isArray(data)) {
    return data.flatMap((entry) => extractSchemaItems(entry));
  }
  if (typeof data === 'object' && data !== null && '@graph' in data) {
    const graph = (data as { '@graph'?: unknown })['@graph'];
    if (Array.isArray(graph)) {
      return graph;
    }
  }
  return [data];
};

export function analyzeSchema(doc: Document): SchemaData {
  const schemaScripts = doc.querySelectorAll('script[type="application/ld+json"]');
  const schemas: SchemaItem[] = [];
  const types: string[] = [];
  let invalid = 0, missingContext = 0;

  schemaScripts.forEach((script, index) => {
    try {
      const data = JSON.parse(script.textContent || '');
      const items = extractSchemaItems(data);
      const rootContext = typeof data === 'object' && data !== null ? (data as { '@context'?: unknown })['@context'] : undefined;
      items.forEach((item, itemIndex) => {
        const itemRecord = item as Record<string, unknown>;
        const normalizedTypes = normalizeSchemaType(itemRecord['@type']);
        const typeLabel = normalizedTypes.length ? normalizedTypes.join(', ') : 'Unknown';
        normalizedTypes.forEach((type) => types.push(type));
        const schemaIssues: string[] = [];
        const hasContext = !!itemRecord['@context'] || !!rootContext;
        if (!hasContext) { missingContext++; schemaIssues.push('Missing @context'); }
        const requirementsList = normalizedTypes
          .map((type) => PATTERNS.SCHEMA_REQUIREMENTS[type])
          .filter(Boolean);
        if (requirementsList.length > 0) {
          const requiredFields = new Set<string>();
          const needsOneOf = new Set<string>();
          requirementsList.forEach((requirements) => {
            requirements?.required?.forEach((field) => requiredFields.add(field));
            requirements?.needsOneOf?.forEach((field) => needsOneOf.add(field));
          });
          requiredFields.forEach((field) => { if (!itemRecord[field]) schemaIssues.push(`Missing: ${field}`); });
          if (needsOneOf.size > 0 && !Array.from(needsOneOf).some((field) => itemRecord[field])) {
            schemaIssues.push(`Needs one of: ${Array.from(needsOneOf).join(', ')}`);
          }
        }
        schemas.push({ index: `${index + 1}${items.length > 1 ? `.${itemIndex + 1}` : ''}`, type: typeLabel, valid: schemaIssues.length === 0, issues: schemaIssues });
      });
    } catch { invalid++; schemas.push({ index: `${index + 1}`, type: 'Invalid JSON', valid: false, issues: ['Invalid JSON syntax'] }); }
  });

  return { count: schemas.length, types: [...new Set(types)], valid: schemas.filter((s) => s.valid).length, invalid, details: schemas, missingContext, hasWebSiteSearch: types.includes('WebSite'), hasBreadcrumb: types.includes('BreadcrumbList'), hasOrganization: types.includes('Organization') || types.includes('LocalBusiness'), hasFAQ: types.includes('FAQPage'), hasHowTo: types.includes('HowTo') };
}
