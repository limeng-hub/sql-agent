import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, Info, Loader2, ShieldAlert, Zap } from 'lucide-react';
import { api } from '../api';
import type { AnalyzeFinding, AnalyzeResponse, AnalyzeRuleMeta, DbDialect, FindingSeverity } from '../types';

const SEVERITY_CONFIG: Record<
  FindingSeverity,
  { label: string; color: string; bg: string; border: string; icon: typeof AlertTriangle; order: number }
> = {
  critical: { label: '严重', color: 'text-red-700', bg: 'bg-red-50', border: 'border-red-300', icon: ShieldAlert, order: 0 },
  high: { label: '高', color: 'text-orange-700', bg: 'bg-orange-50', border: 'border-orange-300', icon: AlertTriangle, order: 1 },
  medium: { label: '中', color: 'text-yellow-700', bg: 'bg-yellow-50', border: 'border-yellow-300', icon: Info, order: 2 },
  low: { label: '低', color: 'text-slate-600', bg: 'bg-slate-50', border: 'border-slate-200', icon: Info, order: 3 },
};

export default function QuickAnalyzeView() {
  const [sql, setSql] = useState('');
  const [dialect, setDialect] = useState<DbDialect>('MySQL');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<AnalyzeResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rules, setRules] = useState<AnalyzeRuleMeta[]>([]);
  const [showRules, setShowRules] = useState(false);
  const [expandedFindings, setExpandedFindings] = useState<Set<string>>(new Set());

  // Load rules on mount
  useEffect(() => {
    api.getAnalyzeRules().then(setRules).catch(() => {});
  }, []);

  const handleAnalyze = useCallback(async () => {
    setError(null);
    setResult(null);
    setExpandedFindings(new Set());

    if (!sql.trim()) {
      setError('请输入 SQL 语句');
      return;
    }

    setLoading(true);
    try {
      const res = await api.analyzeSql(sql, dialect);
      setResult(res);
      // Auto-expand first critical/high finding
      const firstPriority = res.findings.find(
        (f) => f.severity === 'critical' || f.severity === 'high'
      );
      if (firstPriority) {
        setExpandedFindings(new Set([firstPriority.id]));
      } else if (res.findings.length > 0) {
        setExpandedFindings(new Set([res.findings[0].id]));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '分析失败');
    } finally {
      setLoading(false);
    }
  }, [sql, dialect]);

  const toggleFinding = useCallback((id: string) => {
    setExpandedFindings((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  // Handle Ctrl+Enter shortcut
  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        void handleAnalyze();
      }
    },
    [handleAnalyze]
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-display font-semibold text-slate-900">快速分析</h2>
          <p className="text-sm text-slate-500 mt-0.5">粘贴单条 SQL，即刻获得静态性能问题检测</p>
        </div>
        <button
          type="button"
          onClick={() => setShowRules(!showRules)}
          className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors ${
            showRules
              ? 'bg-teal-50 border-teal-200 text-teal-700'
              : 'border-slate-200 text-slate-600 hover:bg-slate-50'
          }`}
        >
          <Zap className="w-3.5 h-3.5" />
          规则参考
          <span className="text-slate-400 tabular-nums">({rules.length})</span>
        </button>
      </div>

      {/* Rules panel (collapsible) */}
      {showRules && (
        <div className="border border-slate-200 rounded-lg bg-white p-4 max-h-64 overflow-y-auto">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {rules.map((r) => {
              const sev = SEVERITY_CONFIG[r.severity];
              return (
                <div key={r.code} className="flex items-start gap-2 text-xs p-2 rounded-md bg-slate-50/50">
                  <span className={`shrink-0 px-1.5 py-0.5 rounded text-[10px] font-medium ${sev.bg} ${sev.color}`}>
                    {sev.label}
                  </span>
                  <div>
                    <div className="font-medium text-slate-800">{r.title}</div>
                    <div className="text-slate-500 mt-0.5">{r.triggerCondition}</div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Dialect selector + SQL input */}
      <div className="space-y-3">
        {/* Dialect */}
        <div className="flex items-center gap-3">
          <span className="text-sm text-slate-600 font-medium">方言：</span>
          <div className="flex rounded-lg border border-slate-200 bg-white p-0.5">
            {(['MySQL', 'PostgreSQL'] as const).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDialect(d)}
                className={`px-3.5 py-1.5 text-sm rounded-md font-medium transition-colors ${
                  dialect === d
                    ? 'bg-teal-50 text-teal-700 shadow-sm'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                {d}
              </button>
            ))}
          </div>
        </div>

        {/* SQL textarea */}
        <div className="relative">
          <textarea
            value={sql}
            onChange={(e) => setSql(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={`输入 SQL 语句...\n\n例如：SELECT * FROM users WHERE DATE(created_at) = '2026-01-01'\n\n快捷键：Ctrl+Enter 分析`}
            rows={8}
            className="w-full px-4 py-3.5 font-mono text-sm text-slate-800 bg-white border border-slate-200 rounded-lg placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-500/30 focus:border-teal-400 resize-y"
          />
        </div>

        {/* Analyze button */}
        <button
          type="button"
          onClick={() => void handleAnalyze()}
          disabled={loading || !sql.trim()}
          className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-teal-600 hover:bg-teal-700 disabled:bg-slate-300 disabled:cursor-not-allowed rounded-lg transition-colors"
        >
          {loading ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              分析中...
            </>
          ) : (
            <>
              <Zap className="w-4 h-4" />
              分析
            </>
          )}
        </button>
      </div>

      {/* Error */}
      {error && (
        <div className="flex items-start gap-3 px-4 py-3 rounded-lg border border-red-200 bg-red-50 text-red-800 text-sm">
          <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {/* Parse Error */}
      {result?.parseError && (
        <div className="flex items-start gap-3 px-4 py-3 rounded-lg border border-amber-200 bg-amber-50 text-amber-800 text-sm">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <div className="font-medium">SQL 解析错误</div>
            <div className="mt-0.5">{result.parseError}</div>
          </div>
        </div>
      )}

      {/* Results */}
      {result && !result.parseError && (
        <div className="space-y-4">
          <h3 className="text-sm font-display font-semibold text-slate-900">分析结果</h3>

          {/* Summary cards */}
          {result.findings.length > 0 ? (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {(Object.entries(SEVERITY_CONFIG) as [FindingSeverity, typeof SEVERITY_CONFIG['critical']][]).map(
                ([sev, cfg]) => {
                  const count = result.summary.bySeverity[sev] ?? 0;
                  const Icon = cfg.icon;
                  return (
                    <div
                      key={sev}
                      className={`flex items-center gap-3 px-4 py-3 rounded-lg border ${cfg.border} ${cfg.bg}`}
                    >
                      <Icon className={`w-5 h-5 ${cfg.color}`} />
                      <div>
                        <div className="text-xs text-slate-500">{cfg.label}</div>
                        <div className={`text-lg font-semibold tabular-nums ${cfg.color}`}>
                          {count}
                        </div>
                      </div>
                    </div>
                  );
                }
              )}
            </div>
          ) : (
            <div className="flex items-center gap-3 px-4 py-4 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-800 text-sm">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
              <div>
                <div className="font-medium">未检测到问题</div>
                <div className="text-emerald-700/70 mt-0.5">该 SQL 通过了所有静态规则检查</div>
              </div>
            </div>
          )}

          {/* Findings list */}
          {result.findings.length > 0 && (
            <div className="space-y-2">
              {result.findings.map((finding) => (
                <FindingCard
                  key={finding.id}
                  finding={finding}
                  expanded={expandedFindings.has(finding.id)}
                  onToggle={() => toggleFinding(finding.id)}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {/* Empty state */}
      {!result && !error && !loading && (
        <div className="flex flex-col items-center justify-center py-16 text-slate-400">
          <Zap className="w-10 h-10 mb-3 text-slate-300" />
          <p className="text-sm">输入 SQL 并点击「分析」开始检测</p>
          <p className="text-xs mt-1 text-slate-300">支持子查询、JOIN、CTE、窗口函数等常见语法</p>
        </div>
      )}
    </div>
  );
}

function FindingCard({
  finding,
  expanded,
  onToggle,
}: {
  finding: AnalyzeFinding;
  expanded: boolean;
  onToggle: () => void;
}) {
  const sev = SEVERITY_CONFIG[finding.severity];
  const Icon = sev.icon;

  return (
    <div className={`rounded-lg border ${sev.border} bg-white overflow-hidden`}>
      <button
        type="button"
        onClick={onToggle}
        className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-slate-50/50 transition-colors"
      >
        <Icon className={`w-4 h-4 shrink-0 ${sev.color}`} />
        <span className={`text-xs font-medium px-1.5 py-0.5 rounded ${sev.bg} ${sev.color} shrink-0`}>
          {sev.label}
        </span>
        <span className="flex-1 text-sm font-medium text-slate-800 truncate">{finding.title}</span>
        <span className="text-slate-400 shrink-0">
          {expanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
        </span>
      </button>

      {expanded && (
        <div className="px-4 pb-4 pt-1 space-y-3 border-t border-slate-100">
          {/* Rule Code */}
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <span className="font-mono text-slate-400">{finding.ruleCode}</span>
            <span className="text-slate-300">|</span>
            <span>{finding.category}</span>
          </div>

          {/* SQL Snippet */}
          {finding.snippet && (
            <div>
              <div className="text-xs font-medium text-slate-500 mb-1.5">命中 SQL 片段</div>
              <pre className="text-xs font-mono bg-slate-900 text-slate-200 rounded-md px-3 py-2 overflow-x-auto whitespace-pre-wrap break-all">
                {finding.snippet}
              </pre>
            </div>
          )}

          {/* Description */}
          <div>
            <div className="text-xs font-medium text-slate-500 mb-1">问题描述</div>
            <p className="text-sm text-slate-700 leading-relaxed">{finding.description}</p>
          </div>

          {/* Suggestion */}
          <div>
            <div className="text-xs font-medium text-slate-500 mb-1">修复建议</div>
            <div className="text-sm text-teal-700 bg-teal-50 rounded-md px-3 py-2 leading-relaxed border border-teal-100">
              {finding.suggestion}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}