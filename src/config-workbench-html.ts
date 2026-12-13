import { createHash } from "node:crypto"
import {
  lstat,
  realpath,
} from "node:fs/promises"
import {
  basename,
  dirname,
} from "node:path"

import {
  CONFIG_DOCUMENT_SCHEMA_ID,
  CONFIG_DOCUMENT_SCHEMA_VERSION,
  CONFIG_SCOPE_GROUP_LIMITS,
  connectorConfigFields,
  connectorConfigJsonSchema,
  type ConfigDocumentField,
  type ConnectorConfigDocument,
} from "./config-document.js"
import {
  resolveConnectorConfigFile,
  showConnectorConfigFile,
  validateConnectorConfigDocumentPolicy,
} from "./config-operator.js"
import { CONNECTOR_CLI_COMMAND, CONNECTOR_VERSION, MCP_TOOLSET_NAMES } from "./constants.js"
import { GUIDE_SHELL_ARGUMENT } from "./guide-command.js"
import { ConfigurationError } from "./errors.js"
import {
  DEFAULT_EXCLUSIVE_PRIVATE_FILE_SYSTEM,
  resolveExclusivePrivateFile,
  writeExclusivePrivateFile,
  type ExclusivePrivateFileSystem,
} from "./exclusive-private-file.js"
import { stableString } from "./normalize.js"

export const CONFIG_WORKBENCH_HTML_FORMAT = "guildcontrol.config-workbench-html.v1"
export const CONFIG_WORKBENCH_HTML_SCHEMA_VERSION = 2

const CONFIG_WORKBENCH_TOP_LEVEL_ORDER = Object.freeze([
  "$schema",
  "capabilities",
  "credential",
  "gateway",
  "groups",
  "identity",
  "limits",
  "name",
  "notifications",
  "observability",
  "readScope",
  "runtime",
  "schemaVersion",
  "scopes",
  "storage",
  "threads",
  "tools",
] as const)

const CONFIG_WORKBENCH_GROUPS = Object.freeze([
  { description: "Format, policy name, external credential reference, and immutable Discord identity", id: "identity", label: "Identity and format" },
  { description: "Exact guild boundary and optional exact channel boundary", id: "read", label: "Read boundary" },
  { description: "Reusable typed names that expand to exact Discord IDs during validation", id: "aliases", label: "Scope groups" },
  { description: "Explicit mention and child-thread behavior", id: "behavior", label: "Behavior" },
  { description: "Advertised MCP surface and risk-separated toolsets", id: "tools", label: "Tool surface" },
  { description: "Optional privacy-safe real-time connection and bounded event memory", id: "gateway", label: "Gateway" },
  { description: "Independent opt-in audit and write gates", id: "capabilities", label: "Capabilities" },
  { description: "Exact Discord IDs that constrain each feature", id: "scopes", label: "Feature scopes" },
  { description: "Bounded interaction, upload, and queue controls", id: "limits", label: "Limits" },
  { description: "Content-free state and caller-owned local input roots", id: "storage", label: "Local storage" },
  { description: "Non-secret runtime behavior", id: "runtime", label: "Runtime" },
  { description: "Content-free local and OTLP diagnostics", id: "observability", label: "Observability" },
] as const)

type ConfigWorkbenchGroupId = typeof CONFIG_WORKBENCH_GROUPS[number]["id"]

interface JsonSchemaNode {
  const?: unknown
  description?: string
  enum?: readonly unknown[]
  items?: JsonSchemaNode
  maximum?: number
  maxItems?: number
  maxLength?: number
  minimum?: number
  minItems?: number
  minLength?: number
  oneOf?: readonly JsonSchemaNode[]
  pattern?: string
  properties?: Record<string, JsonSchemaNode>
  required?: readonly string[]
  type?: string
}

interface ConfigWorkbenchConstraint {
  enumValues?: readonly string[]
  maximum?: number
  maxItems?: number
  maxLength?: number
  minimum?: number
  minItems?: number
  minLength?: number
  pattern?: string
  referenceProviders?: readonly {
    field: "path" | "variable"
    maximumLength?: number
    minimumLength?: number
    pattern?: string
    provider: "environment" | "file"
  }[]
}

export interface ConfigWorkbenchField extends ConfigDocumentField {
  readonly constraints: ConfigWorkbenchConstraint
  readonly editable: boolean
  readonly group: ConfigWorkbenchGroupId
}

export interface DiscordConfigWorkbenchModel {
  readonly activeDocument: ConnectorConfigDocument
  readonly activeDocumentDigest: string
  readonly activeFile: string
  readonly candidateFilename: string
  readonly connectorName: string
  readonly connectorVersion: string
  readonly fields: readonly ConfigWorkbenchField[]
  readonly format: typeof CONFIG_WORKBENCH_HTML_FORMAT
  readonly groups: typeof CONFIG_WORKBENCH_GROUPS
  readonly platform: NodeJS.Platform
  readonly schemaDigest: string
  readonly schemaId: string
  readonly schemaVersion: typeof CONFIG_WORKBENCH_HTML_SCHEMA_VERSION
  readonly scopeGroupLimits: typeof CONFIG_SCOPE_GROUP_LIMITS
  readonly topLevelOrder: typeof CONFIG_WORKBENCH_TOP_LEVEL_ORDER
  readonly toolsets: readonly string[]
}

export interface DiscordConfigWorkbenchHtmlExportReport {
  readonly activeConfigurationWritten: false
  readonly activeDocumentDigest: string
  readonly activeFile: string
  readonly automaticNetwork: "disabled"
  readonly browserOpened: false
  readonly bytes: number
  readonly candidateAuthority: "explicit-download-only"
  readonly candidateFilename: string
  readonly configurationEmbedded: true
  readonly credentialsEmbedded: false
  readonly discordContacted: false
  readonly externalNavigationOrigins: readonly []
  readonly file: string
  readonly format: typeof CONFIG_WORKBENCH_HTML_FORMAT
  readonly htmlDigest: string
  readonly outputFileCreated: true
  readonly schemaDigest: string
  readonly schemaVersion: typeof CONFIG_WORKBENCH_HTML_SCHEMA_VERSION
  readonly secretValuesRead: false
  readonly statePersistence: "disabled"
  readonly status: "ok"
}

export interface ConfigWorkbenchDirectoryMetadata {
  readonly mode: number
  readonly uid: number
  isDirectory(): boolean
  isSymbolicLink(): boolean
}

export interface ConfigWorkbenchFileSystem extends ExclusivePrivateFileSystem {
  lstat(path: string): Promise<ConfigWorkbenchDirectoryMetadata>
  realpath(path: string): Promise<string>
}

export interface DiscordConfigWorkbenchHtmlExportOptions {
  readonly fileSystem?: ConfigWorkbenchFileSystem
  readonly platform?: NodeJS.Platform
  readonly processUserId?: number
}

const DEFAULT_CONFIG_WORKBENCH_FILE_SYSTEM: ConfigWorkbenchFileSystem = {
  ...DEFAULT_EXCLUSIVE_PRIVATE_FILE_SYSTEM,
  lstat,
  realpath,
}

const CONFIG_WORKBENCH_HTML_FILE_MESSAGES = Object.freeze({
  exists: "Configuration workbench target already exists; choose a new path or move the existing file",
  failure: "Configuration workbench could not be written",
  invalidPath: "Configuration workbench requires a valid output file path",
})

