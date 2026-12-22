import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import { getDb } from './server/db.ts';
import {
  createModel,
  deleteModel,
  getModelById,
  getSystemSettings,
  listModels,
  setDefaultModel,
  updateModel,
  updateSystemSettings,
} from './server/modules/config.ts';
import {
  createMinioSource,
  deleteMinioSource,
  deleteScript,
  deleteScriptsBatch,
  getMinioSourceById,
  getScriptById,
  importSqlScripts,
  listMinioSources,
  listScripts,
  pullScriptsFromMinio,
  testMinioConnection,
  updateMinioSource,
} from './server/modules/intake.ts';
import { BUILTIN_RULES } from './server/analysis/rulesCatalog.ts';
import {
  createAnalysisTask,
  deleteTask,
  getTaskById,
  listTasks,
} from './server/analysis/engine.ts';
import { getReportByTaskId, listReports } from './server/analysis/reportGenerator.ts';
import { analyzeSql, getAllRuleMetas, isValidDialect } from './server/analysis/ast/analyzerFactory.ts';
import { isEffectivelyEmpty } from './server/analysis/ast/astContext.ts';

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

// Initialize SQLite database on boot
getDb();

const app = express();
app.use(express.json({ limit: '25mb' }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024,
    files: 50,
  },
});

function asyncRoute(
  handler: (req: Request, res: Response, next: NextFunction) => Promise<void> | void
) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

// System settings (concurrency, truncation threshold)
app.get(
  '/api/settings',
  asyncRoute((_req, res) => {
    res.json(getSystemSettings());
  })
);

app.put(
  '/api/settings',
  asyncRoute((req, res) => {
    const updated = updateSystemSettings(req.body ?? {});
    res.json(updated);
  })
);

// Built-in rules catalog (closed 7 rules)
app.get('/api/rules', (_req, res) => {
  res.json(BUILTIN_RULES);
});

// Model Config CRUD
app.get(
  '/api/models',
  asyncRoute((_req, res) => {
    res.json(listModels());
  })
);

app.get(
  '/api/models/:id',
  asyncRoute((req, res) => {
    const model = getModelById(String(req.params.id));
    if (!model) {
      res.status(404).json({ error: '模型配置不存在' });
      return;
    }
    res.json(model);
  })
);

app.post(
  '/api/models',
  asyncRoute((req, res) => {
    const created = createModel(req.body ?? {});
    res.status(201).json(created);
  })
);

app.put(
  '/api/models/:id',
  asyncRoute((req, res) => {
    const updated = updateModel(String(req.params.id), req.body ?? {});
    res.json(updated);
  })
);

app.post(
  '/api/models/:id/default',
  asyncRoute((req, res) => {
    const updated = setDefaultModel(String(req.params.id));
    res.json(updated);
  })
);

app.delete(
  '/api/models/:id',
  asyncRoute((req, res) => {
    deleteModel(String(req.params.id));
    res.json({ ok: true });
  })
);

// MinIO Sources
app.get(
  '/api/minio-sources',
  asyncRoute((_req, res) => {
    res.json(listMinioSources());
  })
);

app.get(
  '/api/minio-sources/:id',
  asyncRoute((req, res) => {
    const src = getMinioSourceById(String(req.params.id));
    if (!src) {
      res.status(404).json({ error: 'MinIO 源不存在' });
      return;
    }
    res.json(src);
  })
);

app.post(
  '/api/minio-sources',
  asyncRoute((req, res) => {
    const created = createMinioSource(req.body ?? {});
    res.status(201).json(created);
  })
);

app.put(
  '/api/minio-sources/:id',
  asyncRoute((req, res) => {
    const updated = updateMinioSource(String(req.params.id), req.body ?? {});
    res.json(updated);
  })
);

app.delete(
  '/api/minio-sources/:id',
  asyncRoute((req, res) => {
    deleteMinioSource(String(req.params.id));
    res.json({ ok: true });
  })
);

app.post(
  '/api/minio-sources/test',
  asyncRoute(async (req, res) => {
    const result = await testMinioConnection(req.body ?? {});
    res.json(result);
  })
);

app.post(
  '/api/minio-sources/:id/pull',
  asyncRoute(async (req, res) => {
    const result = await pullScriptsFromMinio(String(req.params.id));
    res.json(result);
  })
);

// SQL Scripts Intake & Management
app.get(
  '/api/scripts',
  asyncRoute((req, res) => {
    const sourceType =
      req.query.sourceType === 'minio' || req.query.sourceType === 'import'
        ? req.query.sourceType
        : undefined;
    const dbType =
      req.query.dbType === 'MySQL' || req.query.dbType === 'PostgreSQL'
        ? req.query.dbType
        : undefined;
    const analysisStatus =
      req.query.analysisStatus === 'unanalyzed' || req.query.analysisStatus === 'analyzed'
        ? req.query.analysisStatus
        : undefined;
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    res.json(listScripts({ sourceType, dbType, analysisStatus, search }));
  })
);

