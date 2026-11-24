import { CONNECTOR_LIMITS } from './constants.js';
import {
  MCP_DISCOVERY_LEXICON_LANGUAGES,
  MCP_DISCOVERY_QUERY_CONCEPTS,
  MCP_DISCOVERY_QUERY_AUDIT_LOG_FORMS,
  MCP_DISCOVERY_QUERY_COURTESY,
  MCP_DISCOVERY_QUERY_NEGATIVES,
  MCP_DISCOVERY_QUERY_VOCABULARY,
  type McpDiscoveryLexiconLanguage,
  type McpDiscoveryQueryConcept,
} from './mcp-tool-query-lexicon.js';
export { MCP_DISCOVERY_LEXICON_LANGUAGES, type McpDiscoveryLexiconLanguage } from './mcp-tool-query-lexicon.js';

export const MCP_DISCOVERY_QUERY_VERSION = 'guildcontrol-mcp-discovery-query.v1' as const;
export const MCP_DISCOVERY_QUERY_LIMITS = Object.freeze({ queryCharacters: CONNECTOR_LIMITS.toolDiscoveryQueryCharacters, normalizedCharacters: 800, aliases: 1024, aliasCodePoints: 64, canonicalTerms: 64, unknownUnits: 200, languages: 8 });
export type McpDiscoveryQueryUnit = Readonly<{ kind: 'literal' | 'alias'; value: string }> | Readonly<{ kind: 'unknown'; ordinal: number }>;
export interface McpDiscoveryQueryEvidence {
  readonly version: typeof MCP_DISCOVERY_QUERY_VERSION;
  readonly mode: 'curated-aliases' | 'unrecognized';
  readonly lexicons: readonly McpDiscoveryLexiconLanguage[];
  readonly matchedAliasCount: number;
  readonly literalTermCount: number;
  readonly unknownScriptUnits: number;
}
export type PreparedMcpDiscoveryQuery = Readonly<{ mode: 'legacy'; evidence: null }> | Readonly<{
  mode: 'curated-aliases' | 'unrecognized';
  scoringQuery: string;
  units: readonly McpDiscoveryQueryUnit[];
  evidence: McpDiscoveryQueryEvidence;
  readOnlyIntent: boolean;
}>;

type Entry = Readonly<{ text: string; kind: 'alias' | 'courtesy' | 'negative'; concept: McpDiscoveryQueryConcept | null; extraTerms?: readonly string[]; languages: readonly McpDiscoveryLexiconLanguage[] }>;
const LEGACY = Object.freeze({ mode: 'legacy', evidence: null } as const);
const UNKNOWN_SCORING_UNIT = '\ufffd';
const ENGLISH_IDENTITIES = new Set(['read', 'list', 'recent', 'search', 'create', 'build', 'delete', 'assign', 'send', 'edit', 'message', 'messages', 'channel', 'channels', 'role', 'roles', 'member', 'members', 'guild', 'guilds', 'event', 'events', 'audit', 'permission', 'permissions', 'pin', 'pins', 'invite', 'invites', 'invitation', 'invitations', 'automod', 'server', 'servers']);
const WRITE_TERMS = new Set(['create', 'build', 'delete', 'assign', 'send', 'edit', 'update', 'change', 'set', 'remove', 'destroy', 'provision', 'modify', 'configure']);
const READ_TERMS = new Set(['read', 'list', 'search']);
const LATIN_BOUNDARY = /[\p{Script=Latin}\p{N}_]/u;
const ASCII_WORD = /[a-z0-9_]/u;