const WORKBENCH_SCRIPT = String.raw`(function () {
  'use strict';
  const host = document.getElementById('workbench-data');
  const fatal = document.getElementById('fatal');
  const main = document.getElementById('main');
  const groupsHost = document.getElementById('field-groups');
  const sectionFilter = document.getElementById('section-filter');
  const search = document.getElementById('field-search');
  const filter = document.getElementById('field-filter');
  const filterStatus = document.getElementById('filter-status');
  const changedCount = document.getElementById('changed-count');
  const errorCount = document.getElementById('error-count');
  const enabledCount = document.getElementById('enabled-count');
  const scopedCount = document.getElementById('scoped-count');
  const impactSummary = document.getElementById('impact-summary');
  const diffList = document.getElementById('diff-list');
  const diffEmpty = document.getElementById('diff-empty');
  const preview = document.getElementById('candidate-preview');
  const downloadButtons = document.querySelectorAll('[data-export-candidate]');
  const copy = document.getElementById('copy-candidate');
  const copyStatus = document.getElementById('copy-status');
  const resetAll = document.getElementById('reset-all');
  const activeDigest = document.getElementById('active-digest');
  const schemaDigest = document.getElementById('schema-digest');
  const activeFile = document.getElementById('active-file');
  const candidateName = document.getElementById('candidate-name');
  ${GUIDE_SHELL_ARGUMENT}
  const planCommand = document.getElementById('plan-command');
  const applyCommand = document.getElementById('apply-command');
  const skip = document.querySelector('.skip-link');
  const controls = new Map();
  const errors = new Map();
  const cards = [];
  const groupSections = [];
  let payload;
  let original;
  let draft;

  const clone = (value) => JSON.parse(JSON.stringify(value));
  const decode = (value) => {
    const bytes = Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  };
  const pathParts = (path) => path.replace(/^\$\.?/, '').split('.').filter(Boolean);
  const getAt = (target, path) => pathParts(path).reduce((value, key) => value == null ? undefined : value[key], target);
  const setAt = (target, path, value) => {
    const keys = pathParts(path);
    let current = target;
    keys.forEach((key, index) => {
      if (index === keys.length - 1) current[key] = value;
      else {
        if (!current[key] || typeof current[key] !== 'object' || Array.isArray(current[key])) current[key] = {};
        current = current[key];
      }
    });
  };
  const deleteAt = (target, path) => {
    const keys = pathParts(path);
    const parents = [];
    let current = target;
    for (let index = 0; index < keys.length - 1; index += 1) {
      if (!current || typeof current !== 'object') return;
      parents.push([current, keys[index]]);
      current = current[keys[index]];
    }
    if (current && typeof current === 'object') delete current[keys[keys.length - 1]];
    for (let index = parents.length - 1; index >= 0; index -= 1) {
      const parent = parents[index][0];
      const key = parents[index][1];
      const value = parent[key];
      if (value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0) delete parent[key];
      else break;
    }
  };
  const humanize = (value) => value
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/\bIds$/, 'IDs')
    .replace(/\bId$/, 'ID')
    .replace(/^./, (character) => character.toUpperCase());
  const equal = (left, right) => JSON.stringify(left) === JSON.stringify(right);
  const arrayText = (value) => Array.isArray(value) ? value.join('\n') : '';
  const parseLines = (value) => value.split(/\r?\n/).map((entry) => entry.trim()).filter(Boolean);
  const uniqueSorted = (values) => Array.from(new Set(values)).sort();
  const appendText = (parent, tag, value, className) => {
    const element = document.createElement(tag);
    if (className) element.className = className;
    element.textContent = value;
    parent.append(element);
    return element;
  };
  const exactValue = (field, value) => {
    if (field.path === '$.tools.toolsets') {
      const selected = new Set(Array.isArray(value) ? value : []);
      return payload.toolsets.filter((entry) => selected.has(entry));
    }
    if (field.kind === 'group-map') {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
      return Object.fromEntries(Object.keys(value).sort().map((name) => [name, uniqueSorted(Array.isArray(value[name]) ? value[name] : [])]));
    }
    if (field.kind === 'snowflakes' || field.kind === 'scope-entries' || field.kind === 'paths' || field.kind === 'strings') {
      return uniqueSorted(Array.isArray(value) ? value : []);
    }
    return value;
  };
  const optionalEmpty = (field, value) => {
    if (field.required) return false;
    if (value === undefined || value === null || value === '') return true;
    if (Array.isArray(value) && value.length === 0) return true;
    if (value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0) return true;
    if (field.kind === 'boolean' && value === false) return true;
    return false;
  };
  const canonicalDocument = (source) => {
    const target = {};
    const sections = new Set(['capabilities', 'gateway', 'groups', 'identity', 'limits', 'notifications', 'observability', 'readScope', 'runtime', 'scopes', 'storage', 'threads', 'tools']);
    payload.topLevelOrder.forEach((top) => {
      if (sections.has(top)) target[top] = {};
    });
    payload.fields.forEach((field) => {
      let value = exactValue(field, getAt(source, field.path));
      if (field.path === '$.$schema') value = payload.schemaId;
      if (field.path === '$.schemaVersion') value = 2;
      if (field.path === '$.identity.applicationId' || field.path === '$.identity.botId') value = getAt(original, field.path);
      if (getAt(source, field.path) === undefined && optionalEmpty(field, value)) return;
      setAt(target, field.path, clone(value));
    });
    const ordered = {};
    payload.topLevelOrder.forEach((key) => {
      if (Object.prototype.hasOwnProperty.call(target, key)) ordered[key] = target[key];
    });
    return ordered;
  };
  const candidateJson = () => JSON.stringify(canonicalDocument(draft), null, 2) + '\n';
  const duplicateValues = (values) => values.filter((value, index) => values.indexOf(value) !== index);
  const absoluteCanonicalPath = (value) => {
    if (!value || /[\u0000-\u001f\u007f]/.test(value)) return false;
    if (payload.platform === 'win32') {
      if (!/^(?:[A-Za-z]:[\\/]|\\\\[^\\/]+[\\/][^\\/]+)/.test(value)) return false;
      return !/(?:^|[\\/])\.\.?(?:[\\/]|$)/.test(value) && !/[\\/]{2,}/.test(value.replace(/^\\\\/, ''));
    }
    return value.startsWith('/') && !/(?:^|\/)\.\.?(?:\/|$)/.test(value) && !/\/\//.test(value);
  };
  const canonicalHttpsOrigin = (value) => {
    try {
      const parsed = new URL(value);
      return parsed.protocol === 'https:' && !parsed.username && !parsed.password && parsed.pathname === '/' && !parsed.search && !parsed.hash && value === parsed.origin;
    } catch {
      return false;
    }
  };
  const patternError = (pattern, value, label) => pattern && !(new RegExp(pattern)).test(value) ? label : '';
  const validateField = (field, value, raw) => {
    const found = [];
    const constraints = field.constraints || {};
    if (field.required && (value === undefined || value === null || value === '')) found.push('A value is required');
    if (value === undefined || value === null || value === '') return found;
    if (field.kind === 'snowflake') {
      const message = patternError(constraints.pattern, String(value), 'Enter one valid Discord snowflake');
      if (message) found.push(message);
    }
    if (field.kind === 'snowflakes' || field.kind === 'scope-entries' || field.kind === 'paths' || field.kind === 'strings') {
      const values = Array.isArray(value) ? value : [];
      if (duplicateValues(raw || values).length > 0) found.push('Remove duplicate values');
      if (constraints.minItems !== undefined && values.length < constraints.minItems) found.push('Add at least ' + constraints.minItems + ' value');
      if (constraints.maxItems !== undefined && values.length > constraints.maxItems) found.push('Use no more than ' + constraints.maxItems + ' values');
      if (field.kind === 'snowflakes' && constraints.pattern && values.some((entry) => !(new RegExp(constraints.pattern)).test(entry))) found.push('Every entry must be a Discord snowflake');
      if (field.kind === 'scope-entries' && values.some((entry) => !/^(?:[0-9]{1,20}|@[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?)$/.test(entry))) found.push('Every entry must be a Discord snowflake or @group reference');
      if (field.kind === 'paths' && values.some((entry) => !absoluteCanonicalPath(entry))) found.push('Every entry must be an absolute canonical path');
      if (field.kind === 'strings' && constraints.pattern && values.some((entry) => !(new RegExp(constraints.pattern)).test(entry))) found.push('Every entry must match the required format');
      if (field.kind === 'strings' && constraints.maxLength !== undefined && values.some((entry) => entry.length > constraints.maxLength)) found.push('Every entry must use no more than ' + constraints.maxLength + ' characters');
      if (field.path === '$.scopes.componentLinkOrigins' && values.some((entry) => !canonicalHttpsOrigin(entry))) found.push('Every entry must be an exact canonical HTTPS origin');
      if (field.path === '$.tools.toolsets' && values.some((entry) => !payload.toolsets.includes(entry))) found.push('Select only known toolsets');
    }
    if (field.kind === 'group-map') {
      if (!value || typeof value !== 'object' || Array.isArray(value)) found.push('Enter a JSON object of group names to ID arrays');
      else {
        const names = Object.keys(value);
        if (names.length > payload.scopeGroupLimits.groupsPerType) found.push('Define no more than ' + payload.scopeGroupLimits.groupsPerType + ' groups');
        if (names.some((name) => !/^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?$/.test(name))) found.push('Every group name must be lowercase and filename-safe');
        if (Object.values(value).some((entries) => !Array.isArray(entries) || entries.length === 0 || entries.length > payload.scopeGroupLimits.idsPerGroup)) found.push('Every group must contain between 1 and ' + payload.scopeGroupLimits.idsPerGroup + ' IDs');
        if (Object.values(value).some((entries) => Array.isArray(entries) && (duplicateValues(entries).length > 0 || entries.some((entry) => !/^[0-9]{1,20}$/.test(entry))))) found.push('Every group member must be a unique Discord snowflake');
      }
    }
    if (field.kind === 'path' && !absoluteCanonicalPath(String(value))) found.push('Enter an absolute canonical path');
    if (field.kind === 'integer' || field.kind === 'number') {
      if (typeof value !== 'number' || !Number.isFinite(value)) found.push('Enter a finite number');
      else {
        if (field.kind === 'integer' && !Number.isInteger(value)) found.push('Enter a whole number');
        if (constraints.minimum !== undefined && value < constraints.minimum) found.push('Use a value of at least ' + constraints.minimum);
        if (constraints.maximum !== undefined && value > constraints.maximum) found.push('Use a value no greater than ' + constraints.maximum);
      }
    }
    if (field.kind === 'string') {
      const text = String(value);
      const message = patternError(constraints.pattern, text, 'Value does not match the required format');
      if (message) found.push(message);
      if (constraints.minLength !== undefined && text.length < constraints.minLength) found.push('Use at least ' + constraints.minLength + ' character');
      if (constraints.maxLength !== undefined && text.length > constraints.maxLength) found.push('Use no more than ' + constraints.maxLength + ' characters');
      if (constraints.enumValues && !constraints.enumValues.includes(text)) found.push('Select one supported value');
    }
    if (field.kind === 'secret-reference') {
      const provider = constraints.referenceProviders && constraints.referenceProviders.find((entry) => entry.provider === value.provider);
      if (!provider) found.push('Select a supported reference provider');
      else {
        const reference = String(value[provider.field] || '');
        if (!reference) found.push('Enter the external ' + provider.field + ' reference');
        const message = patternError(provider.pattern, reference, 'Reference does not match the required format');
        if (message) found.push(message);
        if (provider.minimumLength !== undefined && reference.length < provider.minimumLength) found.push('Reference is too short');
        if (provider.maximumLength !== undefined && reference.length > provider.maximumLength) found.push('Reference is too long');
        if (provider.field === 'path' && reference && !absoluteCanonicalPath(reference)) found.push('Enter an absolute canonical credential path');
      }
    }
    return found;
  };
  const setFieldValue = (field, value, raw) => {
    const normalized = exactValue(field, value);
    if (optionalEmpty(field, normalized) && !equal(normalized, getAt(original, field.path))) deleteAt(draft, field.path);
    else setAt(draft, field.path, normalized);
    errors.set(field.path, validateField(field, normalized, raw));
    update();
  };
  const fieldLabel = (field) => humanize(pathParts(field.path).slice(-1)[0] || field.path);
  const createInput = (field, value) => {
    const control = document.createElement('div');
    control.className = 'control';
    if (field.kind === 'boolean') {
      const label = document.createElement('label');
      label.className = 'switch';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = value === true;
      input.disabled = !field.editable;
      input.setAttribute('aria-label', fieldLabel(field));
      const text = document.createElement('span');
      text.textContent = input.checked ? 'Enabled' : 'Disabled';
      input.addEventListener('change', () => {
        text.textContent = input.checked ? 'Enabled' : 'Disabled';
        setFieldValue(field, input.checked);
      });
      label.append(input, text);
      control.append(label);
    } else if (field.path === '$.tools.toolsets') {
      const selected = new Set(Array.isArray(value) ? value : []);
      const list = document.createElement('div');
      list.className = 'choice-grid';
      const inputs = [];
      payload.toolsets.forEach((toolset) => {
        const label = document.createElement('label');
        label.className = 'choice';
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.checked = selected.has(toolset);
        input.disabled = !field.editable;
        const text = document.createElement('span');
        text.textContent = toolset;
        input.addEventListener('change', () => setFieldValue(field, inputs.filter((entry) => entry.checked).map((entry) => entry.value)));
        input.value = toolset;
        inputs.push(input);
        label.append(input, text);
        list.append(label);
      });
      control.append(list);
    } else if (field.kind === 'snowflakes' || field.kind === 'scope-entries' || field.kind === 'paths' || field.kind === 'strings') {
      const input = document.createElement('textarea');
      input.rows = Math.min(8, Math.max(3, Array.isArray(value) ? value.length + 1 : 3));
      input.value = arrayText(value);
      input.disabled = !field.editable;
      input.spellcheck = false;
      input.placeholder = 'One value per line';
      input.setAttribute('aria-label', fieldLabel(field));
      input.addEventListener('input', () => {
        const lines = parseLines(input.value);
        setFieldValue(field, lines, lines);
      });
      control.append(input);
    } else if (field.kind === 'group-map') {
      const input = document.createElement('textarea');
      input.rows = 10;
      input.value = JSON.stringify(value || {}, null, 2);
      input.disabled = !field.editable;
      input.spellcheck = false;
      input.placeholder = '{\n  "operators": ["123456789"]\n}';
      input.setAttribute('aria-label', fieldLabel(field));
      input.addEventListener('input', () => {
        try {
          const parsed = JSON.parse(input.value || '{}');
          setFieldValue(field, parsed);
        } catch {
          errors.set(field.path, ['Enter valid JSON for this group map']);
          update();
        }
      });
      control.append(input);
    } else if (field.kind === 'secret-reference') {
      const providers = field.constraints.referenceProviders || [];
      const optional = !field.required;
      const enabledLabel = document.createElement('label');
      enabledLabel.className = 'reference-enabled';
      const enabled = document.createElement('input');
      enabled.type = 'checkbox';
      enabled.checked = value !== undefined;
      enabled.disabled = !field.editable;
      const enabledText = document.createElement('span');
      enabledText.textContent = 'Reference configured';
      if (optional) enabledLabel.append(enabled, enabledText);
      const row = document.createElement('div');
      row.className = 'reference-row';
      const provider = document.createElement('select');
      providers.forEach((entry) => {
        const option = document.createElement('option');
        option.value = entry.provider;
        option.textContent = entry.provider === 'environment' ? 'Environment variable' : 'External file';
        provider.append(option);
      });
      provider.value = value && value.provider ? value.provider : providers[0] && providers[0].provider;
      provider.disabled = !field.editable || providers.length < 2 || (optional && !enabled.checked);
      provider.setAttribute('aria-label', fieldLabel(field) + ' reference provider');
      const reference = document.createElement('input');
      reference.type = 'text';
      const descriptor = () => providers.find((entry) => entry.provider === provider.value) || providers[0];
      reference.value = value ? String(value.variable || value.path || '') : '';
      reference.disabled = !field.editable || (optional && !enabled.checked);
      reference.spellcheck = false;
      const updateReference = () => {
        const selected = descriptor();
        reference.placeholder = selected && selected.field === 'path' ? '/absolute/path/to/secret' : 'EXTERNAL_SECRET_REFERENCE';
        reference.setAttribute('aria-label', fieldLabel(field) + ' external ' + (selected ? selected.field : 'reference'));
        if (optional && !enabled.checked) setFieldValue(field, undefined);
        else setFieldValue(field, selected ? { provider: selected.provider, [selected.field]: reference.value.trim() } : undefined);
      };
      enabled.addEventListener('change', () => {
        provider.disabled = !field.editable || providers.length < 2 || !enabled.checked;
        reference.disabled = !field.editable || !enabled.checked;
        updateReference();
      });
      provider.addEventListener('change', () => {
        reference.value = '';
        updateReference();
        reference.focus();
      });
      reference.addEventListener('input', updateReference);
      row.append(provider, reference);
      if (optional) control.append(enabledLabel);
      control.append(row);
      const initialDescriptor = descriptor();
      reference.placeholder = initialDescriptor && initialDescriptor.field === 'path' ? '/absolute/path/to/secret' : 'EXTERNAL_SECRET_REFERENCE';
      reference.setAttribute('aria-label', fieldLabel(field) + ' external ' + (initialDescriptor ? initialDescriptor.field : 'reference'));
    } else {
      const input = field.constraints.enumValues ? document.createElement('select') : document.createElement('input');
      if (input instanceof HTMLInputElement) {
        input.type = field.kind === 'integer' || field.kind === 'number' ? 'number' : 'text';
        if (field.kind === 'number') input.step = 'any';
        if (field.kind === 'integer') input.step = '1';
        if (field.constraints.minimum !== undefined) input.min = String(field.constraints.minimum);
        if (field.constraints.maximum !== undefined) input.max = String(field.constraints.maximum);
        input.spellcheck = false;
      } else {
        field.constraints.enumValues.forEach((entry) => {
          const option = document.createElement('option');
          option.value = entry;
          option.textContent = entry;
          input.append(option);
        });
      }
      input.value = value === undefined ? '' : String(value);
      input.disabled = !field.editable;
      input.setAttribute('aria-label', fieldLabel(field));
      const read = () => {
        if ((field.kind === 'integer' || field.kind === 'number') && input.value !== '') return Number(input.value);
        return input.value.trim();
      };
      input.addEventListener('input', () => setFieldValue(field, read()));
      input.addEventListener('change', () => setFieldValue(field, read()));
      control.append(input);
    }
    return control;
  };
  const renderField = (field) => {
    const card = document.createElement('article');
    card.className = 'field-card';
    card.dataset.path = field.path;
    card.dataset.group = field.group;
    card.dataset.search = (field.path + ' ' + fieldLabel(field) + ' ' + field.description + ' ' + field.group).toLowerCase();
    const heading = document.createElement('div');
    heading.className = 'field-heading';
    const title = document.createElement('div');
    appendText(title, 'h3', fieldLabel(field));
    appendText(title, 'code', field.path, 'field-path');
    const badges = document.createElement('div');
    badges.className = 'badges';
    if (field.required) appendText(badges, 'span', 'required', 'badge');
    if (!field.editable) appendText(badges, 'span', 'locked', 'badge locked');
    heading.append(title, badges);
    card.append(heading);
    appendText(card, 'p', field.description, 'field-description');
    const value = getAt(draft, field.path);
    card.append(createInput(field, value));
    const actions = document.createElement('div');
    actions.className = 'field-actions';
    const reset = document.createElement('button');
    reset.type = 'button';
    reset.className = 'quiet';
    reset.textContent = 'Reset field';
    reset.disabled = !field.editable;
    reset.addEventListener('click', () => {
      const originalValue = getAt(original, field.path);
      if (originalValue === undefined) deleteAt(draft, field.path);
      else setAt(draft, field.path, clone(originalValue));
      initializeErrors();
      renderAllFields();
      update();
    });
    const defaultText = field.defaultValue === undefined ? 'No default' : 'Default: ' + JSON.stringify(field.defaultValue);
    appendText(actions, 'span', defaultText, 'default-value');
    actions.append(reset);
    card.append(actions);
    const error = appendText(card, 'p', '', 'field-error');
    error.setAttribute('role', 'status');
    controls.set(field.path, { card, error });
    cards.push(card);
    return card;
  };
  const renderAllFields = () => {
    controls.clear();
    cards.length = 0;
    groupSections.length = 0;
    groupsHost.replaceChildren();
    payload.groups.forEach((group) => {
      const section = document.createElement('section');
      section.className = 'field-group';
      section.id = 'group-' + group.id;
      section.dataset.group = group.id;
      const heading = document.createElement('div');
      heading.className = 'section-heading';
      const text = document.createElement('div');
      appendText(text, 'h2', group.label);
      appendText(text, 'p', group.description, 'section-description');
      const count = appendText(heading, 'span', '', 'section-count');
      heading.prepend(text);
      section.append(heading);
      const grid = document.createElement('div');
      grid.className = group.id === 'capabilities' ? 'field-grid compact' : 'field-grid';
      const fields = payload.fields.filter((field) => field.group === group.id);
      fields.forEach((field) => grid.append(renderField(field)));
      count.textContent = fields.length + ' fields';
      section.append(grid);
      groupsHost.append(section);
      groupSections.push(section);
    });
  };
  const differenceDirection = (field, before, after) => {
    const path = field.path;
    if (path.startsWith('$.capabilities.')) return after === true ? 'potential expansion' : 'potential reduction';
    if (path === '$.gateway.enabled') return after === true ? 'potential expansion' : 'potential reduction';
    if (path === '$.tools.surface') return 'operational change';
    const arrays = path.startsWith('$.scopes.') || path.startsWith('$.readScope.') || path === '$.tools.toolsets';
    if (arrays) {
      const oldValues = Array.isArray(before) ? before : [];
      const newValues = Array.isArray(after) ? after : [];
      if (path === '$.readScope.channelIds' && oldValues.length !== newValues.length && (oldValues.length === 0 || newValues.length === 0)) return newValues.length === 0 ? 'potential expansion' : 'potential reduction';
      const added = newValues.some((value) => !oldValues.includes(value));
      const removed = oldValues.some((value) => !newValues.includes(value));
      const inverse = path === '$.scopes.protectedUserIds';
      if (added && removed) return 'redistribution';
      if (added) return inverse ? 'potential reduction' : 'potential expansion';
      if (removed) return inverse ? 'potential expansion' : 'potential reduction';
    }
    if (path === '$.limits.interactionMaxWritesPerMinute' && typeof before === 'number' && typeof after === 'number') return after > before ? 'potential expansion' : 'potential reduction';
    if (path === '$.limits.interactionMinWriteIntervalMs' && typeof before === 'number' && typeof after === 'number') return after < before ? 'potential expansion' : 'potential reduction';
    return 'authoritative plan required';
  };
  const differences = () => payload.fields.flatMap((field) => {
    const before = exactValue(field, getAt(original, field.path));
    const after = exactValue(field, getAt(draft, field.path));
    return equal(before, after) ? [] : [{ after, before, direction: differenceDirection(field, before, after), field }];
  });
  const activeValue = (value) => value === true || (Array.isArray(value) && value.length > 0) || (value && typeof value === 'object' && Object.keys(value).length > 0) || (value !== undefined && value !== null && value !== '' && typeof value !== 'object');
  const applyFilters = () => {
    const query = search.value.trim().toLowerCase();
    const mode = filter.value;
    const changed = new Set(differences().map((entry) => entry.field.path));
    let visible = 0;
    cards.forEach((card) => {
      const record = controls.get(card.dataset.path);
      const fieldErrors = errors.get(card.dataset.path) || [];
      const matchesSearch = !query || (card.dataset.search || '').includes(query);
      const matchesMode = mode === 'all'
        || (mode === 'changed' && changed.has(card.dataset.path))
        || (mode === 'enabled' && activeValue(getAt(draft, card.dataset.path)))
        || (mode === 'errors' && fieldErrors.length > 0);
      const matchesSection = !sectionFilter.value || card.dataset.group === sectionFilter.value;
      card.hidden = !(matchesSection && matchesSearch && matchesMode);
      if (!card.hidden) visible += 1;
      if (record) record.card.dataset.changed = String(changed.has(card.dataset.path));
    });
    groupSections.forEach((section) => {
      section.hidden = !Array.from(section.querySelectorAll('.field-card')).some((card) => !card.hidden);
    });
    filterStatus.textContent = visible + ' of ' + cards.length + ' fields shown';
  };
  const renderDiff = (items) => {
    diffList.replaceChildren();
    diffEmpty.hidden = items.length !== 0;
    const directionCounts = new Map();
    items.forEach((item) => {
      directionCounts.set(item.direction, (directionCounts.get(item.direction) || 0) + 1);
      const row = document.createElement('li');
      const heading = document.createElement('div');
      heading.className = 'diff-heading';
      appendText(heading, 'code', item.field.path);
      appendText(heading, 'span', item.direction, 'impact ' + item.direction.replaceAll(' ', '-'));
      row.append(heading);
      appendText(row, 'p', 'Before: ' + JSON.stringify(item.before));
      appendText(row, 'p', 'After: ' + JSON.stringify(item.after));
      diffList.append(row);
    });
    impactSummary.textContent = items.length === 0
      ? 'No local changes. The downloaded candidate would match the active policy.'
      : Array.from(directionCounts.entries()).map((entry) => entry[1] + ' ' + entry[0]).join(' | ') + '. These labels are preliminary; config plan is authoritative.';
  };
  const update = () => {
    payload.fields.forEach((field) => {
      if (!errors.has(field.path)) errors.set(field.path, validateField(field, getAt(draft, field.path)));
      const record = controls.get(field.path);
      if (!record) return;
      const fieldErrors = errors.get(field.path) || [];
      record.error.textContent = fieldErrors.join('. ');
      record.error.hidden = fieldErrors.length === 0;
      record.card.dataset.error = String(fieldErrors.length > 0);
    });
    const items = differences();
    const totalErrors = Array.from(errors.values()).reduce((count, value) => count + (value.length > 0 ? 1 : 0), 0);
    const candidate = canonicalDocument(draft);
    changedCount.textContent = String(items.length);
    errorCount.textContent = String(totalErrors);
    enabledCount.textContent = String(Object.values(candidate.capabilities || {}).filter(Boolean).length);
    scopedCount.textContent = String(Object.values(candidate.scopes || {}).filter((value) => Array.isArray(value) && value.length > 0).length);
    preview.value = JSON.stringify(candidate, null, 2) + '\n';
    downloadButtons.forEach((button) => {
      button.disabled = totalErrors > 0;
      button.setAttribute('aria-describedby', totalErrors > 0 ? 'download-blocked' : 'download-ready');
    });
    copy.disabled = totalErrors > 0;
    document.getElementById('download-blocked').hidden = totalErrors === 0;
    document.getElementById('download-ready').hidden = totalErrors > 0;
    renderDiff(items);
    applyFilters();
  };
  const initializeErrors = () => {
    errors.clear();
    payload.fields.forEach((field) => errors.set(field.path, validateField(field, getAt(draft, field.path))));
  };
  try {
    payload = decode(host.dataset.payload || '');
    original = clone(payload.activeDocument);
    draft = clone(payload.activeDocument);
    document.getElementById('policy-name').textContent = payload.activeDocument.name;
    for (const group of payload.groups) {
      const option = appendText(sectionFilter, 'option', group.label);
      option.value = group.id;
    }
    sectionFilter.value = 'read';
    activeDigest.textContent = payload.activeDocumentDigest;
    schemaDigest.textContent = payload.schemaDigest;
    activeFile.textContent = payload.activeFile;
    candidateName.textContent = payload.candidateFilename;
    const shell = payload.platform === 'win32' ? 'powershell' : 'posix';
    document.getElementById('replace-command').textContent = [payload.connectorName, 'config', 'replace', payload.activeFile, payload.candidateFilename]
      .map((argument) => shellArgument(argument, shell)).join(' ');
    planCommand.textContent = JSON.stringify({ command: payload.connectorName, args: ['config', 'plan', payload.activeFile, payload.candidateFilename, '--json'] });
    applyCommand.textContent = JSON.stringify({ command: payload.connectorName, args: ['config', 'apply', payload.activeFile, payload.candidateFilename, '--plan-digest', 'PLAN_DIGEST', '--confirm', payload.activeDocument.name] });
    initializeErrors();
    renderAllFields();
    update();
    const searchAllSections = () => {
      sectionFilter.value = '';
      applyFilters();
    };
    sectionFilter.addEventListener('change', applyFilters);
    search.addEventListener('input', searchAllSections);
    filter.addEventListener('change', searchAllSections);
    resetAll.addEventListener('click', () => {
      draft = clone(original);
      initializeErrors();
      renderAllFields();
      update();
      copyStatus.textContent = 'All fields reset to the validated active policy';
    });
    const downloadCandidate = () => {
      const blob = new Blob([candidateJson()], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = payload.candidateFilename;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 0);
      copyStatus.textContent = 'Candidate download requested. The active configuration was not changed.';
    };
    downloadButtons.forEach((button) => button.addEventListener('click', downloadCandidate));
    copy.addEventListener('click', async () => {
      let copied = false;
      try {
        if (!navigator.clipboard || !navigator.clipboard.writeText) throw new Error('Clipboard API unavailable');
        await navigator.clipboard.writeText(candidateJson());
        copied = true;
      } catch {
        preview.focus();
        preview.select();
        copied = document.execCommand('copy');
        preview.setSelectionRange(0, 0);
      }
      copyStatus.textContent = copied ? 'Candidate JSON copied' : 'Copy was unavailable; select the candidate preview manually';
    });
    skip.addEventListener('click', (event) => {
      event.preventDefault();
      main.focus();
      main.scrollIntoView();
    });
  } catch (error) {
    fatal.hidden = false;
    fatal.textContent = 'The embedded workbench model could not be loaded. Generate a fresh workbench from the validated active configuration.';
    main.hidden = true;
  }
})();`

