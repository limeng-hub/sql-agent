import crypto from 'node:crypto';
import { getDb } from '../db.ts';
import type { AnalysisTaskDTO, AnalysisTaskItemDTO } from './engine.ts';

export interface ReportSummary {
  totalScripts: number;
  totalFindings: number;
  bySeverity: Record<'critical' | 'high' | 'medium' | 'low', number>;
  byRuleCode: Record<string, number>;
  byDialect: Record<'MySQL' | 'PostgreSQL', number>;
  truncatedCount: number;
  llmFailedCount: number;
  parseFailedCount: number;
}

export interface AnalysisReportDTO {
  id: string;
  taskId: string;
  taskName: string;
  modelDisplaySnapshot: string;
  modelNameSnapshot: string;
  taskCreatedAt: string;
  taskCompletedAt: string | null;
  summary: ReportSummary;
  htmlContent?: string;
  createdAt: string;
}

interface ReportRow {
  id: string;
  task_id: string;
  html_content: string;
  summary_json: string;
  created_at: string;
  task_name?: string;
  model_display_snapshot?: string;
  model_name_snapshot?: string;
  task_created_at?: string;
  task_completed_at?: string | null;
}

function escapeHtml(raw: string): string {
  return String(raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatTs(iso: string | null): string {
  if (!iso) return '—';
  return iso.replace('T', ' ').slice(0, 19) + ' UTC';
}

const SEVERITY_LABEL: Record<string, string> = {
  critical: '严重 (Critical)',
  high: '高危 (High)',
  medium: '中危 (Medium)',
  low: '低危 (Low)',
};

const SOURCE_LABEL: Record<string, string> = {
  rule: '内置规则',
  llm: 'LLM 深度分析',
  'rule+llm': '规则 + LLM 合并',
};

export function computeSummary(items: AnalysisTaskItemDTO[]): ReportSummary {
  const bySeverity: Record<'critical' | 'high' | 'medium' | 'low', number> = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
  };
  const byRuleCode: Record<string, number> = {};
  const byDialect: Record<'MySQL' | 'PostgreSQL', number> = {
    MySQL: 0,
    PostgreSQL: 0,
  };

  let totalFindings = 0;
  let truncatedCount = 0;
  let llmFailedCount = 0;
  let parseFailedCount = 0;

  for (const item of items) {
    byDialect[item.dbType] = (byDialect[item.dbType] ?? 0) + 1;
    if (item.truncated) truncatedCount++;
    if (item.llmStatus === 'failed') llmFailedCount++;
    if (item.parseError) parseFailedCount++;

    for (const f of item.findings) {
      totalFindings++;
      bySeverity[f.severity] = (bySeverity[f.severity] ?? 0) + 1;
      const codeKey = f.ruleCode || 'LLM独立发现';
      byRuleCode[codeKey] = (byRuleCode[codeKey] ?? 0) + 1;
    }
  }

  return {
    totalScripts: items.length,
    totalFindings,
    bySeverity,
    byRuleCode,
    byDialect,
    truncatedCount,
    llmFailedCount,
    parseFailedCount,
  };
}

export function renderHtmlReport(task: AnalysisTaskDTO, summary: ReportSummary): string {
  const items = task.items ?? [];
  const ruleEntries = Object.entries(summary.byRuleCode).sort((a, b) => b[1] - a[1]);

  const ruleRowsHtml =
    ruleEntries.length === 0
      ? '<tr><td colspan="2" class="muted">未发现问题</td></tr>'
      : ruleEntries
          .map(
            ([code, count]) =>
              `<tr><td><code>${escapeHtml(code)}</code></td><td class="num">${count}</td></tr>`
          )
          .join('');

  const scriptSectionsHtml = items
    .map((item, idx) => {
      const alerts: string[] = [];
      if (item.truncated) {
        alerts.push(
          `<div class="notice notice-warn"><strong>内容过长已截断</strong>：脚本原文共 ${item.charCount} 字符，送入 LLM 分析前已截断至前 ${task.maxCharsSnapshot} 字符（静态规则检测仍基于完整内容）。</div>`
        );
      }
      if (item.parseError) {
        alerts.push(
          `<div class="notice notice-err"><strong>语句解析失败</strong>（已跳过静态规则检测）：${escapeHtml(item.parseError)}</div>`
        );
      }
      if (item.llmStatus === 'failed') {
        alerts.push(
          `<div class="notice notice-err"><strong>LLM 分析失败</strong>：${escapeHtml(item.llmError || '模型调用失败')}（已保留内置规则检测结果）</div>`
        );
      }

      const findingsHtml =
        item.findings.length === 0
          ? '<p class="empty-ok">未检出明显性能或安全问题。</p>'
          : `<table class="findings-table">
              <thead>
                <tr>
                  <th style="width:110px">规则 / 来源</th>
                  <th style="width:115px">级别</th>
                  <th style="width:26%">问题描述</th>
                  <th>具体优化方案</th>
                </tr>
              </thead>
              <tbody>
                ${item.findings
                  .map(
                    (f) => `
                  <tr>
                    <td>
                      <div class="code-id">${escapeHtml(f.ruleCode || 'LLM')}</div>
                      <div class="sub">${escapeHtml(SOURCE_LABEL[f.source] || f.source)}</div>
                    </td>
                    <td><span class="sev sev-${escapeHtml(f.severity)}">${escapeHtml(
                      SEVERITY_LABEL[f.severity] || f.severity
                    )}</span></td>
                    <td>
                      <div class="f-title">${escapeHtml(f.title)}</div>
                      <div class="f-desc">${escapeHtml(f.description)}</div>
                      ${
                        f.snippet
                          ? `<pre class="snippet">${escapeHtml(f.snippet)}</pre>`
                          : ''
                      }
                    </td>
                    <td><div class="f-sug">${escapeHtml(f.suggestion)}</div></td>
                  </tr>`
                  )
                  .join('')}
              </tbody>
            </table>`;

      const zplnMetaHtml =
        item.notebookName || item.notebookId || item.paragraphId
          ? `<span>·</span><span>Notebook：${escapeHtml(
              item.notebookName || '—'
            )}（${escapeHtml(item.notebookId || '—')}）</span><span>·</span><span>段落：${escapeHtml(
              item.paragraphId || '—'
            )}</span>`
          : '';

      return `
      <section class="script-block">
        <div class="script-head">
          <div>
            <h3>${idx + 1}. ${escapeHtml(item.fileName)} · 语句 #${item.statementIndex}</h3>
            <div class="meta-line">
              <span>方言：<strong>${escapeHtml(item.dbType)}</strong></span>
              <span>·</span>
              <span>来源：${escapeHtml(item.sourceType === 'minio' ? 'MinIO' : '手动导入')}（${escapeHtml(
        item.sourceLabel
      )}）</span>
              ${zplnMetaHtml}
              <span>·</span>
              <span>字符数：${item.charCount}</span>
              <span>·</span>
              <span>检出问题：${item.findings.length} 项</span>
            </div>
          </div>
        </div>
        ${alerts.join('')}
        <details class="sql-details" open>
          <summary>SQL 原文片段</summary>
          <pre class="sql-code">${escapeHtml(item.contentSnapshot)}</pre>
        </details>
        ${findingsHtml}
      </section>`;
    })
    .join('\n');

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>SQL 脚本分析报告 - ${escapeHtml(task.name)}</title>
  <style>
    :root {
      --bg: #f8fafc;
      --surface: #ffffff;
      --border: #e2e8f0;
      --text: #0f172a;
      --muted: #64748b;
      --accent: #0f766e;
      --crit: #b91c1c;
      --crit-bg: #fef2f2;
      --high: #c2410c;
      --high-bg: #fff7ed;
      --med: #b45309;
      --med-bg: #fffbeb;
      --low: #0369a1;
      --low-bg: #f0f9ff;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 32px 24px 64px;
      background: var(--bg);
      color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
      font-size: 14px;
      line-height: 1.6;
    }
    .container { max-width: 1120px; margin: 0 auto; }
    .header {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 24px 28px;
      margin-bottom: 20px;
    }
    .header h1 { margin: 0 0 8px; font-size: 22px; font-weight: 700; }
    .meta-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
      gap: 10px 24px;
      margin-top: 16px;
      padding-top: 16px;
      border-top: 1px solid var(--border);
      font-size: 13px;
    }
    .meta-item span { color: var(--muted); display: block; font-size: 12px; }
    .meta-item strong { font-weight: 600; font-variant-numeric: tabular-nums; }
    .summary-grid {
      display: grid;
      grid-template-columns: 2fr 1fr;
      gap: 20px;
      margin-bottom: 24px;
    }
    @media (max-width: 800px) {
      .summary-grid { grid-template-columns: 1fr; }
    }
    .panel {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 20px 24px;
    }
    .panel h2 { margin: 0 0 14px; font-size: 15px; font-weight: 600; }
    .kpi-row {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 12px;
    }
    .kpi {
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 12px 14px;
    }
    .kpi .label { font-size: 12px; color: var(--muted); }
    .kpi .val { font-size: 22px; font-weight: 700; margin-top: 4px; font-variant-numeric: tabular-nums; }
    .dist-table { width: 100%; border-collapse: collapse; font-size: 13px; }
    .dist-table th, .dist-table td {
      padding: 6px 8px;
      border-bottom: 1px solid var(--border);
      text-align: left;
    }
    .dist-table td.num, .dist-table th.num { text-align: right; font-variant-numeric: tabular-nums; }
    .script-block {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 22px 24px;
      margin-bottom: 18px;
    }
    .script-head h3 { margin: 0 0 6px; font-size: 16px; font-weight: 600; }
    .meta-line { display: flex; flex-wrap: wrap; gap: 8px; font-size: 12.5px; color: var(--muted); }
    .notice {
      margin-top: 12px;
      padding: 10px 14px;
      border-radius: 6px;
      font-size: 13px;
      border: 1px solid;
    }
    .notice-warn { background: #fffbeb; border-color: #fde68a; color: #92400e; }
    .notice-err { background: #fef2f2; border-color: #fecaca; color: #991b1b; }
    .sql-details { margin-top: 14px; }
    .sql-details summary { cursor: pointer; font-size: 12.5px; font-weight: 600; color: var(--muted); }
    .sql-code, .snippet {
      margin: 8px 0 0;
      padding: 12px 14px;
      background: #0f172a;
      color: #e2e8f0;
      border-radius: 6px;
      font-family: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 12px;
      overflow-x: auto;
      white-space: pre-wrap;
      word-break: break-word;
    }
    .snippet { background: #f1f5f9; color: #334155; padding: 8px 10px; font-size: 11.5px; }
    .findings-table { width: 100%; border-collapse: collapse; margin-top: 14px; font-size: 13px; }
    .findings-table th {
      text-align: left;
      font-size: 12px;
      color: var(--muted);
      font-weight: 600;
      padding: 10px 10px;
      border-bottom: 1px solid var(--border);
      background: #f8fafc;
    }
    .findings-table td {
      padding: 12px 10px;
      border-bottom: 1px solid var(--border);
      vertical-align: top;
    }
    .code-id { font-family: "JetBrains Mono", monospace; font-weight: 600; font-size: 13px; }
    .sub { font-size: 11.5px; color: var(--muted); margin-top: 2px; }
    .sev {
      display: inline-block;
      padding: 2px 8px;
      border-radius: 4px;
      font-size: 11.5px;
      font-weight: 600;
      white-space: nowrap;
    }
    .sev-critical { background: var(--crit-bg); color: var(--crit); }
    .sev-high { background: var(--high-bg); color: var(--high); }
    .sev-medium { background: var(--med-bg); color: var(--med); }
    .sev-low { background: var(--low-bg); color: var(--low); }
    .f-title { font-weight: 600; margin-bottom: 4px; }
    .f-desc { color: #334155; }
    .f-sug { color: #0f172a; white-space: pre-wrap; }
    .empty-ok { margin: 14px 0 0; color: #15803d; font-weight: 500; }
    .muted { color: var(--muted); }
  </style>
</head>
<body>
  <div class="container">
    <header class="header">
      <h1>SQL 脚本分析报告 · ${escapeHtml(task.name)}</h1>
      <div class="meta-grid">
        <div class="meta-item"><span>任务 ID</span><strong>${escapeHtml(task.id)}</strong></div>
        <div class="meta-item"><span>分析模型</span><strong>${escapeHtml(task.modelDisplaySnapshot)} (${escapeHtml(task.modelNameSnapshot)})</strong></div>
        <div class="meta-item"><span>创建时间</span><strong>${escapeHtml(formatTs(task.createdAt))}</strong></div>
        <div class="meta-item"><span>完成时间</span><strong>${escapeHtml(formatTs(task.completedAt))}</strong></div>
        <div class="meta-item"><span>脚本条目数</span><strong>${summary.totalScripts} 条</strong></div>
        <div class="meta-item"><span>方言分布</span><strong>MySQL: ${summary.byDialect.MySQL} · PostgreSQL: ${summary.byDialect.PostgreSQL}</strong></div>
      </div>
    </header>

    <div class="summary-grid">
      <div class="panel">
        <h2>问题与状态汇总</h2>
        <div class="kpi-row">
          <div class="kpi"><div class="label">检出问题总数</div><div class="val">${summary.totalFindings}</div></div>
          <div class="kpi"><div class="label">严重 / 高危</div><div class="val" style="color:var(--crit)">${summary.bySeverity.critical + summary.bySeverity.high}</div></div>
          <div class="kpi"><div class="label">中危 / 低危</div><div class="val" style="color:var(--med)">${summary.bySeverity.medium + summary.bySeverity.low}</div></div>
          <div class="kpi"><div class="label">截断 / 异常脚本</div><div class="val">${summary.truncatedCount} / ${summary.llmFailedCount + summary.parseFailedCount}</div></div>
        </div>
        <div style="margin-top:14px;font-size:12.5px;color:var(--muted);">
          级别分布：严重 ${summary.bySeverity.critical} · 高危 ${summary.bySeverity.high} · 中危 ${summary.bySeverity.medium} · 低危 ${summary.bySeverity.low}
          ${summary.truncatedCount > 0 ? ` · 内容过长已截断 ${summary.truncatedCount} 条` : ''}
          ${summary.llmFailedCount > 0 ? ` · LLM 分析失败 ${summary.llmFailedCount} 条` : ''}
          ${summary.parseFailedCount > 0 ? ` · 语法解析失败 ${summary.parseFailedCount} 条` : ''}
        </div>
      </div>
      <div class="panel">
        <h2>按规则分布</h2>
        <table class="dist-table">
          <thead><tr><th>规则编号 / 来源</th><th class="num">数量</th></tr></thead>
          <tbody>${ruleRowsHtml}</tbody>
        </table>
      </div>
    </div>

    ${scriptSectionsHtml}
  </div>
</body>
</html>`;
}

export function generateAndSaveReport(task: AnalysisTaskDTO): AnalysisReportDTO {
  const items = task.items ?? [];
  const summary = computeSummary(items);
  const htmlContent = renderHtmlReport(task, summary);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  const db = getDb();
  db.prepare(
    `INSERT INTO analysis_reports (id, task_id, html_content, summary_json, created_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(task_id) DO UPDATE SET html_content = excluded.html_content, summary_json = excluded.summary_json, created_at = excluded.created_at`
  ).run(id, task.id, htmlContent, JSON.stringify(summary), now);

  return getReportByTaskId(task.id)!;
}

export function listReports(): AnalysisReportDTO[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT r.id, r.task_id, r.summary_json, r.created_at,
              t.name as task_name, t.model_display_snapshot, t.model_name_snapshot,
              t.created_at as task_created_at, t.completed_at as task_completed_at
       FROM analysis_reports r
       JOIN analysis_tasks t ON t.id = r.task_id
       ORDER BY r.created_at DESC`
    )
    .all() as unknown as ReportRow[];

  return rows.map((r) => ({
    id: r.id,
    taskId: r.task_id,
    taskName: r.task_name ?? '',
    modelDisplaySnapshot: r.model_display_snapshot ?? '',
    modelNameSnapshot: r.model_name_snapshot ?? '',
    taskCreatedAt: r.task_created_at ?? r.created_at,
    taskCompletedAt: r.task_completed_at ?? null,
    summary: JSON.parse(r.summary_json) as ReportSummary,
    createdAt: r.created_at,
  }));
}

export function getReportByTaskId(taskId: string): AnalysisReportDTO | null {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT r.*,
              t.name as task_name, t.model_display_snapshot, t.model_name_snapshot,
              t.created_at as task_created_at, t.completed_at as task_completed_at
       FROM analysis_reports r
       JOIN analysis_tasks t ON t.id = r.task_id
       WHERE r.task_id = ?`
    )
    .get(taskId) as unknown as ReportRow | undefined;

  if (!row) return null;
  return {
    id: row.id,
    taskId: row.task_id,
    taskName: row.task_name ?? '',
    modelDisplaySnapshot: row.model_display_snapshot ?? '',
    modelNameSnapshot: row.model_name_snapshot ?? '',
    taskCreatedAt: row.task_created_at ?? row.created_at,
    taskCompletedAt: row.task_completed_at ?? null,
    summary: JSON.parse(row.summary_json) as ReportSummary,
    htmlContent: row.html_content,
    createdAt: row.created_at,
  };
}
