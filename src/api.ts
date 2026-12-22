import type {
  AnalysisReport,
  AnalysisTask,
  AnalyzeResponse,
  AnalyzeRuleMeta,
  BuiltinRule,
  DbDialect,
  MinioSource,
  ModelConfig,
  ModelParams,
  SqlScript,
  SystemSettings,
} from './types';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      ...(init?.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...(init?.headers ?? {}),
    },
  });
  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { error: text };
    }
  }
  if (!res.ok) {
    const errMsg =
      data && typeof data === 'object' && 'error' in data
        ? String((data as { error: unknown }).error)
        : `请求失败 (${res.status})`;
    throw new Error(errMsg);
  }
  return data as T;
}

export const api = {
  getSettings: () => request<SystemSettings>('/api/settings'),
  updateSettings: (payload: Partial<SystemSettings>) =>
    request<SystemSettings>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  getRules: () => request<BuiltinRule[]>('/api/rules'),

  listModels: () => request<ModelConfig[]>('/api/models'),
  createModel: (payload: {
    name: string;
    baseUrl: string;
    apiKey: string;
    modelName: string;
    params?: ModelParams;
    isDefault?: boolean;
  }) =>
    request<ModelConfig>('/api/models', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateModel: (
    id: string,
    payload: {
      name?: string;
      baseUrl?: string;
      apiKey?: string;
      modelName?: string;
      params?: ModelParams;
      isDefault?: boolean;
    }
  ) =>
    request<ModelConfig>(`/api/models/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  setDefaultModel: (id: string) =>
    request<ModelConfig>(`/api/models/${id}/default`, { method: 'POST' }),
  deleteModel: (id: string) =>
    request<{ ok: boolean }>(`/api/models/${id}`, { method: 'DELETE' }),

  listMinioSources: () => request<MinioSource[]>('/api/minio-sources'),
  createMinioSource: (payload: {
    name?: string;
    endpoint: string;
    accessKey: string;
    secretKey: string;
    bucket: string;
    prefix?: string;
    dbType: DbDialect;
    useSSL?: boolean;
  }) =>
    request<MinioSource>('/api/minio-sources', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateMinioSource: (
    id: string,
    payload: {
      name?: string;
      endpoint?: string;
      accessKey?: string;
      secretKey?: string;
      bucket?: string;
      prefix?: string;
      dbType?: DbDialect;
      useSSL?: boolean;
    }
  ) =>
    request<MinioSource>(`/api/minio-sources/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  deleteMinioSource: (id: string) =>
    request<{ ok: boolean }>(`/api/minio-sources/${id}`, { method: 'DELETE' }),
  testMinioConnection: (payload: {
    sourceId?: string;
    endpoint?: string;
    accessKey?: string;
    secretKey?: string;
    bucket?: string;
    prefix?: string;
    useSSL?: boolean;
  }) =>
    request<{ ok: boolean; message: string; sqlFileCount: number }>('/api/minio-sources/test', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  pullMinioScripts: (id: string) =>
    request<{ filesProcessed: number; statementsCreated: number; scripts: SqlScript[] }>(
      `/api/minio-sources/${id}/pull`,
      { method: 'POST' }
    ),

  listScripts: (filter?: {
    sourceType?: string;
    dbType?: string;
    analysisStatus?: string;
    search?: string;
  }) => {
    const qs = new URLSearchParams();
    if (filter?.sourceType && filter.sourceType !== 'all') qs.set('sourceType', filter.sourceType);
    if (filter?.dbType && filter.dbType !== 'all') qs.set('dbType', filter.dbType);
    if (filter?.analysisStatus && filter.analysisStatus !== 'all')
      qs.set('analysisStatus', filter.analysisStatus);
    if (filter?.search?.trim()) qs.set('search', filter.search.trim());
    const qStr = qs.toString();
    return request<SqlScript[]>(`/api/scripts${qStr ? `?${qStr}` : ''}`);
  },
  importScriptsText: (payload: {
    dbType: DbDialect;
    sourceLabel?: string;
    items: Array<{ fileName: string; content: string }>;
  }) =>
    request<{ filesProcessed: number; statementsCreated: number; scripts: SqlScript[] }>(
      '/api/scripts/import',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),
  uploadScriptFiles: (files: File[], dbType: DbDialect) => {
    const fd = new FormData();
    fd.append('dbType', dbType);
    for (const file of files) {
      fd.append('files', file);
    }
    return request<{ filesProcessed: number; statementsCreated: number; scripts: SqlScript[] }>(
      '/api/scripts/upload',
      {
        method: 'POST',
        body: fd,
      }
    );
  },
  deleteScript: (id: string) =>
    request<{ ok: boolean }>(`/api/scripts/${id}`, { method: 'DELETE' }),
  deleteScriptsBatch: (ids: string[]) =>
    request<{ ok: boolean; deleted: number }>('/api/scripts/batch-delete', {
      method: 'POST',
      body: JSON.stringify({ ids }),
    }),

  listTasks: () => request<AnalysisTask[]>('/api/tasks'),
  getTask: (id: string) => request<AnalysisTask>(`/api/tasks/${id}`),
  createTask: (payload: { name?: string; scriptIds: string[]; modelConfigId: string }) =>
    request<AnalysisTask>('/api/tasks', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteTask: (id: string) =>
    request<{ ok: boolean }>(`/api/tasks/${id}`, { method: 'DELETE' }),

  listReports: () => request<AnalysisReport[]>('/api/reports'),
  getReport: (taskId: string) => request<AnalysisReport>(`/api/reports/${taskId}`),

  // Quick Analyze
  analyzeSql: (sql: string, dialect: DbDialect) =>
    request<AnalyzeResponse>('/api/analyze', {
      method: 'POST',
      body: JSON.stringify({ sql, dialect }),
    }),
  getAnalyzeRules: () => request<AnalyzeRuleMeta[]>('/api/analyze/rules'),
};