const WORKBENCH_STYLE = `:root{--bg:#f4f5f8;--panel:#fff;--panel-2:#f8f9fc;--ink:#171a27;--muted:#5c6475;--line:#d9dde7;--brand:#5865f2;--brand-2:#3e48bd;--good:#087b61;--warn:#9a5700;--danger:#b52d45;--focus:#d26b00;--shadow:0 18px 55px rgba(29,34,54,.09)}@media(prefers-color-scheme:dark){:root{--bg:#0c1018;--panel:#151b27;--panel-2:#101620;--ink:#f1f3fb;--muted:#aab2c3;--line:#303849;--brand:#98a0ff;--brand-2:#5865f2;--good:#6bd7b9;--warn:#ffc06d;--danger:#ff8999;--focus:#ffd166;--shadow:0 18px 55px rgba(0,0,0,.35)}}*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;background:var(--bg);color:var(--ink);font-family:ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;line-height:1.5}.shell{width:min(1320px,calc(100% - 2rem));margin:0 auto}.skip-link{position:fixed;z-index:50;top:-5rem;left:1rem;padding:.7rem 1rem;border:2px solid var(--focus);border-radius:.7rem;background:var(--panel);color:var(--ink)}.skip-link:focus{top:1rem}.editor-header{padding:1.65rem 0 1.25rem}.editor-header h1{margin:0;font-size:clamp(1.65rem,4vw,2.6rem);line-height:1.15;letter-spacing:-.035em}.editor-header p{margin:.4rem 0 0;color:var(--muted);overflow-wrap:anywhere}.editor-header p span{margin:0 .35rem;color:var(--line)}.panel,.field-card{min-width:0;border:1px solid var(--line);border-radius:.8rem;background:var(--panel)}.panel{padding:1.2rem}.panel h2{margin-top:0;overflow-wrap:anywhere}.sticky{position:sticky;z-index:20;top:0;border-block:1px solid var(--line);background:color-mix(in srgb,var(--bg) 92%,transparent);backdrop-filter:blur(16px)}.toolbar{display:grid;grid-template-columns:minmax(12rem,1fr) minmax(9rem,.6fr) minmax(9rem,.6fr) auto;gap:.7rem;padding:.75rem 0}.toolbar label{display:grid;gap:.25rem;color:var(--muted);font-size:.68rem;font-weight:800;text-transform:uppercase}.toolbar input,.toolbar select{min-width:0;min-height:2.65rem;padding:.55rem .7rem;border:1px solid var(--line);border-radius:.65rem;background:var(--panel);color:var(--ink);font:inherit;font-size:.9rem;font-weight:500;text-transform:none}.toolbar button,.actions button,.quiet{min-height:2.65rem;padding:.55rem .8rem;border:1px solid var(--line);border-radius:.65rem;background:var(--panel);color:var(--ink);font:inherit;font-size:.78rem;font-weight:800;cursor:pointer}.toolbar button:hover,.actions button:hover,.quiet:hover{border-color:var(--brand);color:var(--brand)}[hidden]{display:none!important}.filter-line{display:flex;justify-content:space-between;gap:1rem;padding:0 0 .65rem;color:var(--muted);font-size:.78rem}button:focus-visible,input:focus-visible,select:focus-visible,textarea:focus-visible,summary:focus-visible{outline:3px solid var(--focus);outline-offset:2px}button:disabled{cursor:not-allowed;opacity:.52}main{padding:1.25rem 0 4rem;scroll-margin-top:11rem}.overview{display:flex;flex-wrap:wrap;gap:.5rem 1.5rem;padding:.6rem 0 1rem;border-bottom:1px solid var(--line)}.metric{display:inline-flex;align-items:baseline;gap:.4rem}.metric strong{font-size:1rem;font-variant-numeric:tabular-nums}.metric span{color:var(--muted);font-size:.82rem}.field-group{scroll-margin-top:11rem;margin-top:1.75rem}.section-heading{display:flex;align-items:end;justify-content:space-between;gap:1rem;margin-bottom:1rem}.section-heading h2{margin:.2rem 0;font-size:clamp(1.35rem,3vw,1.8rem);letter-spacing:-.035em}.section-description{margin:0;color:var(--muted)}.section-count{color:var(--muted);white-space:nowrap}.field-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1rem}.field-grid.compact{grid-template-columns:repeat(3,minmax(0,1fr))}.field-card{display:flex;flex-direction:column;padding:1rem}.field-card[data-changed="true"]{border-color:var(--brand);box-shadow:0 0 0 1px var(--brand),var(--shadow)}.field-card[data-error="true"]{border-color:var(--danger)}.field-heading{display:flex;align-items:start;justify-content:space-between;gap:.7rem}.field-heading h3{margin:0;font-size:1rem}.field-path{display:block;margin-top:.2rem;color:var(--muted);font-size:.7rem;overflow-wrap:anywhere}.badges{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:.3rem}.badge,.impact{display:inline-block;padding:.22rem .42rem;border:1px solid var(--line);border-radius:999px;background:var(--panel-2);font-size:.62rem;font-weight:850}.badge.locked{color:var(--warn)}.field-description{margin:.65rem 0;color:var(--muted);font-size:.82rem}.control{margin-top:auto}.control input[type="text"],.control input[type="number"],.control select,.control textarea{width:100%;min-height:2.55rem;padding:.55rem .65rem;border:1px solid var(--line);border-radius:.6rem;background:var(--panel-2);color:var(--ink);font:inherit;font-size:.84rem}.control textarea{resize:vertical;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;line-height:1.45}.control input:disabled,.control select:disabled,.control textarea:disabled{opacity:.72}.switch,.reference-enabled,.choice{display:flex;align-items:center;gap:.55rem}.switch{min-height:2.55rem;padding:.55rem .65rem;border:1px solid var(--line);border-radius:.6rem;background:var(--panel-2);font-weight:750}.choice-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:.4rem;max-height:19rem;overflow:auto;padding:.45rem;border:1px solid var(--line);border-radius:.65rem;background:var(--panel-2)}.choice{min-width:0;padding:.38rem;border-radius:.45rem;font-size:.73rem}.choice span{overflow-wrap:anywhere}.reference-enabled{margin-bottom:.45rem;font-size:.78rem}.reference-row{display:grid;grid-template-columns:minmax(12rem,.45fr) minmax(0,1fr);gap:.45rem}.field-actions{display:flex;align-items:center;justify-content:space-between;gap:.7rem;margin-top:.65rem}.field-actions .quiet{min-height:2rem;padding:.35rem .5rem}.default-value{color:var(--muted);font-size:.68rem}.field-error{margin:.6rem 0 0;padding:.55rem;border-radius:.55rem;background:color-mix(in srgb,var(--danger) 10%,var(--panel));color:var(--danger);font-size:.76rem;font-weight:750}.review-grid{scroll-margin-top:9rem;display:grid;grid-template-columns:minmax(0,.9fr) minmax(0,1.1fr);gap:1rem;margin-top:2rem}.review-grid .panel{box-shadow:none}.diff-list{display:grid;gap:.55rem;margin:1rem 0 0;padding:0;list-style:none;max-height:35rem;overflow:auto}.diff-list li{padding:.7rem;border:1px solid var(--line);border-radius:.65rem;background:var(--panel-2)}.diff-list p{margin:.35rem 0 0;color:var(--muted);font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:.7rem;overflow-wrap:anywhere}.diff-heading{display:flex;align-items:start;justify-content:space-between;gap:.5rem}.diff-heading code{overflow-wrap:anywhere}.impact.potential-expansion{color:var(--danger)}.impact.potential-reduction{color:var(--good)}.impact.redistribution{color:var(--warn)}.candidate-preview{width:100%;height:34rem;padding:.8rem;border:1px solid var(--line);border-radius:.7rem;background:var(--panel-2);color:var(--ink);font: .72rem/1.5 ui-monospace,SFMono-Regular,Consolas,monospace;resize:vertical}.actions{display:flex;flex-wrap:wrap;gap:.55rem;margin-top:.7rem}.export-actions{align-self:end;display:flex;align-items:center;gap:1rem}.export-actions a{color:var(--brand);font-size:.86rem;text-underline-offset:.2em}.toolbar button.primary,.actions button.primary{border-color:var(--brand-2);background:var(--brand-2);color:#fff}.status{min-height:1.5rem;color:var(--good);font-size:.8rem}.blocked{color:var(--danger)}.command-list{display:grid;gap:.6rem;margin-top:1rem}.command{padding:.7rem;border:1px solid var(--line);border-radius:.65rem;background:var(--panel-2)}.command code,.digest{overflow-wrap:anywhere;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:.72rem}.muted{color:var(--muted)}.fatal{margin:2rem auto;padding:1rem;border:2px solid var(--danger);border-radius:.8rem;background:var(--panel);color:var(--danger)}footer{padding:2rem 0 4rem;border-top:1px solid var(--line);color:var(--muted);font-size:.8rem}@media(max-width:980px){.field-grid.compact{grid-template-columns:repeat(2,minmax(0,1fr))}.review-grid{grid-template-columns:minmax(0,1fr)}}@media(max-width:800px){.shell{width:min(100% - 1rem,1320px)}.sticky{position:static}.toolbar{grid-template-columns:repeat(2,minmax(0,1fr))}.toolbar label:first-child,.export-actions{grid-column:1/-1}.export-actions{justify-content:space-between}.field-grid,.field-grid.compact{grid-template-columns:minmax(0,1fr)}.section-heading,.field-heading,.diff-heading,.field-actions{align-items:stretch;flex-direction:column}.badges{justify-content:flex-start}.choice-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.reference-row{grid-template-columns:minmax(0,1fr)}}@media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}}`

