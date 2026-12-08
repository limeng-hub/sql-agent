import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Eye,
  FileText,
  Play,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api';
import type {
  AnalysisTask,
  BuiltinRule,
  ModelConfig,
  SqlScript,
  SystemSettings,
} from '../types';

interface TasksViewProps {
  tasks: AnalysisTask[];
  scripts: SqlScript[];
  models: ModelConfig[];
  rules: BuiltinRule[];
  settings: SystemSettings;
  loading: boolean;
  preselectedScriptIds: string[];
  createModalRequested: boolean;
  onClearCreateRequest: () => void;
  onRefresh: () => Promise<void>;
  onOpenReport: (taskId: string) => void;
  onNotify: (type: 'success' | 'error', text: string) => void;
}

const TASK_STATUS_META: Record<
  AnalysisTask['status'],
  { label: string; cls: string }
> = {
  pending: { label: '待执行', cls: 'bg-slate-100 text-slate-700 border-slate-200' },
  running: { label: '分析中', cls: 'bg-sky-50 text-sky-800 border-sky-200' },
  completed: { label: '已完成', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  failed: { label: '任务失败', cls: 'bg-red-50 text-red-800 border-red-200' },
};

const SEV_META: Record<string, { label: string; cls: string }> = {
  critical: { label: '严重', cls: 'bg-red-50 text-red-800 border-red-200' },
  high: { label: '高危', cls: 'bg-orange-50 text-orange-800 border-orange-200' },
  medium: { label: '中危', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  low: { label: '低危', cls: 'bg-sky-50 text-sky-800 border-sky-200' },
};

const SOURCE_TEXT: Record<string, string> = {
  rule: '内置规则',
  llm: 'LLM 深度分析',
  'rule+llm': '规则 + LLM 合并',
};

export function TasksView({
  tasks,
  scripts,
  models,
  rules,
  settings,
  loading,
  preselectedScriptIds,
  createModalRequested,
  onClearCreateRequest,
  onRefresh,
  onOpenReport,
  onNotify,
}: TasksViewProps) {
  const [createOpen, setCreateOpen] = useState(false);
  const [taskName, setTaskName] = useState('');
  const [selectedModelId, setSelectedModelId] = useState('');
  const [selectedScripts, setSelectedScripts] = useState<Set<string>>(new Set());
  const [scriptSearch, setScriptSearch] = useState('');
  const [modalSourceFilter, setModalSourceFilter] = useState<'all' | 'minio' | 'import'>('all');
  const [modalDialectFilter, setModalDialectFilter] = useState<'all' | 'MySQL' | 'PostgreSQL'>('all');
  const [modalStatusFilter, setModalStatusFilter] = useState<'all' | 'unanalyzed' | 'analyzed'>('all');
  const [pickerMode, setPickerMode] = useState<'grouped' | 'paged'>('paged');
  const [pickerPage, setPickerPage] = useState(1);
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
  const [creating, setCreating] = useState(false);

  const [detailTask, setDetailTask] = useState<AnalysisTask | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [rulesExpanded, setRulesExpanded] = useState(false);

  const defaultModelId = useMemo(
    () => models.find((m) => m.isDefault)?.id ?? models[0]?.id ?? '',
    [models]
  );

  // Sync preselected script IDs and requested modal open from parent/ScriptsView
  useEffect(() => {
    if (createModalRequested) {
      setSelectedModelId(defaultModelId);
      setSelectedScripts(new Set(preselectedScriptIds));
      setTaskName('');
      setScriptSearch('');
      setModalSourceFilter('all');
      setModalDialectFilter('all');
      setModalStatusFilter('all');
      setPickerPage(1);
      setExpandedGroups(new Set());
      setPickerMode(scripts.length >= 100 ? 'grouped' : 'paged');
      setCreateOpen(true);
      onClearCreateRequest();
    }
  }, [createModalRequested, preselectedScriptIds, defaultModelId, onClearCreateRequest, scripts.length]);

  // Keep selectedModelId valid if models change
  useEffect(() => {
    if (createOpen && !models.some((m) => m.id === selectedModelId)) {
      setSelectedModelId(defaultModelId);
    }
  }, [createOpen, models, selectedModelId, defaultModelId]);

  const openNewTaskModal = () => {
    setSelectedModelId(defaultModelId);
    setSelectedScripts(new Set());
    setTaskName('');
    setScriptSearch('');
    setModalSourceFilter('all');
    setModalDialectFilter('all');
    setModalStatusFilter('all');
    setPickerPage(1);
    setExpandedGroups(new Set());
    setPickerMode(scripts.length >= 100 ? 'grouped' : 'paged');
    setCreateOpen(true);
  };

  const filteredScriptsForModal = useMemo(() => {
    const q = scriptSearch.trim().toLowerCase();
    return scripts.filter((s) => {
      if (modalSourceFilter !== 'all' && s.sourceType !== modalSourceFilter) return false;
      if (modalDialectFilter !== 'all' && s.dbType !== modalDialectFilter) return false;
      if (modalStatusFilter !== 'all' && s.analysisStatus !== modalStatusFilter) return false;
      if (q) {
        return (
          s.fileName.toLowerCase().includes(q) ||
          s.dbType.toLowerCase().includes(q) ||
          s.sourceLabel.toLowerCase().includes(q) ||
          (s.notebookName ?? '').toLowerCase().includes(q) ||
          (s.notebookId ?? '').toLowerCase().includes(q) ||
          (s.paragraphId ?? '').toLowerCase().includes(q) ||
          s.content.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [scripts, scriptSearch, modalSourceFilter, modalDialectFilter, modalStatusFilter]);

  useEffect(() => {
    setPickerPage(1);
  }, [scriptSearch, modalSourceFilter, modalDialectFilter, modalStatusFilter]);

  const PAGE_SIZE = 50;
  const totalPickerPages = Math.max(1, Math.ceil(filteredScriptsForModal.length / PAGE_SIZE));
  const safePickerPage = Math.min(pickerPage, totalPickerPages);
  const pagedScriptsForModal = useMemo(() => {
    const start = (safePickerPage - 1) * PAGE_SIZE;
    return filteredScriptsForModal.slice(start, start + PAGE_SIZE);
  }, [filteredScriptsForModal, safePickerPage]);

  const groupedScriptsForModal = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        fileName: string;
        notebookName: string | null;
        notebookId: string | null;
        dbType: SqlScript['dbType'];
        sourceType: SqlScript['sourceType'];
        sourceLabel: string;
        items: SqlScript[];
        unanalyzedCount: number;
      }
    >();
    for (const s of filteredScriptsForModal) {
      const key = `${s.sourceType}::${s.sourceLabel}::${s.fileName}::${s.notebookId ?? ''}`;
      let group = map.get(key);
      if (!group) {
        group = {
          key,
          fileName: s.fileName,
          notebookName: s.notebookName,
          notebookId: s.notebookId,
          dbType: s.dbType,
          sourceType: s.sourceType,
          sourceLabel: s.sourceLabel,
          items: [],
          unanalyzedCount: 0,
        };
        map.set(key, group);
      }
      group.items.push(s);
      if (s.analysisStatus === 'unanalyzed') {
        group.unanalyzedCount++;
      }
    }
    return Array.from(map.values());
  }, [filteredScriptsForModal]);

  const unanalyzedFilteredIds = useMemo(
    () =>
      filteredScriptsForModal
        .filter((s) => s.analysisStatus === 'unanalyzed')
        .map((s) => s.id),
    [filteredScriptsForModal]
  );

  const selectedInFilteredCount = useMemo(
    () => filteredScriptsForModal.filter((s) => selectedScripts.has(s.id)).length,
    [filteredScriptsForModal, selectedScripts]
  );

  const analyzedScriptIdSet = useMemo(
    () => new Set(scripts.filter((s) => s.analysisStatus === 'analyzed').map((s) => s.id)),
    [scripts]
  );

  const selectedHasAnalyzed = useMemo(() => {
    for (const id of selectedScripts) {
      if (analyzedScriptIdSet.has(id)) return true;
    }
    return false;
  }, [selectedScripts, analyzedScriptIdSet]);

  const toggleScript = (id: string) => {
    const next = new Set(selectedScripts);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelectedScripts(next);
  };

  const toggleGroupScripts = (groupItems: SqlScript[]) => {
    const next = new Set(selectedScripts);
    const allSelected = groupItems.every((i) => next.has(i.id));
    if (allSelected) {
      groupItems.forEach((i) => next.delete(i.id));
    } else {
      groupItems.forEach((i) => next.add(i.id));
    }
    setSelectedScripts(next);
  };

  const toggleExpandGroup = (key: string) => {
    const next = new Set(expandedGroups);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setExpandedGroups(next);
  };

  const handleCreateTask = async (e: FormEvent) => {
    e.preventDefault();
    if (selectedScripts.size === 0) {
      onNotify('error', '请至少选择一条 SQL 脚本条目');
      return;
    }
    if (!selectedModelId) {
      onNotify('error', '请先在模型配置页添加 LLM 模型');
      return;
    }
    setCreating(true);
    try {
      const created = await api.createTask({
        name: taskName.trim() || undefined,
        scriptIds: Array.from(selectedScripts),
        modelConfigId: selectedModelId,
      });
      setCreateOpen(false);
      onNotify('success', `已创建分析任务「${created.name}」，正在并发执行分析`);
      await onRefresh();
      setDetailTask(created);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : '创建任务失败');
    } finally {
      setCreating(false);
    }
  };

  const inspectTask = async (id: string) => {
    setLoadingDetail(true);
    try {
      const t = await api.getTask(id);
      setDetailTask(t);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : '加载任务详情失败');
    } finally {
      setLoadingDetail(false);
    }
  };

  const handleDeleteTask = async (t: AnalysisTask) => {
    try {
      await api.deleteTask(t.id);
      if (detailTask?.id === t.id) setDetailTask(null);
      onNotify('success', `已删除任务「${t.name}」`);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : '删除任务失败');
    }
  };

  // Auto-refresh detail view if currently viewing a running/pending task
  useEffect(() => {
    if (!detailTask) return;
    if (detailTask.status === 'pending' || detailTask.status === 'running') {
      const timer = setInterval(() => {
        api
          .getTask(detailTask.id)
          .then((fresh) => {
            setDetailTask(fresh);
            if (fresh.status === 'completed' || fresh.status === 'failed') {
              void onRefresh();
            }
          })
          .catch(() => {});
      }, 1500);
      return () => clearInterval(timer);
    }
  }, [detailTask, onRefresh]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">批量分析任务</h1>
          <p className="text-sm text-slate-500 mt-1">
            按脚本方言（MySQL / PostgreSQL）执行 7 项内置静态规则检测与 LLM 深度分析，任务内最大并发 {settings.analysisConcurrency}，超长截断阈值 {settings.maxScriptChars} 字符。
          </p>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => void onRefresh()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors whitespace-nowrap"
          >
            <RefreshCw className="w-4 h-4" />
            刷新
          </button>
          <button
            type="button"
            onClick={openNewTaskModal}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap"
          >
            <Play className="w-4 h-4" />
            新建分析任务
          </button>
        </div>
      </div>

      {/* Collapsible 7-rule catalog reference */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <button
          type="button"
          onClick={() => setRulesExpanded(!rulesExpanded)}
          className="w-full px-6 py-3.5 flex items-center justify-between text-left hover:bg-slate-50/60 transition-colors"
        >
          <div className="flex items-center gap-2.5">
            <BookOpen className="w-4 h-4 text-teal-700 shrink-0" />
            <span className="text-sm font-semibold text-slate-900">
              内置闭合规则目录（{rules.length} 条：P01–P05 性能类 · S01–S02 安全类）
            </span>
          </div>
          {rulesExpanded ? (
            <ChevronUp className="w-4 h-4 text-slate-400" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-400" />
          )}
        </button>

        {rulesExpanded && (
          <div className="border-t border-slate-200 overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50/70 border-b border-slate-200 text-slate-500 font-medium">
                  <th className="py-2.5 px-6">编号</th>
                  <th className="py-2.5 px-4">规则名称</th>
                  <th className="py-2.5 px-4">触发条件</th>
                  <th className="py-2.5 px-6">优化建议方向</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rules.map((r) => (
                  <tr key={r.code}>
                    <td className="py-2.5 px-6 font-mono font-semibold text-slate-900">{r.code}</td>
                    <td className="py-2.5 px-4 font-medium text-slate-800 whitespace-nowrap">
                      {r.title}
                    </td>
                    <td className="py-2.5 px-4 text-slate-600">{r.triggerCondition}</td>
                    <td className="py-2.5 px-6 text-slate-700">{r.defaultSuggestion}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Task list */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">任务执行记录</h2>
          <span className="text-xs text-slate-500 tabular-nums">共 {tasks.length} 个任务</span>
        </div>

        {loading ? (
          <div className="p-6 space-y-3">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-12 bg-slate-100 rounded animate-pulse" />
            ))}
          </div>
        ) : tasks.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-medium text-slate-900">暂无分析任务</p>
            <p className="text-sm text-slate-500 mt-1 max-w-md mx-auto">
              选择脚本库中的 MySQL 或 PostgreSQL 脚本条目，即可启动规则检测与 LLM 深度分析。
            </p>
            <button
              type="button"
              onClick={openNewTaskModal}
              className="mt-4 inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap"
            >
              <Play className="w-4 h-4" />
              创建首个分析任务
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                  <th className="py-3 px-6">任务名称</th>
                  <th className="py-3 px-4">使用模型</th>
                  <th className="py-3 px-4">状态</th>
                  <th className="py-3 px-4">进度 / 并发</th>
                  <th className="py-3 px-4">创建时间</th>
                  <th className="py-3 px-6 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {tasks.map((t) => {
                  const st = TASK_STATUS_META[t.status];
                  return (
                    <tr key={t.id} className="hover:bg-slate-50/60 transition-colors">
                      <td className="py-3.5 px-6">
                        <div className="font-medium text-slate-900">{t.name}</div>
                        {t.status === 'failed' && t.errorMessage && (
                          <div className="text-xs text-red-700 mt-0.5">{t.errorMessage}</div>
                        )}
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="text-xs font-medium text-slate-800">
                          {t.modelDisplaySnapshot}
                        </div>
                        <div className="text-xs font-mono text-slate-500">
                          {t.modelNameSnapshot}
                        </div>
                      </td>
                      <td className="py-3.5 px-4">
                        <span
                          className={`inline-block px-2 py-0.5 text-xs font-medium border rounded whitespace-nowrap ${st.cls}`}
                        >
                          {st.label}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-600 font-mono tabular-nums whitespace-nowrap">
                        {t.completedScripts} / {t.totalScripts} 条 · 并发 {t.concurrencySnapshot}
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-500 font-mono tabular-nums whitespace-nowrap">
                        {t.createdAt.replace('T', ' ').slice(0, 19)}
                      </td>
                      <td className="py-3.5 px-6 text-right">
                        <div className="inline-flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => inspectTask(t.id)}
                            className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            详情
                          </button>
                          {t.hasReport && (
                            <button
                              type="button"
                              onClick={() => onOpenReport(t.id)}
                              className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:text-teal-900 whitespace-nowrap"
                            >
                              <FileText className="w-3.5 h-3.5" />
                              查看报告
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleDeleteTask(t)}
                            className="inline-flex items-center gap-1 text-xs font-medium text-red-600 hover:text-red-800 whitespace-nowrap"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            删除
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Task detail panel */}
      {detailTask && (
        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">{detailTask.name}</h2>
              <div className="text-xs text-slate-500 mt-1 flex flex-wrap items-center gap-2 tabular-nums">
                <span>模型：{detailTask.modelDisplaySnapshot} ({detailTask.modelNameSnapshot})</span>
                <span>·</span>
                <span>进度：{detailTask.completedScripts}/{detailTask.totalScripts}</span>
                <span>·</span>
                <span>并发：{detailTask.concurrencySnapshot}</span>
                <span>·</span>
                <span>截断阈值：{detailTask.maxCharsSnapshot} 字符</span>
              </div>
            </div>
            <div className="flex items-center gap-3">
              {detailTask.hasReport && (
                <button
                  type="button"
                  onClick={() => onOpenReport(detailTask.id)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap"
                >
                  <FileText className="w-3.5 h-3.5" />
                  打开完整 HTML 报告
                </button>
              )}
              <button
                type="button"
                onClick={() => setDetailTask(null)}
                className="text-slate-400 hover:text-slate-700 p-1"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {detailTask.status === 'failed' && (
            <div className="mx-6 mt-5 p-4 bg-red-50 border border-red-200 rounded-lg flex items-start gap-3 text-sm text-red-800">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold">任务发生系统级异常（未生成报告）</div>
                <div className="mt-1">{detailTask.errorMessage || '未知系统错误'}</div>
              </div>
            </div>
          )}

          {loadingDetail ? (
            <div className="p-6 text-sm text-slate-500">正在加载任务明细...</div>
          ) : (
            <div className="divide-y divide-slate-200">
              {(detailTask.items ?? []).map((item) => (
                <div key={item.id} className="p-6 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="font-mono text-sm font-semibold text-slate-900">
                        {item.fileName} · 语句 #{item.statementIndex}
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                        方言：{item.dbType} · 来源：{item.sourceLabel}
                        {(item.notebookName || item.notebookId || item.paragraphId) && (
                          <>
                            {' · '}
                            Notebook：{item.notebookName || '—'} ({item.notebookId || '—'}) · 段落 {item.paragraphId || '—'}
                          </>
                        )}
                        {' · '}字符数：{item.charCount} · 发现 {item.findings.length} 项
                      </div>
                    </div>
                    <div className="text-xs font-medium text-slate-600">
                      {item.status === 'completed'
                        ? '条目分析完成'
                        : item.status === 'running'
                          ? '正在分析...'
                          : '等待队列中'}
                    </div>
                  </div>

                  {item.truncated && (
                    <div className="px-3 py-2 text-xs bg-amber-50 border border-amber-200 text-amber-900 rounded">
                      <strong>内容过长已截断</strong>：原脚本 {item.charCount} 字符，送入 LLM 时已截断至 {detailTask.maxCharsSnapshot} 字符（静态规则检测基于完整脚本执行）。
                    </div>
                  )}

                  {item.parseError && (
                    <div className="px-3 py-2 text-xs bg-red-50 border border-red-200 text-red-800 rounded">
                      <strong>语句解析失败（已跳过静态规则检测）</strong>：{item.parseError}
                    </div>
                  )}

                  {item.llmStatus === 'failed' && (
                    <div className="px-3 py-2 text-xs bg-red-50 border border-red-200 text-red-800 rounded">
                      <strong>LLM 分析失败</strong>：{item.llmError}（已保留静态规则检测结果）
                    </div>
                  )}

                  <pre className="p-3 bg-slate-950 text-slate-100 rounded text-xs font-mono overflow-x-auto max-h-40 whitespace-pre-wrap break-words">
                    {item.contentSnapshot}
                  </pre>

                  {item.findings.length > 0 ? (
                    <div className="overflow-x-auto border border-slate-200 rounded-lg">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 font-medium">
                            <th className="py-2 px-3 w-28">规则 / 来源</th>
                            <th className="py-2 px-3 w-20">级别</th>
                            <th className="py-2 px-3 w-1/3">问题描述</th>
                            <th className="py-2 px-3">具体优化方案</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {item.findings.map((f) => {
                            const sv = SEV_META[f.severity] ?? SEV_META.medium;
                            return (
                              <tr key={f.id}>
                                <td className="py-2.5 px-3 align-top">
                                  <div className="font-mono font-semibold text-slate-900">
                                    {f.ruleCode || 'LLM'}
                                  </div>
                                  <div className="text-slate-500 mt-0.5">
                                    {SOURCE_TEXT[f.source] ?? f.source}
                                  </div>
                                </td>
                                <td className="py-2.5 px-3 align-top">
                                  <span
                                    className={`inline-block px-2 py-0.5 font-medium border rounded whitespace-nowrap ${sv.cls}`}
                                  >
                                    {sv.label}
                                  </span>
                                </td>
                                <td className="py-2.5 px-3 align-top">
                                  <div className="font-semibold text-slate-900">{f.title}</div>
                                  <div className="text-slate-600 mt-1">{f.description}</div>
                                </td>
                                <td className="py-2.5 px-3 align-top text-slate-800 whitespace-pre-wrap">
                                  {f.suggestion}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    item.status === 'completed' && (
                      <p className="text-xs text-emerald-700 font-medium">
                        未检出明显性能或安全问题。
                      </p>
                    )
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Create Analysis Task modal */}
      {createOpen && (
        <div className="fixed inset-0 z-40 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg w-full max-w-4xl overflow-hidden shadow-lg flex flex-col max-h-[90vh]">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between shrink-0">
              <h3 className="text-base font-semibold text-slate-900">新建批量分析任务</h3>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="text-slate-400 hover:text-slate-700 p-1"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateTask} className="p-6 space-y-5 overflow-y-auto flex-1">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    任务名称（可选）
                  </label>
                  <input
                    type="text"
                    value={taskName}
                    onChange={(e) => setTaskName(e.target.value)}
                    placeholder="自动生成默认名称"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    分析模型（默认预选全局默认模型）*
                  </label>
                  <select
                    value={selectedModelId}
                    onChange={(e) => setSelectedModelId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                    required
                  >
                    {models.length === 0 && <option value="">请先添加模型配置</option>}
                    {models.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} ({m.modelName}){m.isDefault ? ' [全局默认]' : ''}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs text-slate-700 tabular-nums">
                    <span className="font-medium">选择待分析脚本条目 *</span>
                    <span className="text-slate-400 mx-1.5">·</span>
                    <span>
                      已选 <strong className="text-teal-800">{selectedScripts.size}</strong> / 共{' '}
                      {scripts.length} 条
                    </span>
                    <span className="text-slate-400 mx-1.5">·</span>
                    <span>
                      当前匹配 {filteredScriptsForModal.length} 条（未分析{' '}
                      {unanalyzedFilteredIds.length} 条）
                    </span>
                  </div>

                  <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg">
                    <button
                      type="button"
                      onClick={() => setPickerMode('grouped')}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                        pickerMode === 'grouped'
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      按文件分组 ({groupedScriptsForModal.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setPickerMode('paged')}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                        pickerMode === 'paged'
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      条目分页 ({filteredScriptsForModal.length})
                    </button>
                  </div>
                </div>

                {/* Search + multi-dimensional filters */}
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                  <input
                    type="text"
                    value={scriptSearch}
                    onChange={(e) => setScriptSearch(e.target.value)}
                    placeholder="搜索文件名、Notebook、段落 ID 或 SQL 内容..."
                    className="sm:col-span-6 px-3 py-1.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                  />
                  <select
                    value={modalSourceFilter}
                    onChange={(e) =>
                      setModalSourceFilter(e.target.value as 'all' | 'minio' | 'import')
                    }
                    className="sm:col-span-2 px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                  >
                    <option value="all">全部来源</option>
                    <option value="minio">MinIO</option>
                    <option value="import">手动导入</option>
                  </select>
                  <select
                    value={modalDialectFilter}
                    onChange={(e) =>
                      setModalDialectFilter(e.target.value as 'all' | 'MySQL' | 'PostgreSQL')
                    }
                    className="sm:col-span-2 px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                  >
                    <option value="all">全部方言</option>
                    <option value="MySQL">MySQL</option>
                    <option value="PostgreSQL">PostgreSQL</option>
                  </select>
                  <select
                    value={modalStatusFilter}
                    onChange={(e) =>
                      setModalStatusFilter(e.target.value as 'all' | 'unanalyzed' | 'analyzed')
                    }
                    className="sm:col-span-2 px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                  >
                    <option value="all">全部状态</option>
                    <option value="unanalyzed">未分析</option>
                    <option value="analyzed">已分析</option>
                  </select>
                </div>

                {/* Bulk selection toolbar */}
                <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs">
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        const next = new Set(selectedScripts);
                        filteredScriptsForModal.forEach((s) => next.add(s.id));
                        setSelectedScripts(next);
                      }}
                      disabled={filteredScriptsForModal.length === 0}
                      className="font-medium text-teal-700 hover:text-teal-900 whitespace-nowrap disabled:opacity-40"
                    >
                      全选匹配结果 ({filteredScriptsForModal.length})
                    </button>
                    {unanalyzedFilteredIds.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          const next = new Set(selectedScripts);
                          unanalyzedFilteredIds.forEach((id) => next.add(id));
                          setSelectedScripts(next);
                        }}
                        className="font-medium text-slate-700 hover:text-slate-900 whitespace-nowrap"
                      >
                        勾选匹配中未分析 ({unanalyzedFilteredIds.length})
                      </button>
                    )}
                    {selectedInFilteredCount > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          const next = new Set(selectedScripts);
                          filteredScriptsForModal.forEach((s) => next.delete(s.id));
                          setSelectedScripts(next);
                        }}
                        className="font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
                      >
                        取消匹配项 ({selectedInFilteredCount})
                      </button>
                    )}
                  </div>
                  {selectedScripts.size > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedScripts(new Set())}
                      className="font-medium text-red-600 hover:text-red-800 whitespace-nowrap"
                    >
                      清空全部已选 ({selectedScripts.size})
                    </button>
                  )}
                </div>

                {/* High-capacity script list */}
                <div className="border border-slate-200 rounded-lg overflow-hidden">
                  <div className="max-h-96 overflow-y-auto divide-y divide-slate-100">
                    {filteredScriptsForModal.length === 0 ? (
                      <div className="p-8 text-center text-xs text-slate-500">
                        暂无符合条件的脚本条目，请调整筛选条件或在「脚本管理」/「MinIO 源」导入脚本。
                      </div>
                    ) : pickerMode === 'grouped' ? (
                      groupedScriptsForModal.map((g) => {
                        const selectedCount = g.items.filter((i) =>
                          selectedScripts.has(i.id)
                        ).length;
                        const allGroupSelected =
                          g.items.length > 0 && selectedCount === g.items.length;
                        const isExpanded = expandedGroups.has(g.key);
                        const previewLimit = 50;

                        return (
                          <div key={g.key} className="bg-white">
                            <div className="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-slate-50">
                              <label className="flex items-center gap-3 min-w-0 flex-1 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={allGroupSelected}
                                  ref={(el) => {
                                    if (el) {
                                      el.indeterminate =
                                        selectedCount > 0 && selectedCount < g.items.length;
                                    }
                                  }}
                                  onChange={() => toggleGroupScripts(g.items)}
                                  className="rounded border-slate-300 text-teal-700 focus:ring-teal-600 shrink-0"
                                />
                                <div className="min-w-0 flex-1">
                                  <div className="flex flex-wrap items-center gap-2 text-xs">
                                    <span className="font-mono font-semibold text-slate-900 truncate">
                                      {g.fileName}
                                    </span>
                                    {g.notebookName && (
                                      <>
                                        <span className="text-slate-400">·</span>
                                        <span className="font-mono text-slate-600 truncate">
                                          {g.notebookName}
                                        </span>
                                      </>
                                    )}
                                    <span className="text-slate-400">·</span>
                                    <span className="font-medium text-slate-700">{g.dbType}</span>
                                    <span className="text-slate-400">·</span>
                                    <span className="text-slate-500">{g.sourceLabel}</span>
                                  </div>
                                  <div className="text-xs text-slate-500 tabular-nums mt-0.5">
                                    共 {g.items.length} 条 · 未分析 {g.unanalyzedCount} 条 · 已选{' '}
                                    {selectedCount} 条
                                  </div>
                                </div>
                              </label>
                              <button
                                type="button"
                                onClick={() => toggleExpandGroup(g.key)}
                                className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap shrink-0 px-2 py-1"
                              >
                                {isExpanded ? (
                                  <>
                                    <ChevronUp className="w-3.5 h-3.5" />
                                    收起
                                  </>
                                ) : (
                                  <>
                                    <ChevronDown className="w-3.5 h-3.5" />
                                    展开明细
                                  </>
                                )}
                              </button>
                            </div>

                            {isExpanded && (
                              <div className="border-t border-slate-100 bg-slate-50/50 divide-y divide-slate-100 pl-8">
                                {g.items.slice(0, previewLimit).map((s) => (
                                  <label
                                    key={s.id}
                                    className="flex items-start gap-3 px-4 py-2 hover:bg-slate-100/60 cursor-pointer"
                                  >
                                    <input
                                      type="checkbox"
                                      checked={selectedScripts.has(s.id)}
                                      onChange={() => toggleScript(s.id)}
                                      className="mt-0.5 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                                    />
                                    <div className="min-w-0 flex-1">
                                      <div className="flex flex-wrap items-center gap-2 text-xs">
                                        {s.paragraphId && (
                                          <span className="font-mono text-slate-700">
                                            段落 {s.paragraphId}
                                          </span>
                                        )}
                                        <span className="font-mono text-slate-900">
                                          语句 #{s.statementIndex}
                                        </span>
                                        <span className="text-slate-400">·</span>
                                        <span
                                          className={
                                            s.analysisStatus === 'analyzed'
                                              ? 'text-emerald-700 font-medium'
                                              : 'text-slate-500'
                                          }
                                        >
                                          {s.analysisStatus === 'analyzed' ? '已分析' : '未分析'}
                                        </span>
                                      </div>
                                      <div className="font-mono text-xs text-slate-500 truncate mt-0.5">
                                        {s.content.replace(/\s+/g, ' ')}
                                      </div>
                                    </div>
                                  </label>
                                ))}
                                {g.items.length > previewLimit && (
                                  <div className="px-4 py-2 text-xs text-slate-500 tabular-nums">
                                    仅展示前 {previewLimit} 条明细（共 {g.items.length} 条）；勾选上方文件复选框可一次性全选或取消全选该文件全部条目。
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })
                    ) : (
                      pagedScriptsForModal.map((s) => (
                        <label
                          key={s.id}
                          className="flex items-start gap-3 px-4 py-2.5 hover:bg-slate-50 cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={selectedScripts.has(s.id)}
                            onChange={() => toggleScript(s.id)}
                            className="mt-0.5 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <span className="font-mono font-medium text-slate-900">
                                {s.fileName} #{s.statementIndex}
                              </span>
                              {(s.notebookName || s.paragraphId) && (
                                <>
                                  <span className="text-slate-400">·</span>
                                  <span className="font-mono text-slate-600">
                                    {s.notebookName || s.notebookId} / {s.paragraphId}
                                  </span>
                                </>
                              )}
                              <span className="text-slate-400">·</span>
                              <span className="font-medium text-slate-700">{s.dbType}</span>
                              <span className="text-slate-400">·</span>
                              <span className="text-slate-500">{s.sourceLabel}</span>
                              <span className="text-slate-400">·</span>
                              <span
                                className={
                                  s.analysisStatus === 'analyzed'
                                    ? 'text-emerald-700 font-medium'
                                    : 'text-slate-500'
                                }
                              >
                                {s.analysisStatus === 'analyzed' ? '已分析' : '未分析'}
                              </span>
                            </div>
                            <div className="font-mono text-xs text-slate-500 truncate mt-0.5">
                              {s.content.replace(/\s+/g, ' ')}
                            </div>
                          </div>
                        </label>
                      ))
                    )}
                  </div>

                  {pickerMode === 'paged' && filteredScriptsForModal.length > PAGE_SIZE && (
                    <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600 tabular-nums">
                      <span>
                        第 {safePickerPage} / {totalPickerPages} 页 · 显示{' '}
                        {(safePickerPage - 1) * PAGE_SIZE + 1}–
                        {Math.min(safePickerPage * PAGE_SIZE, filteredScriptsForModal.length)} / 共{' '}
                        {filteredScriptsForModal.length} 条
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={safePickerPage <= 1}
                          onClick={() => setPickerPage((p) => Math.max(1, p - 1))}
                          className="px-2.5 py-1 border border-slate-300 bg-white rounded hover:bg-slate-100 disabled:opacity-40 whitespace-nowrap"
                        >
                          上一页
                        </button>
                        <button
                          type="button"
                          disabled={safePickerPage >= totalPickerPages}
                          onClick={() => setPickerPage((p) => Math.min(totalPickerPages, p + 1))}
                          className="px-2.5 py-1 border border-slate-300 bg-white rounded hover:bg-slate-100 disabled:opacity-40 whitespace-nowrap"
                        >
                          下一页
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {selectedHasAnalyzed && (
                  <p className="text-xs text-slate-600">
                    提示：已选条目中包含标记为「已分析」的脚本，系统允许重复发起分析。
                  </p>
                )}
              </div>

              <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={creating || models.length === 0}
                  className="px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
                >
                  {creating ? '提交中...' : '启动批量分析'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
