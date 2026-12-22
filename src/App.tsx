import { useCallback, useEffect, useState } from 'react';
import {
  Cpu,
  Database,
  FileCode2,
  FileText,
  ListChecks,
  Menu,
  Play,
  X,
  Zap,
} from 'lucide-react';
import { api } from './api';
import { MinioSourcesView } from './components/MinioSourcesView';
import { ModelsView } from './components/ModelsView';
import QuickAnalyzeView from './components/QuickAnalyzeView';
import { ReportsView } from './components/ReportsView';
import { ScriptsView } from './components/ScriptsView';
import { TasksView } from './components/TasksView';
import { ToastList, type ToastMessage } from './components/Toast';
import type {
  AnalysisReport,
  AnalysisTask,
  BuiltinRule,
  MinioSource,
  ModelConfig,
  SqlScript,
  SystemSettings,
} from './types';

type NavTab = 'tasks' | 'reports' | 'scripts' | 'minio' | 'models' | 'quick-analyze';

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: typeof ListChecks }> = [
  { id: 'tasks', label: '分析任务', icon: ListChecks },
  { id: 'reports', label: '分析报告', icon: FileText },
  { id: 'scripts', label: '脚本管理', icon: FileCode2 },
  { id: 'minio', label: 'MinIO 源', icon: Database },
  { id: 'models', label: '模型配置', icon: Cpu },
  { id: 'quick-analyze', label: '快速分析', icon: Zap },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('tasks');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [models, setModels] = useState<ModelConfig[]>([]);
  const [settings, setSettings] = useState<SystemSettings>({
    analysisConcurrency: 4,
    maxScriptChars: 8000,
  });
  const [rules, setRules] = useState<BuiltinRule[]>([]);
  const [minioSources, setMinioSources] = useState<MinioSource[]>([]);
  const [scripts, setScripts] = useState<SqlScript[]>([]);
  const [tasks, setTasks] = useState<AnalysisTask[]>([]);
  const [reports, setReports] = useState<AnalysisReport[]>([]);
  const [loading, setLoading] = useState(true);

  const [selectedReportTaskId, setSelectedReportTaskId] = useState<string | null>(null);
  const [preselectedScriptIds, setPreselectedScriptIds] = useState<string[]>([]);
  const [createTaskModalReq, setCreateTaskModalReq] = useState(false);

  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const notify = useCallback((type: 'success' | 'error', text: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev, { id, type, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 5000);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const refreshAll = useCallback(async () => {
    try {
      const [m, st, r, ms, sc, tk, rp] = await Promise.all([
        api.listModels(),
        api.getSettings(),
        api.getRules(),
        api.listMinioSources(),
        api.listScripts(),
        api.listTasks(),
        api.listReports(),
      ]);
      setModels(m);
      setSettings(st);
      setRules(r);
      setMinioSources(ms);
      setScripts(sc);
      setTasks(tk);
      setReports(rp);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : '加载工作台数据失败');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  // Poll tasks, scripts & reports while any task is active
  const hasActiveTasks = tasks.some((t) => t.status === 'pending' || t.status === 'running');
  useEffect(() => {
    if (!hasActiveTasks) return;
    const timer = setInterval(() => {
      Promise.all([api.listTasks(), api.listReports(), api.listScripts()])
        .then(([tk, rp, sc]) => {
          setTasks(tk);
          setReports(rp);
          setScripts(sc);
        })
        .catch(() => {});
    }, 2000);
    return () => clearInterval(timer);
  }, [hasActiveTasks]);

  const handleLaunchTaskFromScripts = (scriptIds: string[]) => {
    setPreselectedScriptIds(scriptIds);
    setCreateTaskModalReq(true);
    setActiveTab('tasks');
  };

  const handleOpenReport = (taskId: string) => {
    setSelectedReportTaskId(taskId);
    setActiveTab('reports');
  };

  const currentTabLabel = NAV_ITEMS.find((i) => i.id === activeTab)?.label ?? '分析任务';

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      {/* Sidebar (desktop fixed width 256px) */}
      <aside
        className={`fixed inset-y-0 left-0 z-30 w-64 bg-white border-r border-slate-200 flex flex-col transition-transform duration-150 lg:static lg:translate-x-0 ${
          mobileNavOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-16 px-6 border-b border-slate-200 flex items-center justify-between shrink-0">
          <span className="font-display text-base font-bold tracking-tight text-slate-900 whitespace-nowrap">
            SQL 脚本分析智能体
          </span>
          <button
            type="button"
            onClick={() => setMobileNavOpen(false)}
            className="lg:hidden text-slate-500 hover:text-slate-900 p-1"
            aria-label="关闭导航"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <nav className="flex-1 px-3 py-5 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveTab(item.id);
                  setMobileNavOpen(false);
                }}
                className={`w-full flex items-center justify-between px-3.5 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-teal-50 text-teal-900'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-3">
                  <Icon
                    className={`w-4 h-4 shrink-0 ${active ? 'text-teal-700' : 'text-slate-400'}`}
                  />
                  <span>{item.label}</span>
                </span>
                {item.id === 'scripts' && scripts.length > 0 && (
                  <span className="text-xs font-mono tabular-nums text-slate-400">
                    {scripts.length}
                  </span>
                )}
                {item.id === 'tasks' && tasks.length > 0 && (
                  <span className="text-xs font-mono tabular-nums text-slate-400">
                    {tasks.length}
                  </span>
                )}
                {item.id === 'reports' && reports.length > 0 && (
                  <span className="text-xs font-mono tabular-nums text-slate-400">
                    {reports.length}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="px-6 py-4 border-t border-slate-200 text-xs text-slate-500 space-y-1">
          <div className="truncate">
            默认模型：{models.find((m) => m.isDefault)?.name ?? '未配置'}
          </div>
          <div className="tabular-nums">
            支持方言：MySQL · PostgreSQL
          </div>
        </div>
      </aside>

      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-20 bg-slate-900/30 lg:hidden"
          onClick={() => setMobileNavOpen(false)}
        />
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-16 bg-white border-b border-slate-200 px-6 lg:px-8 flex items-center justify-between gap-8 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden text-slate-600 hover:text-slate-900 p-1.5 -ml-1.5"
              aria-label="打开菜单"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm text-slate-500 truncate">
              <span className="whitespace-nowrap">工作台</span>
              <span aria-hidden="true">/</span>
              <span className="font-medium text-slate-900 whitespace-nowrap">
                {currentTabLabel}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => {
                setPreselectedScriptIds([]);
                setCreateTaskModalReq(true);
                setActiveTab('tasks');
              }}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Play className="w-3.5 h-3.5" />
              新建分析任务
            </button>
          </div>
        </header>

        <main className="flex-1 p-6 lg:p-8 max-w-[1280px] w-full mx-auto">
          {activeTab === 'tasks' && (
            <TasksView
              tasks={tasks}
              scripts={scripts}
              models={models}
              rules={rules}
              settings={settings}
              loading={loading}
              preselectedScriptIds={preselectedScriptIds}
              createModalRequested={createTaskModalReq}
              onClearCreateRequest={() => setCreateTaskModalReq(false)}
              onRefresh={refreshAll}
              onOpenReport={handleOpenReport}
              onNotify={notify}
            />
          )}

          {activeTab === 'reports' && (
            <ReportsView
              reports={reports}
              selectedTaskId={selectedReportTaskId}
              loading={loading}
              onSelectTask={setSelectedReportTaskId}
              onNotify={notify}
            />
          )}

          {activeTab === 'scripts' && (
            <ScriptsView
              scripts={scripts}
              loading={loading}
              onRefresh={refreshAll}
              onCreateTaskWithScripts={handleLaunchTaskFromScripts}
              onNotify={notify}
            />
          )}

          {activeTab === 'minio' && (
            <MinioSourcesView
              sources={minioSources}
              loading={loading}
              onRefresh={refreshAll}
              onScriptsPulled={refreshAll}
              onNotify={notify}
            />
          )}

          {activeTab === 'models' && (
            <ModelsView
              models={models}
              settings={settings}
              loading={loading}
              onRefresh={refreshAll}
              onNotify={notify}
            />
          )}

          {activeTab === 'quick-analyze' && <QuickAnalyzeView />}
        </main>
      </div>

      <ToastList toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