function digest(value: string, encoding: "base64" | "hex" = "hex"): string {
  return createHash("sha256").update(value).digest(encoding)
}

function schemaAtPath(schema: JsonSchemaNode, path: string): JsonSchemaNode {
  const keys = path.replace(/^\$\.?/, "").split(".").filter(Boolean)
  let current = schema
  for (const key of keys) {
    current = current.properties?.[key] || {}
  }
  return current
}

function referenceProviders(schema: JsonSchemaNode): ConfigWorkbenchConstraint["referenceProviders"] {
  const alternatives = schema.oneOf || [schema]
  return alternatives.flatMap((alternative) => {
    const provider = alternative.properties?.provider?.const
    if (provider !== "environment" && provider !== "file") return []
    const field = provider === "file" ? "path" : "variable"
    const reference = alternative.properties?.[field] || {}
    return [{
      field,
      ...(reference.maxLength === undefined ? {} : { maximumLength: reference.maxLength }),
      ...(reference.minLength === undefined ? {} : { minimumLength: reference.minLength }),
      ...(reference.pattern === undefined ? {} : { pattern: reference.pattern }),
      provider,
    }]
  })
}

function fieldConstraints(
  field: ConfigDocumentField,
  schema: JsonSchemaNode,
): ConfigWorkbenchConstraint {
  const fieldSchema = schemaAtPath(schema, field.path)
  const valueSchema = field.kind === "snowflakes"
    || field.kind === "scope-entries"
    || field.kind === "paths"
    || field.kind === "strings"
    ? fieldSchema.items || {}
    : fieldSchema
  const enumSource = fieldSchema.enum || valueSchema.enum
  return Object.freeze({
    ...(enumSource
      ? { enumValues: Object.freeze(enumSource.filter((value): value is string => typeof value === "string")) }
      : {}),
    ...(fieldSchema.maximum === undefined ? {} : { maximum: fieldSchema.maximum }),
    ...(fieldSchema.maxItems === undefined ? {} : { maxItems: fieldSchema.maxItems }),
    ...(valueSchema.maxLength === undefined ? {} : { maxLength: valueSchema.maxLength }),
    ...(fieldSchema.minimum === undefined ? {} : { minimum: fieldSchema.minimum }),
    ...(fieldSchema.minItems === undefined ? {} : { minItems: fieldSchema.minItems }),
    ...(valueSchema.minLength === undefined ? {} : { minLength: valueSchema.minLength }),
    ...(valueSchema.pattern === undefined ? {} : { pattern: valueSchema.pattern }),
    ...(field.kind === "secret-reference"
      ? { referenceProviders: Object.freeze(referenceProviders(fieldSchema) || []) }
      : {}),
  })
}

