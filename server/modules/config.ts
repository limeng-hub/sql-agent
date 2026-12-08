import crypto from 'node:crypto';
import { decryptSecret, encryptSecret, maskSecret } from '../crypto.ts';
import { getDb, withTransaction } from '../db.ts';

export interface ModelParams {
  temperature?: number;
  maxTokens?: number;
  topP?: number;
}

export interface ModelConfigDTO {
  id: string;
  name: string;
  baseUrl: string;
  apiKeyMasked: string;
  modelName: string;
  params: ModelParams;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ModelConfigInternal extends ModelConfigDTO {
  apiKeyPlain: string;
}

export interface SystemSettingsDTO {
  analysisConcurrency: number;
  maxScriptChars: number;
}

interface ModelRow {
  id: string;
  name: string;
  base_url: string;
  api_key_enc: string;
  model_name: string;
  params_json: string;
  is_default: number;
  created_at: string;
  updated_at: string;
}

function validateBaseUrl(urlStr: string): string {
  const trimmed = urlStr.trim().replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Base URL 格式无效');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Base URL 必须使用 http 或 https 协议');
  }
  return trimmed;
}

function parseParams(raw: string): ModelParams {
  try {
    const obj = JSON.parse(raw);
    if (obj && typeof obj === 'object') return obj as ModelParams;
  } catch {
    // ignore
  }
  return {};
}