function invalidQuery(): never { throw new Error('Invalid bounded discovery query'); }
function normalize(value: string): string {
  return value.normalize('NFKC').toLowerCase().replace(/\p{Script=Latin}[\p{Script=Latin}\p{M}]*/gu, (run) => run.normalize('NFKD').replace(/\p{M}/gu, '')).replace(/[\p{P}\p{Z}\s]/gu, (character) => character === '_' ? character : ' ').replace(/ +/gu, ' ').trim();
}
function boundedMatch(text: string, offset: number, entry: Entry): boolean {
  if (!text.startsWith(entry.text, offset)) return false;
  const end = offset + entry.text.length;
  const characters = Array.from(entry.text);
  const previous = Array.from(text.slice(0, offset)).at(-1) || '';
  const next = end < text.length ? String.fromCodePoint(text.codePointAt(end)!) : '';
  return !(LATIN_BOUNDARY.test(characters[0]!) && LATIN_BOUNDARY.test(previous)) && !(LATIN_BOUNDARY.test(characters.at(-1)!) && LATIN_BOUNDARY.test(next));
}
function compileEntries(): readonly Entry[] {
  const auditLogForms = new Set(MCP_DISCOVERY_QUERY_AUDIT_LOG_FORMS.map(normalize));
  const surfaceKinds = new Map<string, Entry['kind']>();
  const entries = new Map<string, { text: string; kind: Entry['kind']; concept: McpDiscoveryQueryConcept | null; extraTerms?: readonly string[]; languages: Set<McpDiscoveryLexiconLanguage> }>();
  function add(surface: string, kind: Entry['kind'], concept: McpDiscoveryQueryConcept | null, language: McpDiscoveryLexiconLanguage): void {
    const text = normalize(surface);
    if (!text) return;
    if ([...text].length > MCP_DISCOVERY_QUERY_LIMITS.aliasCodePoints) invalidQuery();
    if (kind === 'alias' && ENGLISH_IDENTITIES.has(text)) return;
    const previousKind = surfaceKinds.get(text);
    if (previousKind !== undefined && previousKind !== kind) invalidQuery();
    surfaceKinds.set(text, kind);
    const key = `${kind}:${text}`;
    const existing = entries.get(key);
    if (existing) {
      if (existing.concept !== concept) invalidQuery();
      existing.languages.add(language);
    } else entries.set(key, { text, kind, concept, languages: new Set([language]) });
  }
  for (const language of MCP_DISCOVERY_LEXICON_LANGUAGES) {
    const vocabulary = MCP_DISCOVERY_QUERY_VOCABULARY[language];
    if (vocabulary.length !== MCP_DISCOVERY_QUERY_CONCEPTS.length) invalidQuery();
    vocabulary.forEach((forms, index) => { for (const form of forms.split('|')) add(form, 'alias', MCP_DISCOVERY_QUERY_CONCEPTS[index]!, language); });
    for (const form of MCP_DISCOVERY_QUERY_COURTESY[language]) add(form, 'courtesy', null, language);
    for (const form of MCP_DISCOVERY_QUERY_NEGATIVES[language]) add(form, 'negative', null, language);
  }
  if (entries.size > MCP_DISCOVERY_QUERY_LIMITS.aliases) invalidQuery();
  return Object.freeze([...entries.values()].map((entry) => Object.freeze({ ...entry, ...(entry.kind === 'alias' && entry.concept === 'audit' && auditLogForms.has(entry.text) ? { extraTerms: Object.freeze(['log']) } : {}), languages: Object.freeze(MCP_DISCOVERY_LEXICON_LANGUAGES.filter((language) => entry.languages.has(language))) })).sort((a, b) => b.text.length - a.text.length || (a.text < b.text ? -1 : a.text > b.text ? 1 : 0)));
}
const ENTRIES = compileEntries();
const ALIASES = ENTRIES.filter((entry) => entry.kind === 'alias');
const NEGATIVES: readonly Entry[] = Object.freeze([
  ...ENTRIES.filter((entry) => entry.kind === 'negative'),
  ...['do not', "don't", 'not', 'never', 'without'].map((text): Entry => Object.freeze({ text: normalize(text), kind: 'negative', concept: null, languages: Object.freeze([]) })),
].sort((a, b) => b.text.length - a.text.length || (a.text < b.text ? -1 : a.text > b.text ? 1 : 0)));
const SCAN_ENTRIES = ENTRIES.filter((entry) => entry.kind !== 'negative');

const PRIMARY_ENTITIES = new Map(['role', 'message', 'channel', 'member', 'event', 'audit', 'invite', 'permission', 'pin', 'automod'].flatMap((term) => [[term, term], [`${term}s`, term]]));

function orderReadSegments(units: readonly McpDiscoveryQueryUnit[]): McpDiscoveryQueryUnit[] {
  const ordered: McpDiscoveryQueryUnit[] = [];
  let segment: McpDiscoveryQueryUnit[] = [];
  function flush(): void {
    const searchable = segment.filter((unit): unit is Extract<McpDiscoveryQueryUnit, { value: string }> => unit.kind !== 'unknown');
    const actions = searchable.filter((unit) => READ_TERMS.has(unit.value));
    const entities = searchable.filter((unit) => PRIMARY_ENTITIES.has(unit.value));
    const guild = searchable.find((unit) => unit.value === 'guild');
    if (actions.length === 1 && new Set(entities.map((unit) => PRIMARY_ENTITIES.get(unit.value))).size === 1 && guild) {
      const primary = entities[0]!;
      const log = primary.value === 'audit' ? searchable.find((unit) => unit.value === 'log') : undefined;
      const front = [actions[0]!, primary, ...(log ? [log] : []), guild];
      ordered.push(...front, ...segment.filter((unit) => !front.some((frontUnit) => frontUnit === unit)));
    } else ordered.push(...segment);
    segment = [];
  }
  for (const unit of units) {
    if (unit.kind === 'unknown') { flush(); ordered.push(unit); } else segment.push(unit);
  }
  flush();
  return ordered;
}