function fieldGroup(path: string): ConfigWorkbenchGroupId {
  if (path.startsWith("$.capabilities.")) return "capabilities"
  if (path.startsWith("$.groups.")) return "aliases"
  if (path.startsWith("$.notifications.") || path.startsWith("$.threads.")) return "behavior"
  if (path.startsWith("$.scopes.")) return "scopes"
  if (path.startsWith("$.readScope.")) return "read"
  if (path.startsWith("$.tools.")) return "tools"
  if (path.startsWith("$.gateway.")) return "gateway"
  if (path.startsWith("$.limits.")) return "limits"
  if (path.startsWith("$.storage.")) return "storage"
  if (path.startsWith("$.runtime.")) return "runtime"
  if (path.startsWith("$.observability.")) return "observability"
  return "identity"
}

function workbenchFields(): readonly ConfigWorkbenchField[] {
  const schema = connectorConfigJsonSchema() as JsonSchemaNode
  return Object.freeze(connectorConfigFields().map((field) => Object.freeze({
    ...field,
    constraints: fieldConstraints(field, schema),
    editable: ![
      "$.$schema",
      "$.identity.applicationId",
      "$.identity.botId",
      "$.schemaVersion",
    ].includes(field.path),
    group: fieldGroup(field.path),
  })))
}

