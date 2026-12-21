// lib/audit/analyzers/schema.ts
//
// JSON-LD validation in three tiers:
//   errors   - invalid JSON, invalid values, or a property Google requires for
//              the rich result this type is meant for;
//   warnings - Google-recommended properties missing, plain-string authors,
//              relative URLs, references to nodes that are not on the page;
//   notes    - retired rich results and deprecated types.
// Rules live in lib/checks/schemaRules.ts.
import {
  SCHEMA_TYPE_RULES, SCHEMA_RULES_DATE, DEPRECATED_SCHEMA_TYPES, LOCAL_BUSINESS_SUBTYPES, OWNER_ENTITY_TYPES,
  DATE_PROPERTIES, URL_PROPERTIES, type TypeRule,
} from '../../checks/schemaRules';
import type { SchemaItem, SchemaData } from '../types';

type Node = Record<string, unknown>;

const normalizeSchemaType = (typeValue: unknown): string[] => {
  if (!typeValue) return [];
  if (Array.isArray(typeValue)) return typeValue.flatMap((value) => normalizeSchemaType(value));
  if (typeof typeValue === 'string') {
    const trimmed = typeValue.trim();
    if (!trimmed) return [];
    const withoutUrl = trimmed.replace(/^https?:\/\/schema\.org\//i, '');
    const withoutNamespace = withoutUrl.includes(':') ? withoutUrl.split(':').pop() || withoutUrl : withoutUrl;
    return [withoutNamespace.split('/').pop() || withoutNamespace];
  }
  return [];
};

const isNode = (v: unknown): v is Node => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Top-level items of a JSON-LD block: arrays and @graph are flattened. */
const extractSchemaItems = (data: unknown): unknown[] => {
  if (!data) return [];
  if (Array.isArray(data)) return data.flatMap((entry) => extractSchemaItems(entry));
  if (isNode(data) && Array.isArray(data['@graph'])) return data['@graph'] as unknown[];
  return [data];
};

/** Every @id defined anywhere in the data, and every bare {"@id": ...} reference. */
function collectIds(value: unknown, defined: Set<string>, referenced: Set<string>) {
  if (Array.isArray(value)) { value.forEach((v) => collectIds(v, defined, referenced)); return; }
  if (!isNode(value)) return;
  const id = typeof value['@id'] === 'string' ? value['@id'] : null;
  const keys = Object.keys(value);
  if (id) {
    if (keys.length === 1) referenced.add(id);
    else defined.add(id);
  }
  keys.forEach((k) => { if (k !== '@id') collectIds(value[k], defined, referenced); });
}

const isEmpty = (v: unknown) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '') || (Array.isArray(v) && v.length === 0);

const ISO_DATE = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

const stringsOf = (v: unknown): string[] => {
  if (typeof v === 'string') return [v];
  if (Array.isArray(v)) return v.flatMap(stringsOf);
  return [];
};

function rulesFor(types: string[]): TypeRule[] {
  return types.flatMap((t) => {
    const rules: TypeRule[] = [];
    if (SCHEMA_TYPE_RULES[t]) rules.push(SCHEMA_TYPE_RULES[t]);
    else if (LOCAL_BUSINESS_SUBTYPES.has(t)) rules.push(SCHEMA_TYPE_RULES.LocalBusiness);
    return rules;
  });
}

/** Position of a JSON.parse error as "line X, column Y" when the engine reports an offset. */
function describeParseError(text: string, error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const pos = message.match(/position (\d+)/);
  if (!pos) return message;
  const offset = Number(pos[1]);
  const before = text.slice(0, offset);
  const line = before.split('\n').length;
  const column = offset - before.lastIndexOf('\n');
  const near = text.slice(Math.max(0, offset - 25), offset + 15).replace(/\s+/g, ' ');
  return `${message.replace(/\s*\(line \d+ column \d+\)/, '')} (line ${line}, column ${column}, near "${near}")`;
}