export function prepareMcpDiscoveryQuery(query: string | undefined): PreparedMcpDiscoveryQuery {
  if (query === undefined) return LEGACY;
  if (typeof query !== 'string' || query.length > MCP_DISCOVERY_QUERY_LIMITS.queryCharacters) invalidQuery();
  if (/^[a-z0-9_]+$/iu.test(query) && query.includes('_') && /[a-z0-9]/iu.test(query)) return LEGACY;
  const text = normalize(query);
  if (text.length > MCP_DISCOVERY_QUERY_LIMITS.normalizedCharacters) invalidQuery();
  const units: McpDiscoveryQueryUnit[] = [];
  const languages = new Set<McpDiscoveryLexiconLanguage>();
  let matchedAliasCount = 0;
  let literalTermCount = 0;
  let unknownScriptUnits = 0;
  let recognized = false;
  let termOverflow = false;
  let negative = false;
  const emittedTerms = new Set<string>();
  const emittedAliasConcepts = new Set<string>();
  function emit(kind: 'literal' | 'alias', value: string): void {
    if (emittedTerms.has(value)) return;
    if (emittedTerms.size >= MCP_DISCOVERY_QUERY_LIMITS.canonicalTerms) termOverflow = true;
    emittedTerms.add(value);
    units.push(Object.freeze({ kind, value }));
    if (kind === 'literal') literalTermCount++;
  }
  for (let offset = 0; offset < text.length;) {
    if (text[offset] === ' ') { offset++; continue; }
    const alias = ALIASES.find((entry) => boundedMatch(text, offset, entry));
    if (alias) {
      recognized = true;
      for (const language of alias.languages) languages.add(language);
      const before = emittedTerms.size;
      emit('alias', alias.concept!);
      for (const term of alias.extraTerms || []) emit('alias', term);
      if (emittedTerms.size > before && !emittedAliasConcepts.has(alias.concept!)) {
        emittedAliasConcepts.add(alias.concept!);
        matchedAliasCount++;
      }
      offset += alias.text.length;
      continue;
    }
    const entry = SCAN_ENTRIES.find((candidate) => boundedMatch(text, offset, candidate));
    if (entry) { offset += entry.text.length; continue; }
    const negation = NEGATIVES.find((candidate) => boundedMatch(text, offset, candidate));
    if (negation) {
      negative = true;
      for (const language of negation.languages) languages.add(language);
      offset += negation.text.length;
      continue;
    }
    if (ASCII_WORD.test(text[offset]!)) {
      let end = offset + 1;
      while (end < text.length && ASCII_WORD.test(text[end]!)) end++;
      const word = text.slice(offset, end);
      if (/[a-z0-9]/u.test(word)) emit('literal', word);
      offset = end;
    } else {
      if (unknownScriptUnits >= MCP_DISCOVERY_QUERY_LIMITS.unknownUnits) invalidQuery();
      units.push(Object.freeze({ kind: 'unknown', ordinal: unknownScriptUnits++ }));
      do {
        const codePoint = text.codePointAt(offset)!;
        offset += codePoint > 0xffff ? 2 : 1;
      } while (offset < text.length && text[offset] !== ' ' && !ASCII_WORD.test(text[offset]!) && !ENTRIES.some((entry) => boundedMatch(text, offset, entry)));
    }
  }
  // English normalization and ranking stay owned by the legacy catalog
  if (!recognized && /[a-z0-9]/u.test(text) && unknownScriptUnits === 0) return LEGACY;
  if (termOverflow) invalidQuery();
  const mode = (recognized || literalTermCount > 0) && !negative ? 'curated-aliases' : 'unrecognized';
  const terms = units.filter((unit): unit is Extract<McpDiscoveryQueryUnit, { value: string }> => unit.kind !== 'unknown').map((unit) => unit.value);
  const readOnlyIntent = mode === 'curated-aliases' && terms.some((term) => READ_TERMS.has(term)) && !terms.some((term) => WRITE_TERMS.has(term));
  const selectedUnits = Object.freeze(mode === 'unrecognized' ? [] : readOnlyIntent ? orderReadSegments(units) : units);
  const evidence = Object.freeze({
    version: MCP_DISCOVERY_QUERY_VERSION,
    mode,
    lexicons: Object.freeze(MCP_DISCOVERY_LEXICON_LANGUAGES.filter((language) => languages.has(language))),
    matchedAliasCount: mode === 'unrecognized' ? 0 : matchedAliasCount,
    literalTermCount: mode === 'unrecognized' ? 0 : literalTermCount,
    unknownScriptUnits,
  });
  return Object.freeze({
    mode,
    scoringQuery: selectedUnits.map((unit) => unit.kind === 'unknown' ? UNKNOWN_SCORING_UNIT : unit.value).join(' '),
    units: selectedUnits,
    evidence,
    readOnlyIntent,
  });
}