function trimFilenameSeparators(value: string): string {
  let start = 0
  let end = value.length
  while (start < end && (value[start] === "." || value[start] === "-")) start += 1
  while (end > start && (value[end - 1] === "." || value[end - 1] === "-")) end -= 1
  return value.slice(start, end)
}

function suggestedCandidateFilename(activeFile: string): string {
  const sanitizedStem = basename(activeFile)
    .replace(/\.json$/iu, "")
    .replace(/[^a-zA-Z0-9._-]+/gu, "-")
    .slice(0, 96)
  const stem = trimFilenameSeparators(sanitizedStem)
  return `${stem || "guildcontrol"}.candidate.json`
}

export function createDiscordConfigWorkbenchModel(
  activeFile: string,
  documentValue: ConnectorConfigDocument,
  platform: NodeJS.Platform = process.platform,
): DiscordConfigWorkbenchModel {
  const file = resolveConnectorConfigFile(activeFile)
  const activeDocument = validateConnectorConfigDocumentPolicy(documentValue)
  const schema = connectorConfigJsonSchema()
  return Object.freeze({
    activeDocument,
    activeDocumentDigest: `sha256:${digest(stableString(activeDocument))}`,
    activeFile: file,
    candidateFilename: suggestedCandidateFilename(file),
    connectorName: CONNECTOR_CLI_COMMAND,
    connectorVersion: CONNECTOR_VERSION,
    fields: workbenchFields(),
    format: CONFIG_WORKBENCH_HTML_FORMAT,
    groups: CONFIG_WORKBENCH_GROUPS,
    platform,
    schemaDigest: `sha256:${digest(stableString(schema))}`,
    schemaId: CONFIG_DOCUMENT_SCHEMA_ID,
    schemaVersion: CONFIG_WORKBENCH_HTML_SCHEMA_VERSION,
    scopeGroupLimits: CONFIG_SCOPE_GROUP_LIMITS,
    topLevelOrder: CONFIG_WORKBENCH_TOP_LEVEL_ORDER,
    toolsets: MCP_TOOLSET_NAMES,
  })
}