function toDto(row: ModelRow): ModelConfigDTO {
  let masked = '****';
  try {
    masked = maskSecret(decryptSecret(row.api_key_enc));
  } catch {
    masked = '****';
  }
  return {
    id: row.id,
    name: row.name,
    baseUrl: row.base_url,
    apiKeyMasked: masked,
    modelName: row.model_name,
    params: parseParams(row.params_json),
    isDefault: row.is_default === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listModels(): ModelConfigDTO[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM model_configs ORDER BY is_default DESC, created_at DESC')
    .all() as unknown as ModelRow[];
  return rows.map(toDto);
}

export function getModelById(id: string): ModelConfigDTO | null {
  const db = getDb();
  const row = db
    .prepare('SELECT * FROM model_configs WHERE id = ?')
    .get(id) as unknown as ModelRow | undefined;
  return row ? toDto(row) : null;
}

export function getModelWithSecret(id: string): ModelConfigInternal | null {
  const db = getDb();
  const row = db
    .prepare('SELECT * FROM model_configs WHERE id = ?')
    .get(id) as unknown as ModelRow | undefined;
  if (!row) return null;
  const plain = decryptSecret(row.api_key_enc);
  return {
    ...toDto(row),
    apiKeyPlain: plain,
  };
}

export function createModel(input: {
  name: string;
  baseUrl: string;
  apiKey: string;
  modelName: string;
  params?: ModelParams;
  isDefault?: boolean;
}): ModelConfigDTO {
  const name = (input.name ?? '').trim();
  const modelName = (input.modelName ?? '').trim();
  const apiKey = (input.apiKey ?? '').trim();
  if (!name) throw new Error('显示名称不能为空');
  if (!input.baseUrl?.trim()) throw new Error('Base URL 不能为空');
  if (!apiKey) throw new Error('API Key 不能为空');
  if (!modelName) throw new Error('模型名不能为空');

  const baseUrl = validateBaseUrl(input.baseUrl);
  const enc = encryptSecret(apiKey);
  const paramsJson = JSON.stringify(sanitizeParams(input.params));
  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  withTransaction((db) => {
    const countRow = db
      .prepare('SELECT COUNT(*) as cnt FROM model_configs')
      .get() as unknown as { cnt: number };
    const shouldBeDefault = input.isDefault === true || countRow.cnt === 0;
    if (shouldBeDefault) {
      db.prepare('UPDATE model_configs SET is_default = 0').run();
    }
    db.prepare(
      `INSERT INTO model_configs
       (id, name, base_url, api_key_enc, model_name, params_json, is_default, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, name, baseUrl, enc, modelName, paramsJson, shouldBeDefault ? 1 : 0, now, now);
  });

  const created = getModelById(id);
  if (!created) throw new Error('创建模型失败');
  return created;
}

export function updateModel(
  id: string,
  input: {
    name?: string;
    baseUrl?: string;
    apiKey?: string;
    modelName?: string;
    params?: ModelParams;
    isDefault?: boolean;
  }
): ModelConfigDTO {
  const db = getDb();
  const existing = db
    .prepare('SELECT * FROM model_configs WHERE id = ?')
    .get(id) as unknown as ModelRow | undefined;
  if (!existing) {
    throw new Error('模型配置不存在');
  }

  const name = input.name !== undefined ? input.name.trim() : existing.name;
  const modelName = input.modelName !== undefined ? input.modelName.trim() : existing.model_name;
  const baseUrl =
    input.baseUrl !== undefined ? validateBaseUrl(input.baseUrl) : existing.base_url;
  if (!name) throw new Error('显示名称不能为空');
  if (!modelName) throw new Error('模型名不能为空');

  const apiKeyTrimmed = input.apiKey?.trim();
  const apiKeyEnc = apiKeyTrimmed ? encryptSecret(apiKeyTrimmed) : existing.api_key_enc;
  const paramsJson =
    input.params !== undefined
      ? JSON.stringify(sanitizeParams(input.params))
      : existing.params_json;
  const now = new Date().toISOString();

  withTransaction((txDb) => {
    let nextDefault = existing.is_default;
    if (input.isDefault === true) {
      txDb.prepare('UPDATE model_configs SET is_default = 0').run();
      nextDefault = 1;
    } else if (input.isDefault === false && existing.is_default === 1) {
      // Prevent leaving system without default if user unchecks without transferring
      nextDefault = 1;
    }

    txDb
      .prepare(
        `UPDATE model_configs
         SET name = ?, base_url = ?, api_key_enc = ?, model_name = ?, params_json = ?, is_default = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(name, baseUrl, apiKeyEnc, modelName, paramsJson, nextDefault, now, id);
  });

  const updated = getModelById(id);
  if (!updated) throw new Error('更新模型失败');
  return updated;
}

export function setDefaultModel(id: string): ModelConfigDTO {
  const db = getDb();
  const existing = db
    .prepare('SELECT * FROM model_configs WHERE id = ?')
    .get(id) as unknown as ModelRow | undefined;
  if (!existing) {
    throw new Error('模型配置不存在');
  }
  const now = new Date().toISOString();
  withTransaction((txDb) => {
    txDb.prepare('UPDATE model_configs SET is_default = 0').run();
    txDb
      .prepare('UPDATE model_configs SET is_default = 1, updated_at = ? WHERE id = ?')
      .run(now, id);
  });
  return getModelById(id)!;
}

export function deleteModel(id: string): void {
  const db = getDb();
  const existing = db
    .prepare('SELECT * FROM model_configs WHERE id = ?')
    .get(id) as unknown as ModelRow | undefined;
  if (!existing) {
    throw new Error('模型配置不存在');
  }
  if (existing.is_default === 1) {
    const err = new Error('请先转移默认模型') as Error & { statusCode?: number };
    err.statusCode = 400;
    throw err;
  }
  db.prepare('DELETE FROM model_configs WHERE id = ?').run(id);
}

function sanitizeParams(params?: ModelParams): ModelParams {
  if (!params || typeof params !== 'object') return {};
  const result: ModelParams = {};
  if (typeof params.temperature === 'number' && Number.isFinite(params.temperature)) {
    result.temperature = Math.min(2, Math.max(0, params.temperature));
  }
  if (typeof params.maxTokens === 'number' && Number.isFinite(params.maxTokens)) {
    result.maxTokens = Math.min(128000, Math.max(64, Math.floor(params.maxTokens)));
  }
  if (typeof params.topP === 'number' && Number.isFinite(params.topP)) {
    result.topP = Math.min(1, Math.max(0, params.topP));
  }
  return result;
}

export function getSystemSettings(): SystemSettingsDTO {
  const db = getDb();
  const rows = db
    .prepare('SELECT key, value FROM system_settings')
    .all() as unknown as Array<{ key: string; value: string }>;
  const map = new Map(rows.map((r) => [r.key, r.value]));
  const concurrency = Math.max(1, Math.min(32, Number(map.get('analysis_concurrency') ?? 4) || 4));
  const maxScriptChars = Math.max(
    200,
    Math.min(500000, Number(map.get('max_script_chars') ?? 8000) || 8000)
  );
  return {
    analysisConcurrency: concurrency,
    maxScriptChars,
  };
}

export function updateSystemSettings(input: Partial<SystemSettingsDTO>): SystemSettingsDTO {
  const db = getDb();
  const now = new Date().toISOString();
  const current = getSystemSettings();

  const nextConcurrency =
    input.analysisConcurrency !== undefined
      ? Math.floor(Number(input.analysisConcurrency))
      : current.analysisConcurrency;
  if (!Number.isFinite(nextConcurrency) || nextConcurrency < 1 || nextConcurrency > 32) {
    throw new Error('并发数必须为 1 到 32 之间的整数');
  }

  const nextMaxChars =
    input.maxScriptChars !== undefined
      ? Math.floor(Number(input.maxScriptChars))
      : current.maxScriptChars;
  if (!Number.isFinite(nextMaxChars) || nextMaxChars < 200 || nextMaxChars > 500000) {
    throw new Error('脚本截断阈值必须为 200 到 500000 之间的整数');
  }

  const upsert = db.prepare(
    `INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  );
  upsert.run('analysis_concurrency', String(nextConcurrency), now);
  upsert.run('max_script_chars', String(nextMaxChars), now);

  return getSystemSettings();
}
