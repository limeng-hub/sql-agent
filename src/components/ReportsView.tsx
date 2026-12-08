import { useEffect, useState } from 'react';
import { Download, FileText } from 'lucide-react';
import { api } from '../api';
import type { AnalysisReport } from '../types';

interface ReportsViewProps {
  reports: AnalysisReport[];
  selectedTaskId: string | null;
  loading: boolean;
  onSelectTask: (taskId: string) => void;
  onNotify: (type: 'success' | 'error', text: string) => void;
}

export function ReportsView({
  reports,
  selectedTaskId,
  loading,
  onSelectTask,
  onNotify,
}: ReportsViewProps) {
  const [activeReport, setActiveReport] = useState<AnalysisReport | null>(null);
  const [loadingHtml, setLoadingHtml] = useState(false);

  const effectiveTaskId = selectedTaskId || reports[0]?.taskId || null;

  useEffect(() => {
    if (!effectiveTaskId) {
      setActiveReport(null);
      return;
    }
    let cancelled = false;
    setLoadingHtml(true);
    api
      .getReport(effectiveTaskId)
      .then((res) => {
        if (!cancelled) setActiveReport(res);
      })
      .catch((err) => {
        if (!cancelled) {
          onNotify('error', err instanceof Error ? err.message : '加载分析报告失败');
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingHtml(false);
      });
    return () => {
      cancelled = true;
    };
  }, [effectiveTaskId, onNotify]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">HTML 分析报告中心</h1>
          <p className="text-sm text-slate-500 mt-1">
            查看持久化存储的 SQL 分析 HTML 报告，支持下载独立 .html 文件在浏览器中离线审阅。
          </p>
        </div>
        {activeReport && (
          <a
            href={`/api/reports/${activeReport.taskId}/download`}
            download={`sql-analysis-report-${activeReport.taskId}.html`}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-4 h-4" />
            下载 .html 报告
          </a>
        )}
      </div>

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-12 bg-slate-100 rounded animate-pulse" />
          ))}
        </div>
      ) : reports.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg px-6 py-12 text-center">
          <FileText className="w-8 h-8 text-slate-300 mx-auto mb-3" />
          <p className="text-sm font-medium text-slate-900">尚未生成任何分析报告</p>
          <p className="text-sm text-slate-500 mt-1 max-w-md mx-auto">
            分析任务到达完成状态后，系统会自动生成包含汇总统计、每脚本问题清单与优化方案的 HTML 报告。
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Report selector list */}
          <aside className="lg:col-span-4 bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">历史报告</h2>
              <span className="text-xs text-slate-500 tabular-nums">{reports.length} 份</span>
            </div>
            <div className="divide-y divide-slate-100 max-h-[760px] overflow-y-auto">
              {reports.map((r) => {
                const isSelected = r.taskId === effectiveTaskId;
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => onSelectTask(r.taskId)}
                    className={`w-full text-left px-5 py-3.5 transition-colors ${
                      isSelected ? 'bg-teal-50/70' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span
                        className={`text-sm font-medium line-clamp-1 ${
                          isSelected ? 'text-teal-900' : 'text-slate-900'
                        }`}
                      >
                        {r.taskName}
                      </span>
                      <span className="text-xs font-mono tabular-nums text-slate-500 shrink-0">
                        {r.summary.totalFindings} 问题
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 mt-1 tabular-nums">
                      {r.modelDisplaySnapshot} · {r.summary.totalScripts} 条脚本
                    </div>
                    <div className="text-xs text-slate-400 font-mono mt-0.5 tabular-nums">
                      {r.createdAt.replace('T', ' ').slice(0, 19)}
                    </div>
                  </button>
                );
              })}
            </div>
          </aside>

          {/* Report viewer */}
          <div className="lg:col-span-8 space-y-4">
            {loadingHtml || !activeReport ? (
              <div className="bg-white border border-slate-200 rounded-lg p-12 text-center text-sm text-slate-500">
                正在加载 HTML 报告内容...
              </div>
            ) : (
              <>
                <div className="bg-white border border-slate-200 rounded-lg p-5 grid grid-cols-2 sm:grid-cols-4 gap-4">
                  <div>
                    <div className="text-xs text-slate-500">分析脚本</div>
                    <div className="text-xl font-semibold text-slate-900 font-mono tabular-nums mt-1">
                      {activeReport.summary.totalScripts}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">检出问题总计</div>
                    <div className="text-xl font-semibold text-slate-900 font-mono tabular-nums mt-1">
                      {activeReport.summary.totalFindings}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">严重 / 高危</div>
                    <div className="text-xl font-semibold text-red-700 font-mono tabular-nums mt-1">
                      {activeReport.summary.bySeverity.critical +
                        activeReport.summary.bySeverity.high}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">截断 / 异常标注</div>
                    <div className="text-xl font-semibold text-amber-700 font-mono tabular-nums mt-1">
                      {activeReport.summary.truncatedCount} /{' '}
                      {activeReport.summary.llmFailedCount +
                        activeReport.summary.parseFailedCount}
                    </div>
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                  <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between text-xs text-slate-500">
                    <span>HTML 报告在线预览</span>
                    <span className="font-mono">{activeReport.taskId}</span>
                  </div>
                  <iframe
                    srcDoc={activeReport.htmlContent ?? ''}
                    sandbox=""
                    title={`SQL 分析报告 - ${activeReport.taskName}`}
                    className="w-full h-[760px] bg-white border-0"
                  />
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