export function renderDiscordConfigWorkbenchHtml(
  model: DiscordConfigWorkbenchModel,
): string {
  if (
    model.format !== CONFIG_WORKBENCH_HTML_FORMAT
    || model.schemaVersion !== CONFIG_WORKBENCH_HTML_SCHEMA_VERSION
    || model.schemaId !== CONFIG_DOCUMENT_SCHEMA_ID
    || model.activeDocument.schemaVersion !== CONFIG_DOCUMENT_SCHEMA_VERSION
  ) {
    throw new ConfigurationError("Configuration workbench requires an exact validated schema-v2 model")
  }
  const verified = createDiscordConfigWorkbenchModel(
    model.activeFile,
    model.activeDocument,
    model.platform,
  )
  if (stableString(verified) !== stableString(model)) {
    throw new ConfigurationError("Configuration workbench model does not match the current schema contract")
  }
  const scriptHash = digest(WORKBENCH_SCRIPT, "base64")
  const styleHash = digest(WORKBENCH_STYLE, "base64")
  const payload = Buffer.from(JSON.stringify(model), "utf8").toString("base64")
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <meta name="referrer" content="no-referrer">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; connect-src 'none'; font-src 'none'; form-action 'none'; frame-src 'none'; img-src 'none'; manifest-src 'none'; media-src 'none'; object-src 'none'; script-src 'sha256-${scriptHash}'; style-src 'sha256-${styleHash}'; worker-src 'none'; require-trusted-types-for 'script'">
  <meta name="generator" content="${CONFIG_WORKBENCH_HTML_FORMAT}">
  <meta name="description" content="Private offline GuildControl MCP configuration editor">
  <title>Configuration editor | GuildControl MCP</title>
  <style>${WORKBENCH_STYLE}</style>
</head>
<body>
  <a class="skip-link" href="#main">Skip to policy fields</a>
  <div id="workbench-data" data-payload="${payload}" hidden></div>
  <header class="shell editor-header">
    <h1>Configuration editor</h1>
    <p><strong id="policy-name"></strong> <span aria-hidden="true">/</span> GuildControl MCP</p>
  </header>
  <section class="sticky" aria-label="Policy navigation and filters">
    <div class="shell toolbar">
      <label>Search settings<input id="field-search" type="search" placeholder="Search all sections" autocomplete="off"></label>
      <label>Section<select id="section-filter"><option value="">All sections</option></select></label>
      <label>Show<select id="field-filter"><option value="all">All fields</option><option value="changed">Changed fields</option><option value="enabled">Configured or enabled</option><option value="errors">Fields with errors</option></select></label>
      <div class="export-actions"><a href="#review">Review changes</a><button id="download-candidate" data-export-candidate class="primary" type="button" disabled>Export JSON</button></div>
    </div>
    <div class="shell filter-line"><span id="filter-status" role="status" aria-live="polite"></span><span id="download-ready">Exports a separate candidate file</span><span id="download-blocked" class="blocked" hidden>Resolve field errors to export</span></div>
  </section>
  <p id="fatal" class="shell fatal" role="alert" hidden></p>
  <main id="main" class="shell" tabindex="-1">
    <section class="overview" aria-label="Candidate summary">
      <div class="metric"><strong id="changed-count">0</strong><span>Changed fields</span></div>
      <div class="metric"><strong id="error-count">0</strong><span>Local field errors</span></div>
      <div class="metric"><strong id="enabled-count">0</strong><span>Enabled capabilities</span></div>
      <div class="metric"><strong id="scoped-count">0</strong><span>Configured feature scopes</span></div>
    </section>
    <div id="field-groups"></div>
    <section class="review-grid" id="review" tabindex="-1" aria-label="Candidate review">
      <div class="panel">
        <h2>What changed</h2>
        <p id="impact-summary" class="muted"></p>
        <p id="diff-empty" class="muted">No fields differ from the validated active policy.</p>
        <ul id="diff-list" class="diff-list"></ul>
        <button class="quiet" id="reset-all" type="button">Reset all fields</button>
      </div>
      <div class="panel">
        <h2 id="candidate-name"></h2>
        <textarea id="candidate-preview" class="candidate-preview" readonly spellcheck="false" aria-label="Complete candidate JSON"></textarea>
        <div class="actions"><button data-export-candidate class="primary" type="button" disabled>Export JSON</button><button id="copy-candidate" type="button">Copy candidate JSON</button></div>
        <p id="copy-status" class="status" role="status" aria-live="polite"></p>
      </div>
    </section>
    <section class="panel" aria-labelledby="next-title">
      <h2 id="next-title">Review and replace the active file</h2>
      <p>This page performs basic field checks only. The CLI re-parses the complete document, enforces every cross-field policy invariant, locks the Discord identity, computes exact tool exposure and semantic impact, and binds the review to both file paths and bytes.</p>
      <p>Run this command in ${model.platform === "win32" ? "PowerShell" : "Bash or zsh"} from the folder containing your exported candidate. Check the filename and the complete plan. Type <code>y</code> to apply or press Enter to cancel.</p>
      <div class="command"><code id="replace-command" tabindex="0"></code></div>
      <details><summary>Plan and apply separately for automation</summary>
      <div class="command-list"><div class="command"><strong>Plan argv</strong><br><code id="plan-command"></code></div><div class="command"><strong>Apply argv after review</strong><br><code id="apply-command"></code></div></div>
      </details>
      <p class="digest"><strong>Active file</strong><br><span id="active-file"></span><br><br><strong>Active document</strong><br><span id="active-digest"></span><br><br><strong>Schema contract</strong><br><span id="schema-digest"></span></p>
    </section>
  </main>
  <noscript><p class="shell fatal">This offline workbench requires local JavaScript. It still makes no network request.</p></noscript>
  <footer><div class="shell">GuildControl MCP ${CONNECTOR_VERSION} · Private offline editor</div></footer>
  <script>${WORKBENCH_SCRIPT}</script>
</body>
</html>
`
}

async function assertPrivateOutputDirectory(
  file: string,
  fileSystem: ConfigWorkbenchFileSystem,
  platform: NodeJS.Platform,
  processUserId: number | undefined,
): Promise<void> {
  const directory = dirname(file)
  let metadata: ConfigWorkbenchDirectoryMetadata
  let canonical: string
  try {
    [metadata, canonical] = await Promise.all([
      fileSystem.lstat(directory),
      fileSystem.realpath(directory),
    ])
  } catch (error) {
    throw new ConfigurationError(
      "Configuration workbench output directory could not be inspected",
      { cause: error },
    )
  }
  if (
    !metadata.isDirectory()
    || metadata.isSymbolicLink()
    || canonical !== directory
    || (
      platform !== "win32"
      && (
        processUserId === undefined
        || metadata.uid !== processUserId
        || (metadata.mode & 0o022) !== 0
      )
    )
  ) {
    throw new ConfigurationError(
      "Configuration workbench output directory must be canonical, owned by the process user, and not group or world writable",
    )
  }
}

export async function exportDiscordConfigWorkbenchHtml(
  activeFile: string,
  outputFile: string,
  options: DiscordConfigWorkbenchHtmlExportOptions = {},
): Promise<DiscordConfigWorkbenchHtmlExportReport> {
  const active = showConnectorConfigFile(activeFile)
  const platform = options.platform || process.platform
  const model = createDiscordConfigWorkbenchModel(active.file, active.document, platform)
  const content = renderDiscordConfigWorkbenchHtml(model)
  const file = resolveExclusivePrivateFile(
    outputFile,
    CONFIG_WORKBENCH_HTML_FILE_MESSAGES,
  )
  const fileSystem = options.fileSystem || DEFAULT_CONFIG_WORKBENCH_FILE_SYSTEM
  const processUserId = options.processUserId === undefined
    ? typeof process.getuid === "function" ? process.getuid() : undefined
    : options.processUserId
  await assertPrivateOutputDirectory(file, fileSystem, platform, processUserId)
  await writeExclusivePrivateFile(
    file,
    content,
    CONFIG_WORKBENCH_HTML_FILE_MESSAGES,
    fileSystem,
  )
  return Object.freeze({
    activeConfigurationWritten: false,
    activeDocumentDigest: model.activeDocumentDigest,
    activeFile: model.activeFile,
    automaticNetwork: "disabled",
    browserOpened: false,
    bytes: Buffer.byteLength(content),
    candidateAuthority: "explicit-download-only",
    candidateFilename: model.candidateFilename,
    configurationEmbedded: true,
    credentialsEmbedded: false,
    discordContacted: false,
    externalNavigationOrigins: Object.freeze([]) as readonly [],
    file,
    format: CONFIG_WORKBENCH_HTML_FORMAT,
    htmlDigest: `sha256:${digest(content)}`,
    outputFileCreated: true,
    schemaDigest: model.schemaDigest,
    schemaVersion: CONFIG_WORKBENCH_HTML_SCHEMA_VERSION,
    secretValuesRead: false,
    statePersistence: "disabled",
    status: "ok",
  })
}