app.get(
  '/api/scripts/:id',
  asyncRoute((req, res) => {
    const script = getScriptById(String(req.params.id));
    if (!script) {
      res.status(404).json({ error: '脚本条目不存在' });
      return;
    }
    res.json(script);
  })
);

app.post(
  '/api/scripts/import',
  asyncRoute((req, res) => {
    const result = importSqlScripts(req.body ?? {});
    res.status(201).json(result);
  })
);

app.post(
  '/api/scripts/upload',
  upload.array('files', 50),
  asyncRoute((req, res) => {
    const dbType = String(req.body?.dbType ?? '');
    const files = (req.files as Express.Multer.File[] | undefined) ?? [];
    if (files.length === 0) {
      res.status(400).json({ error: '请选择至少一个 .sql 文件' });
      return;
    }
    const items = files.map((f) => ({
      fileName: Buffer.from(f.originalname, 'latin1').toString('utf8'),
      content: f.buffer.toString('utf8'),
    }));
    const result = importSqlScripts({
      dbType,
      sourceLabel: '文件上传',
      items,
    });
    res.status(201).json(result);
  })
);

app.delete(
  '/api/scripts/:id',
  asyncRoute((req, res) => {
    deleteScript(String(req.params.id));
    res.json({ ok: true });
  })
);

app.post(
  '/api/scripts/batch-delete',
  asyncRoute((req, res) => {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(String) : [];
    const deleted = deleteScriptsBatch(ids);
    res.json({ ok: true, deleted });
  })
);

// Analysis Tasks
app.get(
  '/api/tasks',
  asyncRoute((_req, res) => {
    res.json(listTasks());
  })
);

app.get(
  '/api/tasks/:id',
  asyncRoute((req, res) => {
    const task = getTaskById(String(req.params.id));
    if (!task) {
      res.status(404).json({ error: '分析任务不存在' });
      return;
    }
    res.json(task);
  })
);

app.post(
  '/api/tasks',
  asyncRoute((req, res) => {
    const created = createAnalysisTask(req.body ?? {});
    res.status(201).json(created);
  })
);

app.delete(
  '/api/tasks/:id',
  asyncRoute((req, res) => {
    deleteTask(String(req.params.id));
    res.json({ ok: true });
  })
);

// Analysis Reports
app.get(
  '/api/reports',
  asyncRoute((_req, res) => {
    res.json(listReports());
  })
);

app.get(
  '/api/reports/:taskId',
  asyncRoute((req, res) => {
    const report = getReportByTaskId(String(req.params.taskId));
    if (!report) {
      res.status(404).json({ error: '该任务尚未生成报告或任务失败' });
      return;
    }
    res.json(report);
  })
);

app.get(
  '/api/reports/:taskId/download',
  asyncRoute((req, res) => {
    const taskId = String(req.params.taskId);
    const report = getReportByTaskId(taskId);
    if (!report || !report.htmlContent) {
      res.status(404).json({ error: '分析报告不存在' });
      return;
    }
    const safeTaskId = taskId.replace(/[^a-zA-Z0-9_-]/g, '');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="sql-analysis-report-${safeTaskId}.html"`
    );
    res.send(report.htmlContent);
  })
);

// Quick Analyze — single SQL static analysis
app.post(
  '/api/analyze',
  asyncRoute((req, res) => {
    const { sql, dialect } = req.body ?? {};

    // Validate dialect
    if (!isValidDialect(dialect)) {
      res.status(400).json({ error: 'dialect 参数无效，仅支持 "MySQL" 或 "PostgreSQL"' });
      return;
    }

    // Validate SQL: must be a non-empty string
    if (typeof sql !== 'string' || sql.length === 0) {
      res.status(400).json({ error: 'sql 参数不能为空' });
      return;
    }

    // Check max length (64KB)
    if (sql.length > 65536) {
      res.status(400).json({ error: 'SQL 文本超过最大限制 64KB' });
      return;
    }

    // Check if effectively empty (only comments/whitespace)
    if (isEffectivelyEmpty(sql)) {
      res.status(400).json({ error: 'SQL 不能为空或仅包含注释' });
      return;
    }

    const result = analyzeSql(sql, dialect);
    res.json(result);
  })
);

// List all registered analysis rules
app.get(
  '/api/analyze/rules',
  (_req, res) => {
    res.json(getAllRuleMetas());
  }
);

// API error handler
app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  const e = err as Error & { statusCode?: number };
  const status = e.statusCode && e.statusCode >= 400 ? e.statusCode : 400;
  res.status(status).json({ error: e.message || '请求处理失败' });
});

async function startServer() {
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build artifacts not found');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SQL Agent server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