function validateItem(node: Node, types: string[], definedIds: Set<string>): Pick<SchemaItem, 'errors' | 'warnings' | 'notes' | 'richResult'> {
  const errors: string[] = [];
  const warnings: string[] = [];
  const notes: string[] = [];
  // A required property that is missing, or present with an invalid value.
  let requiredFailed = false;

  const rules = rulesFor(types);
  const requiredProps = new Set(rules.flatMap((r) => [...(r.required ?? []), ...(r.needsOneOf ?? [])]));
  const primary = rules.find((r) => r.feature) ?? rules[0];
  for (const rule of rules) {
    rule.required?.forEach((field) => { if (isEmpty(node[field])) { requiredFailed = true; errors.push(`Missing ${field} (required by Google for ${rule.feature ?? 'this type'})`); } });
    if (rule.needsOneOf && !rule.needsOneOf.some((f) => !isEmpty(node[f]))) {
      requiredFailed = true;
      errors.push(`Needs one of: ${rule.needsOneOf.join(', ')} (required by Google for ${rule.feature})`);
    }
    rule.recommended?.forEach((field) => { if (isEmpty(node[field])) warnings.push(`Missing ${field} (recommended)`); });
    if (rule.status === 'retired' && rule.note) notes.push(rule.note);
  }

  for (const prop of DATE_PROPERTIES) {
    for (const value of stringsOf(node[prop])) {
      if (ISO_DATE.test(value.trim())) continue;
      if (requiredProps.has(prop)) requiredFailed = true;
      errors.push(`${prop} "${value.slice(0, 40)}" is not an ISO 8601 date (e.g. 2026-05-07 or 2026-05-07T09:00:00+02:00)`);
    }
  }
  for (const prop of URL_PROPERTIES) {
    for (const value of stringsOf(node[prop])) {
      if (!/^https?:\/\//i.test(value.trim())) warnings.push(`${prop} "${value.slice(0, 60)}" is not an absolute URL`);
    }
  }
  for (const value of stringsOf(node.author)) {
    warnings.push(`author is the plain text "${value.slice(0, 40)}": use a Person or Organization object (with url or @id) so the author can be identified`);
  }

  types.forEach((t) => { if (DEPRECATED_SCHEMA_TYPES[t]) notes.push(`${t} is deprecated: use ${DEPRECATED_SCHEMA_TYPES[t]}.`); });

  // A bare reference inside this item to a node that is not on the page.
  const refs = new Set<string>();
  collectIds(Object.fromEntries(Object.entries(node).filter(([k]) => k !== '@id')), new Set(), refs);
  refs.forEach((ref) => {
    if (!definedIds.has(ref)) warnings.push(`References @id "${ref.slice(0, 80)}", which is not defined on this page`);
  });

  const richResult = primary?.feature
    ? { feature: primary.feature, status: requiredFailed && primary.status === 'eligible' ? 'missing-required' as const : primary.status ?? 'eligible' }
    : undefined;

  return { errors, warnings, notes, richResult };
}

export function analyzeSchema(doc: Document): SchemaData {
  const schemaScripts = Array.from(doc.querySelectorAll('script[type="application/ld+json" i]'));
  const parsed: { index: number; data: unknown }[] = [];
  const schemas: SchemaItem[] = [];
  let parseErrors = 0, missingContext = 0;

  schemaScripts.forEach((script, index) => {
    const text = script.textContent || '';
    try {
      parsed.push({ index, data: JSON.parse(text) });
    } catch (error) {
      parseErrors++;
      schemas.push({ index: `${index + 1}`, type: 'Invalid JSON', valid: false, errors: [`JSON syntax error: ${describeParseError(text, error)}. Google ignores this whole block.`], warnings: [], notes: [] });
    }
  });

  const definedIds = new Set<string>();
  parsed.forEach(({ data }) => collectIds(data, definedIds, new Set()));

  const types: string[] = [];
  const owners: { type: string; id: string | null; name: string; refs: Set<string> }[] = [];

  parsed.forEach(({ index, data }) => {
    const items = extractSchemaItems(data);
    const rootContext = isNode(data) ? data['@context'] : undefined;
    items.forEach((item, itemIndex) => {
      if (!isNode(item)) return;
      const itemTypes = normalizeSchemaType(item['@type']);
      // A bare {"@id": "..."} entry in a graph is a link, not an entity.
      if (itemTypes.length === 0 && Object.keys(item).every((k) => k === '@id')) return;
      itemTypes.forEach((t) => types.push(t));

      const result = validateItem(item, itemTypes, definedIds);
      if (!item['@context'] && !rootContext) { missingContext++; result.errors.unshift('Missing @context (should be "https://schema.org")'); }
      if (itemTypes.length === 0) result.errors.unshift('Missing @type');

      if (itemTypes.some((t) => OWNER_ENTITY_TYPES.has(t))) {
        // Every @id this entity points to, as a bare reference or an embedded node.
        const refs = new Set<string>();
        collectIds(Object.fromEntries(Object.entries(item).filter(([k]) => k !== '@id')), refs, refs);
        owners.push({ type: itemTypes.join(', '), id: typeof item['@id'] === 'string' ? item['@id'] : null, name: typeof item.name === 'string' ? item.name.trim() : '', refs });
      }

      schemas.push({
        index: `${index + 1}${items.length > 1 ? `.${itemIndex + 1}` : ''}`,
        type: itemTypes.length ? itemTypes.join(', ') : 'Unknown',
        id: typeof item['@id'] === 'string' ? item['@id'] : undefined,
        valid: result.errors.length === 0,
        ...result,
      });
    });
  });

  // Several owner entities (Organization, LegalService, ...) that are not tied
  // together with @id read as different businesses to a machine. Entities that
  // reference each other (parentOrganization, department, ...) or share an @id
  // count as one group.
  const duplicateEntities: string[] = [];
  if (owners.length > 1) {
    const parent = owners.map((_, i) => i);
    const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
    const union = (a: number, b: number) => { parent[find(a)] = find(b); };
    owners.forEach((a, i) => owners.forEach((b, j) => {
      if (j <= i) return;
      const sameEntity = a.id ? a.id === b.id : !b.id && a.type === b.type && a.name === b.name;
      if (sameEntity || (b.id && a.refs.has(b.id)) || (a.id && b.refs.has(a.id))) union(i, j);
    }));
    const groups = new Set(owners.map((_, i) => find(i)));
    const names = new Set(owners.map((o) => o.name.toLowerCase()).filter(Boolean));
    if (groups.size > 1) {
      duplicateEntities.push(`${groups.size} unlinked business entities (${owners.map((o) => `${o.type}${o.name ? ` "${o.name}"` : ''}`).join('; ')})${names.size > 1 ? ' with different names' : ''}. Merge them into one entity, or give each an @id and link them (e.g. parentOrganization), so search engines see one business.`);
    }
  }

  const uniqueTypes = [...new Set(types)];
  const retiredFeatures = [...new Set(schemas.filter((s) => s.richResult?.status === 'retired').map((s) => s.richResult!.feature))];
  const deprecatedTypes = uniqueTypes.filter((t) => DEPRECATED_SCHEMA_TYPES[t]).map((t) => ({ type: t, replacement: DEPRECATED_SCHEMA_TYPES[t] }));

  return {
    count: schemas.length,
    types: uniqueTypes,
    valid: schemas.filter((s) => s.valid).length,
    invalid: schemas.filter((s) => !s.valid).length,
    parseErrors,
    withWarnings: schemas.filter((s) => s.warnings.length > 0).length,
    details: schemas,
    missingContext,
    duplicateEntities,
    retiredFeatures,
    deprecatedTypes,
    rulesDate: SCHEMA_RULES_DATE,
    hasWebSiteSearch: schemas.some((s) => s.type.includes('WebSite')) && /"SearchAction"/.test(JSON.stringify(parsed.map((p) => p.data))),
    hasBreadcrumb: uniqueTypes.includes('BreadcrumbList'),
    hasOrganization: uniqueTypes.some((t) => OWNER_ENTITY_TYPES.has(t)),
    hasFAQ: uniqueTypes.includes('FAQPage'),
    hasHowTo: uniqueTypes.includes('HowTo'),
  };
}
