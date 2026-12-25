export type HeaderOperation = 'set' | 'append' | 'remove';

export interface HeaderRule {
  id: string;
  enabled: boolean;
  operation: HeaderOperation;
  name: string;
  value: string;
  comment?: string;
}

export type QueryParamOperation = 'set' | 'remove';

export interface QueryParamRule {
  id: string;
  enabled: boolean;
  operation: QueryParamOperation;
  key: string;
  value: string;
  comment?: string;
}

export type AuthPresetType = 'bearer' | 'basic' | 'apiKey';

export interface AuthPreset {
  id: string;
  enabled: boolean;
  type: AuthPresetType;
  label?: string;
  token?: string;
  username?: string;
  password?: string;
  headerName?: string;
  apiKey?: string;
  prefix?: string;
}

export const ALL_DNR_RESOURCE_TYPES = [
  'main_frame',
  'sub_frame',
  'stylesheet',
  'script',
  'image',
  'font',
  'object',
  'xmlhttprequest',
  'ping',
  'csp_report',
  'media',
  'websocket',
  'webtransport',
  'webbundle',
  'other',
] as const;

export type DnrResourceType = (typeof ALL_DNR_RESOURCE_TYPES)[number];

export interface UrlScopeFilter {
  includeDomains: string[];
  excludeDomains: string[];
  urlFilter?: string;
  regexFilter?: string;
  resourceTypes?: DnrResourceType[];
}

export interface Profile {
  id: string;
  name: string;
  description?: string;
  color: string;
  enabled: boolean;
  priority: number;
  requestHeaders: HeaderRule[];
  responseHeaders: HeaderRule[];
  queryParams: QueryParamRule[];
  authPresets: AuthPreset[];
  scope: UrlScopeFilter;
  createdAt: string;
  updatedAt: string;
}

export interface HeaderGuardState {
  schemaVersion: 1;
  globalEnabled: boolean;
  selectedProfileId: string | null;
  profiles: Profile[];
}

export interface DnrModifyHeaderInfo {
  header: string;
  operation: HeaderOperation;
  value?: string;
}

export interface DnrQueryKeyValue {
  key: string;
  value: string;
  replaceOnly?: boolean;
}

export interface DnrQueryTransform {
  addOrReplaceParams?: DnrQueryKeyValue[];
  removeParams?: string[];
}

export interface DnrRuleAction {
  type: 'modifyHeaders' | 'redirect';
  requestHeaders?: DnrModifyHeaderInfo[];
  responseHeaders?: DnrModifyHeaderInfo[];
  redirect?: {
    transform?: {
      queryTransform?: DnrQueryTransform;
    };
  };
}

export interface DnrRuleCondition {
  urlFilter?: string;
  regexFilter?: string;
  requestDomains?: string[];
  excludedRequestDomains?: string[];
  resourceTypes?: DnrResourceType[];
}

export interface DnrRule {
  id: number;
  priority: number;
  action: DnrRuleAction;
  condition: DnrRuleCondition;
}

export type DiagnosticSeverity = 'error' | 'warning';

export interface CompilationDiagnostic {
  severity: DiagnosticSeverity;
  code:
    | 'INVALID_HEADER_NAME'
    | 'INVALID_HEADER_VALUE'
    | 'INVALID_QUERY_KEY'
    | 'INVALID_QUERY_VALUE'
    | 'INVALID_DOMAIN'
    | 'INVALID_REGEX'
    | 'MUTUALLY_EXCLUSIVE_FILTERS'
    | 'INVALID_RESOURCE_TYPE'
    | 'QUOTA_EXCEEDED'
    | 'REGEX_QUOTA_EXCEEDED'
    | 'AUTH_PRESET_INCOMPLETE';
  profileId?: string;
  profileName?: string;
  itemId?: string;
  message: string;
}

export interface RuleOrigin {
  ruleId: number;
  profileId: string;
  profileName: string;
  kind: 'headers' | 'query';
}

export interface CompileOptions {
  maxDynamicRules?: number;
  maxRegexRules?: number;
}

export interface CompileStats {
  activeProfiles: number;
  totalRules: number;
  headerRules: number;
  queryRules: number;
  regexRules: number;
  maxDynamicRules: number;
  maxRegexRules: number;
  quotaExceeded: boolean;
  regexQuotaExceeded: boolean;
}

export interface CompileResult {
  rules: DnrRule[];
  diagnostics: CompilationDiagnostic[];
  origins: RuleOrigin[];
  stats: CompileStats;
}

export type ConflictTargetType = 'requestHeader' | 'responseHeader' | 'queryParam';

export interface ConflictParticipant {
  profileId: string;
  profileName: string;
  priority: number;
  operation: HeaderOperation | QueryParamOperation;
  source: 'header' | 'authPreset' | 'queryParam';
}

export interface ProfileConflict {
  id: string;
  severity: 'error' | 'warning';
  targetType: ConflictTargetType;
  targetName: string;
  winningProfile: ConflictParticipant;
  shadowedProfile: ConflictParticipant;
  overlapSummary: string;
  message: string;
  suggestion: string;
}

export interface EncryptedVaultEnvelope {
  format: 'headerguard-vault';
  version: 1;
  createdAt: string;
  kdf: {
    name: 'PBKDF2';
    hash: 'SHA-256';
    iterations: number;
    salt: string;
  };
  cipher: {
    name: 'AES-GCM';
    keyLength: 256;
    iv: string;
  };
  ciphertext: string;
}

export interface RedactedBundle {
  format: 'headerguard-redacted';
  version: 1;
  exportedAt: string;
  redacted: true;
  profiles: Profile[];
}

export interface NativeProfileBundle {
  format: 'headerguard-profiles';
  version: 1;
  exportedAt: string;
  profiles: Profile[];
}

export interface ImportResult {
  sourceFormat: 'modheader' | 'headerguard' | 'headerguard-redacted';
  profiles: Profile[];
  warnings: string[];
  stats: {
    profileCount: number;
    requestHeaderCount: number;
    responseHeaderCount: number;
    queryParamCount: number;
    authPresetCount: number;
    filterCount: number;
  };
}
