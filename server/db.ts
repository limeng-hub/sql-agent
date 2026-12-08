import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_PATH = path.join(DATA_DIR, 'sql_agent.db');

let dbInstance: DatabaseSync | null = null;

export function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance;

  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }

  const db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS model_configs (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      base_url TEXT NOT NULL,
      api_key_enc TEXT NOT NULL,
      model_name TEXT NOT NULL,
      params_json TEXT NOT NULL DEFAULT '{}',
      is_default INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS system_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS minio_sources (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      endpoint TEXT NOT NULL,
      access_key_enc TEXT NOT NULL,
      secret_key_enc TEXT NOT NULL,
      bucket TEXT NOT NULL,
      prefix TEXT NOT NULL DEFAULT '',
      db_type TEXT NOT NULL CHECK(db_type IN ('MySQL', 'PostgreSQL')),
      use_ssl INTEGER NOT NULL DEFAULT 0,
      last_pulled_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sql_scripts (
      id TEXT PRIMARY KEY,
      source_type TEXT NOT NULL CHECK(source_type IN ('minio', 'import')),
      source_id TEXT,
      source_label TEXT NOT NULL,
      file_name TEXT NOT NULL,
      notebook_id TEXT,
      notebook_name TEXT,
      paragraph_id TEXT,
      statement_index INTEGER NOT NULL,
      content TEXT NOT NULL,
      db_type TEXT NOT NULL CHECK(db_type IN ('MySQL', 'PostgreSQL')),
      analysis_status TEXT NOT NULL DEFAULT 'unanalyzed' CHECK(analysis_status IN ('unanalyzed', 'analyzed')),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS analysis_tasks (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      model_config_id TEXT NOT NULL,
      model_name_snapshot TEXT NOT NULL,
      model_display_snapshot TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('pending', 'running', 'completed', 'failed')),
      total_scripts INTEGER NOT NULL,
      completed_scripts INTEGER NOT NULL DEFAULT 0,
      concurrency_snapshot INTEGER NOT NULL,
      max_chars_snapshot INTEGER NOT NULL,
      error_message TEXT,
      created_at TEXT NOT NULL,
      started_at TEXT,
      completed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS analysis_task_items (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL REFERENCES analysis_tasks(id) ON DELETE CASCADE,
      script_id TEXT NOT NULL,
      source_type TEXT NOT NULL,
      source_label TEXT NOT NULL,
      file_name TEXT NOT NULL,
      notebook_id TEXT,
      notebook_name TEXT,
      paragraph_id TEXT,
      statement_index INTEGER NOT NULL,
      db_type TEXT NOT NULL CHECK(db_type IN ('MySQL', 'PostgreSQL')),
      content_snapshot TEXT NOT NULL,
      char_count INTEGER NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('pending', 'running', 'completed')),
      parse_error TEXT,
      llm_status TEXT NOT NULL DEFAULT 'pending',
      llm_error TEXT,
      truncated INTEGER NOT NULL DEFAULT 0,
      findings_json TEXT NOT NULL DEFAULT '[]',
      started_at TEXT,
      completed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS analysis_reports (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL UNIQUE REFERENCES analysis_tasks(id) ON DELETE CASCADE,
      html_content TEXT NOT NULL,
      summary_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_scripts_filter ON sql_scripts(source_type, db_type, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_task_items_task ON analysis_task_items(task_id);
  `);

  // Ensure new Zeppelin metadata columns exist on pre-existing databases
  const ensureColumn = (table: string, col: string, typeDef: string) => {
    const cols = db
      .prepare(`PRAGMA table_info(${table})`)
      .all() as unknown as Array<{ name: string }>;
    if (!cols.some((c) => c.name === col)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${typeDef}`);
    }
  };
  ensureColumn('sql_scripts', 'notebook_id', 'TEXT');
  ensureColumn('sql_scripts', 'notebook_name', 'TEXT');
  ensureColumn('sql_scripts', 'paragraph_id', 'TEXT');
  ensureColumn('sql_scripts', 'analysis_status', "TEXT NOT NULL DEFAULT 'unanalyzed'");
  ensureColumn('analysis_task_items', 'notebook_id', 'TEXT');
  ensureColumn('analysis_task_items', 'notebook_name', 'TEXT');
  ensureColumn('analysis_task_items', 'paragraph_id', 'TEXT');

  // Backfill scripts belonging to previously completed tasks
  db.exec(`
    UPDATE sql_scripts
    SET analysis_status = 'analyzed'
    WHERE analysis_status = 'unanalyzed'
      AND id IN (
        SELECT ati.script_id
        FROM analysis_task_items ati
        JOIN analysis_tasks t ON t.id = ati.task_id
        WHERE t.status = 'completed'
      )
  `);

  const now = new Date().toISOString();
  const insertSetting = db.prepare(
    'INSERT OR IGNORE INTO system_settings (key, value, updated_at) VALUES (?, ?, ?)'
  );
  insertSetting.run('analysis_concurrency', '4', now);
  insertSetting.run('max_script_chars', '8000', now);

  dbInstance = db;
  return db;
}

export function withTransaction<T>(fn: (db: DatabaseSync) => T): T {
  const db = getDb();
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn(db);
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback errors
    }
    throw err;
  }
}
