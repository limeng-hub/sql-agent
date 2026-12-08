import crypto from 'node:crypto';
import * as Minio from 'minio';
import { decryptSecret, encryptSecret, maskSecret } from '../crypto.ts';
import { getDb, withTransaction } from '../db.ts';
import { type DbDialect, splitSqlStatements } from './sqlSplitter.ts';
import { parseZplnNotebook } from './zplnParser.ts';

export interface MinioSourceDTO {
  id: string;
  name: string;
  endpoint: string;
  accessKeyMasked: string;
  secretKeyMasked: string;
  bucket: string;
  prefix: string;
  dbType: DbDialect;
  useSSL: boolean;
  lastPulledAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SqlScriptDTO {
  id: string;
  sourceType: 'minio' | 'import';
  sourceId: string | null;
  sourceLabel: string;
  fileName: string;
  notebookId: string | null;
  notebookName: string | null;
  paragraphId: string | null;
  statementIndex: number;
  content: string;
  dbType: DbDialect;
  analysisStatus: 'unanalyzed' | 'analyzed';
  createdAt: string;
}

interface MinioRow {
  id: string;
  name: string;
  endpoint: string;
  access_key_enc: string;
  secret_key_enc: string;
  bucket: string;
  prefix: string;
  db_type: DbDialect;
  use_ssl: number;
  last_pulled_at: string | null;
  created_at: string;
  updated_at: string;
}

interface ScriptRow {
  id: string;
  source_type: 'minio' | 'import';
  source_id: string | null;
  source_label: string;
  file_name: string;
  notebook_id: string | null;
  notebook_name: string | null;
  paragraph_id: string | null;
  statement_index: number;
  content: string;
  db_type: DbDialect;
  analysis_status: 'unanalyzed' | 'analyzed';
  created_at: string;
}

function validateDialect(dbType: string): DbDialect {
  if (dbType !== 'MySQL' && dbType !== 'PostgreSQL') {
    throw new Error('数据库方言仅支持 MySQL 或 PostgreSQL');
  }
  return dbType;
}

function parseMinioEndpoint(rawEndpoint: string, explicitUseSSL?: boolean): {
  host: string;
  port: number;
  useSSL: boolean;
  normalizedEndpoint: string;
} {
  const trimmed = rawEndpoint.trim();
  if (!trimmed) throw new Error('MinIO endpoint 不能为空');

  let parsed: URL;
  if (/^https?:\/\//i.test(trimmed)) {
    parsed = new URL(trimmed);
  } else {
    const scheme = explicitUseSSL ? 'https://' : 'http://';
    parsed = new URL(`${scheme}${trimmed}`);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('MinIO endpoint 仅支持 http 或 https 协议');
  }

  // Block cloud metadata service addresses
  if (parsed.hostname === '169.254.169.254' || parsed.hostname === 'metadata.google.internal') {
    throw new Error('不允许连接云元数据地址');
  }

  const useSSL = parsed.protocol === 'https:';
  const port = parsed.port ? Number(parsed.port) : useSSL ? 443 : 9000;
  if (!Number.isFinite(port) || port <= 0 || port > 65535) {
    throw new Error('MinIO 端口无效');
  }

  return {
    host: parsed.hostname,
    port,
    useSSL,
    normalizedEndpoint: `${parsed.protocol}//${parsed.hostname}:${port}`,
  };
}

function createMinioClient(params: {
  endpoint: string;
  accessKey: string;
  secretKey: string;
  useSSL?: boolean;
}): Minio.Client {
  const parsed = parseMinioEndpoint(params.endpoint, params.useSSL);
  return new Minio.Client({
    endPoint: parsed.host,
    port: parsed.port,
    useSSL: parsed.useSSL,
    accessKey: params.accessKey,
    secretKey: params.secretKey,
  });
}

function toMinioDto(row: MinioRow): MinioSourceDTO {
  let akMasked = '****';
  let skMasked = '****';
  try {
    akMasked = maskSecret(decryptSecret(row.access_key_enc));
  } catch {
    akMasked = '****';
  }
  try {
    skMasked = maskSecret(decryptSecret(row.secret_key_enc));
  } catch {
    skMasked = '****';
  }

  return {
    id: row.id,
    name: row.name,
    endpoint: row.endpoint,
    accessKeyMasked: akMasked,
    secretKeyMasked: skMasked,
    bucket: row.bucket,
    prefix: row.prefix,
    dbType: row.db_type,
    useSSL: row.use_ssl === 1,
    lastPulledAt: row.last_pulled_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toScriptDto(row: ScriptRow): SqlScriptDTO {
  return {
    id: row.id,
    sourceType: row.source_type,
    sourceId: row.source_id,
    sourceLabel: row.source_label,
    fileName: row.file_name,
    notebookId: row.notebook_id ?? null,
    notebookName: row.notebook_name ?? null,
    paragraphId: row.paragraph_id ?? null,
    statementIndex: row.statement_index,
    content: row.content,
    dbType: row.db_type,
    analysisStatus: row.analysis_status === 'analyzed' ? 'analyzed' : 'unanalyzed',
    createdAt: row.created_at,
  };
}

export function listMinioSources(): MinioSourceDTO[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM minio_sources ORDER BY created_at DESC')
    .all() as unknown as MinioRow[];
  return rows.map(toMinioDto);
}

export function getMinioSourceById(id: string): MinioSourceDTO | null {
  const db = getDb();
  const row = db
    .prepare('SELECT * FROM minio_sources WHERE id = ?')
    .get(id) as unknown as MinioRow | undefined;
  return row ? toMinioDto(row) : null;
}

export function createMinioSource(input: {
  name?: string;
  endpoint: string;
  accessKey: string;
  secretKey: string;
  bucket: string;
  prefix?: string;
  dbType: string;
  useSSL?: boolean;
}): MinioSourceDTO {
  const bucket = (input.bucket ?? '').trim();
  const accessKey = (input.accessKey ?? '').trim();
  const secretKey = (input.secretKey ?? '').trim();
  if (!bucket) throw new Error('Bucket 不能为空');
  if (!accessKey) throw new Error('AccessKey 不能为空');
  if (!secretKey) throw new Error('SecretKey 不能为空');

  const dbType = validateDialect(input.dbType);
  const parsed = parseMinioEndpoint(input.endpoint, input.useSSL);
  const name = (input.name ?? '').trim() || `${bucket} (${dbType})`;
  const prefix = (input.prefix ?? '').trim().replace(/^\/+/, '');
  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  const db = getDb();
  db.prepare(
    `INSERT INTO minio_sources
     (id, name, endpoint, access_key_enc, secret_key_enc, bucket, prefix, db_type, use_ssl, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    name,
    parsed.normalizedEndpoint,
    encryptSecret(accessKey),
    encryptSecret(secretKey),
    bucket,
    prefix,
    dbType,
    parsed.useSSL ? 1 : 0,
    now,
    now
  );

  return getMinioSourceById(id)!;
}

export function updateMinioSource(
  id: string,
  input: {
    name?: string;
    endpoint?: string;
    accessKey?: string;
    secretKey?: string;
    bucket?: string;
    prefix?: string;
    dbType?: string;
    useSSL?: boolean;
  }
): MinioSourceDTO {
  const db = getDb();
  const existing = db
    .prepare('SELECT * FROM minio_sources WHERE id = ?')
    .get(id) as unknown as MinioRow | undefined;
  if (!existing) throw new Error('MinIO 源不存在');

  const bucket = input.bucket !== undefined ? input.bucket.trim() : existing.bucket;
  if (!bucket) throw new Error('Bucket 不能为空');

  const dbType =
    input.dbType !== undefined ? validateDialect(input.dbType) : existing.db_type;
  const parsed =
    input.endpoint !== undefined
      ? parseMinioEndpoint(input.endpoint, input.useSSL ?? existing.use_ssl === 1)
      : parseMinioEndpoint(existing.endpoint, input.useSSL ?? existing.use_ssl === 1);

  const name =
    input.name !== undefined ? input.name.trim() || `${bucket} (${dbType})` : existing.name;
  const prefix =
    input.prefix !== undefined ? input.prefix.trim().replace(/^\/+/, '') : existing.prefix;
  const akEnc = input.accessKey?.trim()
    ? encryptSecret(input.accessKey.trim())
    : existing.access_key_enc;
  const skEnc = input.secretKey?.trim()
    ? encryptSecret(input.secretKey.trim())
    : existing.secret_key_enc;
  const now = new Date().toISOString();

  db.prepare(
    `UPDATE minio_sources
     SET name = ?, endpoint = ?, access_key_enc = ?, secret_key_enc = ?, bucket = ?, prefix = ?, db_type = ?, use_ssl = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    name,
    parsed.normalizedEndpoint,
    akEnc,
    skEnc,
    bucket,
    prefix,
    dbType,
    parsed.useSSL ? 1 : 0,
    now,
    id
  );

  return getMinioSourceById(id)!;
}

export function deleteMinioSource(id: string): void {
  const db = getDb();
  const res = db.prepare('DELETE FROM minio_sources WHERE id = ?').run(id);
  if (res.changes === 0) {
    throw new Error('MinIO 源不存在');
  }
}

export async function testMinioConnection(input: {
  sourceId?: string;
  endpoint?: string;
  accessKey?: string;
  secretKey?: string;
  bucket?: string;
  prefix?: string;
  useSSL?: boolean;
}): Promise<{ ok: boolean; message: string; sqlFileCount: number }> {
  let endpoint = input.endpoint ?? '';
  let accessKey = input.accessKey?.trim() ?? '';
  let secretKey = input.secretKey?.trim() ?? '';
  let bucket = input.bucket?.trim() ?? '';
  let prefix = (input.prefix ?? '').trim().replace(/^\/+/, '');
  let useSSL = input.useSSL;

  if (input.sourceId) {
    const db = getDb();
    const row = db
      .prepare('SELECT * FROM minio_sources WHERE id = ?')
      .get(input.sourceId) as unknown as MinioRow | undefined;
    if (!row) throw new Error('MinIO 源不存在');
    endpoint = endpoint || row.endpoint;
    accessKey = accessKey || decryptSecret(row.access_key_enc);
    secretKey = secretKey || decryptSecret(row.secret_key_enc);
    bucket = bucket || row.bucket;
    prefix = input.prefix !== undefined ? prefix : row.prefix;
    useSSL = useSSL ?? row.use_ssl === 1;
  }

  if (!endpoint || !accessKey || !secretKey || !bucket) {
    throw new Error('请填写完整的 Endpoint、AccessKey、SecretKey 与 Bucket');
  }

  const client = createMinioClient({ endpoint, accessKey, secretKey, useSSL });
  const exists = await client.bucketExists(bucket);
  if (!exists) {
    throw new Error(`Bucket "${bucket}" 不存在或无访问权限`);
  }

  let zplnFileCount = 0;
  await new Promise<void>((resolve, reject) => {
    const stream = client.listObjectsV2(bucket, prefix, true);
    const timer = setTimeout(() => {
      stream.destroy();
      reject(new Error('列出 MinIO 对象超时'));
    }, 10000);
    stream.on('data', (obj) => {
      if (obj.name && obj.name.toLowerCase().endsWith('.zpln')) {
        zplnFileCount++;
      }
    });
    stream.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    stream.on('end', () => {
      clearTimeout(timer);
      resolve();
    });
  });

  return {
    ok: true,
    message: `连接成功，Bucket "${bucket}" 可访问，匹配 ${zplnFileCount} 个 .zpln 文件`,
    sqlFileCount: zplnFileCount,
  };
}

async function readStreamToString(stream: NodeJS.ReadableStream): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

export async function pullScriptsFromMinio(sourceId: string): Promise<{
  filesProcessed: number;
  statementsCreated: number;
  scripts: SqlScriptDTO[];
}> {
  const db = getDb();
  const row = db
    .prepare('SELECT * FROM minio_sources WHERE id = ?')
    .get(sourceId) as unknown as MinioRow | undefined;
  if (!row) throw new Error('MinIO 源不存在');

  const accessKey = decryptSecret(row.access_key_enc);
  const secretKey = decryptSecret(row.secret_key_enc);
  const client = createMinioClient({
    endpoint: row.endpoint,
    accessKey,
    secretKey,
    useSSL: row.use_ssl === 1,
  });

  const exists = await client.bucketExists(row.bucket);
  if (!exists) {
    throw new Error(`Bucket "${row.bucket}" 不存在或无访问权限`);
  }

  const objectNames: string[] = [];
  await new Promise<void>((resolve, reject) => {
    const stream = client.listObjectsV2(row.bucket, row.prefix, true);
    stream.on('data', (obj) => {
      if (obj.name && obj.name.toLowerCase().endsWith('.zpln')) {
        objectNames.push(obj.name);
      }
    });
    stream.on('error', reject);
    stream.on('end', resolve);
  });

  objectNames.sort();

  const allPrepared: Array<{
    fileName: string;
    notebookId: string;
    notebookName: string;
    paragraphId: string;
    statements: string[];
  }> = [];

  for (const objName of objectNames) {
    const objStream = await client.getObject(row.bucket, objName);
    const text = await readStreamToString(objStream);
    const paragraphs = parseZplnNotebook(text, objName);
    for (const para of paragraphs) {
      const statements = splitSqlStatements(para.sqlBody, row.db_type);
      if (statements.length > 0) {
        allPrepared.push({
          fileName: objName,
          notebookId: para.notebookId,
          notebookName: para.notebookName,
          paragraphId: para.paragraphId,
          statements,
        });
      }
    }
  }

  const now = new Date().toISOString();
  const createdIds: string[] = [];

  withTransaction((txDb) => {
    const insert = txDb.prepare(
      `INSERT INTO sql_scripts
       (id, source_type, source_id, source_label, file_name, notebook_id, notebook_name, paragraph_id, statement_index, content, db_type, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const entry of allPrepared) {
      entry.statements.forEach((stmt, idx) => {
        const id = crypto.randomUUID();
        insert.run(
          id,
          'minio',
          row.id,
          row.name,
          entry.fileName,
          entry.notebookId,
          entry.notebookName,
          entry.paragraphId,
          idx + 1,
          stmt,
          row.db_type,
          now
        );
        createdIds.push(id);
      });
    }
    txDb
      .prepare('UPDATE minio_sources SET last_pulled_at = ?, updated_at = ? WHERE id = ?')
      .run(now, now, row.id);
  });

  const scripts = createdIds
    .map((id) => getScriptById(id))
    .filter((s): s is SqlScriptDTO => s !== null);

  return {
    filesProcessed: objectNames.length,
    statementsCreated: createdIds.length,
    scripts,
  };
}

export function importSqlScripts(input: {
  dbType: string;
  sourceLabel?: string;
  items: Array<{ fileName: string; content: string }>;
}): { filesProcessed: number; statementsCreated: number; scripts: SqlScriptDTO[] } {
  const dbType = validateDialect(input.dbType);
  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new Error('请至少提供一份 SQL 脚本内容');
  }

  const label = (input.sourceLabel ?? '').trim() || '手动导入';
  const now = new Date().toISOString();
  const createdIds: string[] = [];

  withTransaction((txDb) => {
    const insert = txDb.prepare(
      `INSERT INTO sql_scripts
       (id, source_type, source_id, source_label, file_name, notebook_id, notebook_name, paragraph_id, statement_index, content, db_type, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const item of input.items) {
      const fileName = (item.fileName ?? '').trim() || 'pasted_script.sql';
      if (fileName.toLowerCase().endsWith('.zpln')) {
        throw new Error('手动导入仅支持 .sql 文件或 SQL 文本，不支持 .zpln 文件（请通过 MinIO 源拉取）');
      }
      const content = String(item.content ?? '');
      if (!content.trim()) continue;
      const statements = splitSqlStatements(content, dbType);
      statements.forEach((stmt, idx) => {
        const id = crypto.randomUUID();
        insert.run(id, 'import', null, label, fileName, null, null, null, idx + 1, stmt, dbType, now);
        createdIds.push(id);
      });
    }
  });

  if (createdIds.length === 0) {
    throw new Error('未解析出有效的 SQL 语句');
  }

  const scripts = createdIds
    .map((id) => getScriptById(id))
    .filter((s): s is SqlScriptDTO => s !== null);

  return {
    filesProcessed: input.items.length,
    statementsCreated: createdIds.length,
    scripts,
  };
}

export function listScripts(filter?: {
  sourceType?: 'minio' | 'import';
  dbType?: DbDialect;
  analysisStatus?: 'unanalyzed' | 'analyzed';
  search?: string;
}): SqlScriptDTO[] {
  const db = getDb();
  const clauses: string[] = [];
  const params: Array<string> = [];

  if (filter?.sourceType === 'minio' || filter?.sourceType === 'import') {
    clauses.push('source_type = ?');
    params.push(filter.sourceType);
  }
  if (filter?.dbType === 'MySQL' || filter?.dbType === 'PostgreSQL') {
    clauses.push('db_type = ?');
    params.push(filter.dbType);
  }
  if (filter?.analysisStatus === 'unanalyzed' || filter?.analysisStatus === 'analyzed') {
    clauses.push('analysis_status = ?');
    params.push(filter.analysisStatus);
  }
  if (filter?.search?.trim()) {
    clauses.push(
      '(file_name LIKE ? OR content LIKE ? OR source_label LIKE ? OR COALESCE(notebook_name, \'\') LIKE ? OR COALESCE(notebook_id, \'\') LIKE ? OR COALESCE(paragraph_id, \'\') LIKE ?)'
    );
    const q = `%${filter.search.trim()}%`;
    params.push(q, q, q, q, q, q);
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const sql = `SELECT * FROM sql_scripts ${where} ORDER BY created_at DESC, file_name ASC, COALESCE(paragraph_id, '') ASC, statement_index ASC`;
  const rows = db.prepare(sql).all(...params) as unknown as ScriptRow[];
  return rows.map(toScriptDto);
}

export function getScriptById(id: string): SqlScriptDTO | null {
  const db = getDb();
  const row = db
    .prepare('SELECT * FROM sql_scripts WHERE id = ?')
    .get(id) as unknown as ScriptRow | undefined;
  return row ? toScriptDto(row) : null;
}

export function deleteScript(id: string): void {
  const db = getDb();
  const res = db.prepare('DELETE FROM sql_scripts WHERE id = ?').run(id);
  if (res.changes === 0) {
    throw new Error('脚本条目不存在');
  }
}

export function deleteScriptsBatch(ids: string[]): number {
  if (!Array.isArray(ids) || ids.length === 0) return 0;
  let deleted = 0;
  withTransaction((txDb) => {
    const stmt = txDb.prepare('DELETE FROM sql_scripts WHERE id = ?');
    for (const id of ids) {
      const res = stmt.run(id);
      deleted += Number(res.changes ?? 0);
    }
  });
  return deleted;
}
