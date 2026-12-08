import { useMemo, useState, type FormEvent } from 'react';
import { Eye, FileUp, Play, Search, Trash2, Upload, X } from 'lucide-react';
import { api } from '../api';
import type { DbDialect, SqlScript } from '../types';

interface ScriptsViewProps {
  scripts: SqlScript[];
  loading: boolean;
  onRefresh: () => Promise<void>;
  onCreateTaskWithScripts: (scriptIds: string[]) => void;
  onNotify: (type: 'success' | 'error', text: string) => void;
}

export function ScriptsView({
  scripts,
  loading,
  onRefresh,
  onCreateTaskWithScripts,
  onNotify,
}: ScriptsViewProps) {
  const [sourceFilter, setSourceFilter] = useState<'all' | 'minio' | 'import'>('all');
  const [dialectFilter, setDialectFilter] = useState<'all' | DbDialect>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'unanalyzed' | 'analyzed'>('all');
  const [search, setSearch] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [detailScript, setDetailScript] = useState<SqlScript | null>(null);

  const [importOpen, setImportOpen] = useState(false);
  const [importTab, setImportTab] = useState<'file' | 'paste'>('paste');
  const [importDialect, setImportDialect] = useState<DbDialect>('MySQL');
  const [pasteFileName, setPasteFileName] = useState('manual_query.sql');
  const [pasteText, setPasteText] = useState('');
  const [uploadFiles, setUploadFiles] = useState<File[]>([]);
  const [importing, setImporting] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return scripts.filter((s) => {
      if (sourceFilter !== 'all' && s.sourceType !== sourceFilter) return false;
      if (dialectFilter !== 'all' && s.dbType !== dialectFilter) return false;
      if (statusFilter !== 'all' && s.analysisStatus !== statusFilter) return false;
      if (q) {
        return (
          s.fileName.toLowerCase().includes(q) ||
          s.content.toLowerCase().includes(q) ||
          s.sourceLabel.toLowerCase().includes(q) ||
          (s.notebookName ?? '').toLowerCase().includes(q) ||
          (s.notebookId ?? '').toLowerCase().includes(q) ||
          (s.paragraphId ?? '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [scripts, sourceFilter, dialectFilter, statusFilter, search]);

  const allFilteredSelected =
    filtered.length > 0 && filtered.every((s) => selectedIds.has(s.id));

  const toggleAll = () => {
    const next = new Set(selectedIds);
    if (allFilteredSelected) {
      filtered.forEach((s) => next.delete(s.id));
    } else {
      filtered.forEach((s) => next.add(s.id));
    }
    setSelectedIds(next);
  };

  const toggleOne = (id: string) => {
    const next = new Set(selectedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelectedIds(next);
  };

  const handleImportSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setImporting(true);
    try {
      if (importTab === 'file') {
        if (uploadFiles.length === 0) throw new Error('请选择至少一个 .sql 文件');
        const res = await api.uploadScriptFiles(uploadFiles, importDialect);
        onNotify(
          'success',
          `已上传 ${res.filesProcessed} 个文件，切分入库 ${res.statementsCreated} 条 ${importDialect} 语句`
        );
      } else {
        if (!pasteText.trim()) throw new Error('请输入待导入的 SQL 内容');
        const res = await api.importScriptsText({
          dbType: importDialect,
          sourceLabel: '文本粘贴',
          items: [
            {
              fileName: pasteFileName.trim() || 'pasted_script.sql',
              content: pasteText,
            },
          ],
        });
        onNotify(
          'success',
          `已切分入库 ${res.statementsCreated} 条 ${importDialect} 语句`
        );
      }
      setImportOpen(false);
      setPasteText('');
      setUploadFiles([]);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : '导入失败');
    } finally {
      setImporting(false);
    }
  };

  const handleDeleteOne = async (s: SqlScript) => {
    try {
      await api.deleteScript(s.id);
      const next = new Set(selectedIds);
      next.delete(s.id);
      setSelectedIds(next);
      onNotify('success', `已删除条目 ${s.fileName} #${s.statementIndex}`);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : '删除失败');
    }
  };

  const handleBatchDelete = async () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    try {
      const res = await api.deleteScriptsBatch(ids);
      setSelectedIds(new Set());
      onNotify('success', `已删除 ${res.deleted} 条脚本条目`);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : '批量删除失败');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">SQL 脚本库</h1>
          <p className="text-sm text-slate-500 mt-1">
            所有拉取或导入的 SQL 按语句边界切分为独立条目并携带方言标签；删除条目不影响已完成任务与报告。
          </p>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          {selectedIds.size > 0 && (
            <>
              <button
                type="button"
                onClick={handleBatchDelete}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg transition-colors whitespace-nowrap"
              >
                <Trash2 className="w-4 h-4" />
                删除所选 ({selectedIds.size})
              </button>
              <button
                type="button"
                onClick={() => onCreateTaskWithScripts(Array.from(selectedIds))}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap"
              >
                <Play className="w-4 h-4" />
                发起分析 ({selectedIds.size})
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => setImportOpen(true)}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap"
          >
            <Upload className="w-4 h-4" />
            手动导入 SQL
          </button>
        </div>
      </div>

      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-6 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(
                [
                  ['all', '全部来源'],
                  ['minio', 'MinIO'],
                  ['import', '手动导入'],
                ] as const
              ).map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setSourceFilter(val)}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    sourceFilter === val
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(
                [
                  ['all', '全部方言'],
                  ['MySQL', 'MySQL'],
                  ['PostgreSQL', 'PostgreSQL'],
                ] as const
              ).map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setDialectFilter(val)}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    dialectFilter === val
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(
                [
                  ['all', '全部状态'],
                  ['unanalyzed', '未分析'],
                  ['analyzed', '已分析'],
                ] as const
              ).map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setStatusFilter(val)}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    statusFilter === val
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索文件名、SQL 内容..."
              className="w-full pl-9 pr-3 py-1.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
            />
          </div>
        </div>

        {loading ? (
          <div className="p-6 space-y-3">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-11 bg-slate-100 rounded animate-pulse" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-medium text-slate-900">
              {scripts.length === 0 ? '脚本库暂无 SQL 条目' : '没有符合筛选条件的脚本条目'}
            </p>
            <p className="text-sm text-slate-500 mt-1 max-w-md mx-auto">
              {scripts.length === 0
                ? '您可以点击「手动导入 SQL」上传 .sql 文件或粘贴 SQL 文本，也可以在 MinIO 源页拉取脚本。'
                : '请尝试放宽来源、方言或搜索关键词过滤条件。'}
            </p>
            {scripts.length === 0 && (
              <button
                type="button"
                onClick={() => setImportOpen(true)}
                className="mt-4 inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap"
              >
                <Upload className="w-4 h-4" />
                导入首批 SQL
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                  <th className="py-3 pl-6 pr-3 w-10">
                    <input
                      type="checkbox"
                      checked={allFilteredSelected}
                      onChange={toggleAll}
                      aria-label="全选当前列表"
                      className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                    />
                  </th>
                  <th className="py-3 px-4">文件 / 语句序号</th>
                  <th className="py-3 px-4">方言</th>
                  <th className="py-3 px-4">分析状态</th>
                  <th className="py-3 px-4">来源</th>
                  <th className="py-3 px-4">SQL 预览</th>
                  <th className="py-3 px-4">入库时间</th>
                  <th className="py-3 px-6 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filtered.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50/60 transition-colors">
                    <td className="py-3 pl-6 pr-3">
                      <input
                        type="checkbox"
                        checked={selectedIds.has(s.id)}
                        onChange={() => toggleOne(s.id)}
                        aria-label={`选择 ${s.fileName} #${s.statementIndex}`}
                        className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                      />
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900 font-mono text-xs">
                        {s.fileName}
                      </div>
                      {(s.notebookName || s.notebookId || s.paragraphId) && (
                        <div className="text-xs text-slate-600 mt-0.5 font-mono">
                          {s.notebookName || '—'} ({s.notebookId || '—'}) · 段落 {s.paragraphId || '—'}
                        </div>
                      )}
                      <div className="text-xs text-slate-500 tabular-nums mt-0.5">
                        语句 #{s.statementIndex} · {s.content.length} 字符
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs font-medium text-slate-800 whitespace-nowrap">
                      {s.dbType}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span
                        className={`inline-block px-2 py-0.5 text-xs font-medium border rounded ${
                          s.analysisStatus === 'analyzed'
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            : 'bg-slate-100 text-slate-700 border-slate-200'
                        }`}
                      >
                        {s.analysisStatus === 'analyzed' ? '已分析' : '未分析'}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 whitespace-nowrap">
                      {s.sourceType === 'minio' ? 'MinIO' : '手动导入'} · {s.sourceLabel}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-600 max-w-md truncate">
                      {s.content.replace(/\s+/g, ' ')}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-500 font-mono tabular-nums whitespace-nowrap">
                      {s.createdAt.replace('T', ' ').slice(0, 16)}
                    </td>
                    <td className="py-3 px-6 text-right">
                      <div className="inline-flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => setDetailScript(s)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          查看
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteOne(s)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-red-600 hover:text-red-800 whitespace-nowrap"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          删除
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {importOpen && (
        <div className="fixed inset-0 z-40 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg w-full max-w-2xl overflow-hidden shadow-lg">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">手动导入 SQL 脚本</h3>
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                className="text-slate-400 hover:text-slate-700 p-1"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleImportSubmit} className="p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setImportTab('paste')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      importTab === 'paste'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    粘贴 SQL 文本
                  </button>
                  <button
                    type="button"
                    onClick={() => setImportTab('file')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      importTab === 'file'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    上传 .sql 文件（支持多选）
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <label className="text-xs font-medium text-slate-700">目标方言 *</label>
                  <select
                    value={importDialect}
                    onChange={(e) => setImportDialect(e.target.value as DbDialect)}
                    className="px-3 py-1.5 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                  >
                    <option value="MySQL">MySQL</option>
                    <option value="PostgreSQL">PostgreSQL</option>
                  </select>
                </div>
              </div>

              {importTab === 'paste' ? (
                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      脚本标识 / 文件名
                    </label>
                    <input
                      type="text"
                      value={pasteFileName}
                      onChange={(e) => setPasteFileName(e.target.value)}
                      placeholder="manual_query.sql"
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      SQL 脚本内容（将按语句边界自动切分；支持存储过程/触发器 BEGIN...END 块）*
                    </label>
                    <textarea
                      rows={10}
                      value={pasteText}
                      onChange={(e) => setPasteText(e.target.value)}
                      placeholder={`SELECT * FROM orders;\nUPDATE orders SET status = 1;\nSELECT a.id FROM t1 a JOIN t2 b;`}
                      className="w-full px-3 py-2.5 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                      required
                    />
                  </div>
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-2">
                    选择一个或多个 .sql 文件（不支持 .zpln）
                  </label>
                  <label className="flex flex-col items-center justify-center border border-dashed border-slate-300 rounded-lg py-8 px-4 cursor-pointer hover:bg-slate-50 transition-colors">
                    <FileUp className="w-6 h-6 text-slate-400 mb-2" />
                    <span className="text-sm font-medium text-slate-700">
                      点击选择本地 .sql 文件
                    </span>
                    <span className="text-xs text-slate-500 mt-1">
                      仅支持 .sql / 文本文件；.zpln 请通过 MinIO 源拉取
                    </span>
                    <input
                      type="file"
                      accept=".sql,.txt"
                      multiple
                      onChange={(e) => setUploadFiles(Array.from(e.target.files ?? []))}
                      className="hidden"
                    />
                  </label>
                  {uploadFiles.length > 0 && (
                    <div className="mt-3 text-xs text-slate-600 space-y-1">
                      <div className="font-medium text-slate-800">
                        已选择 {uploadFiles.length} 个文件：
                      </div>
                      {uploadFiles.map((f) => (
                        <div key={f.name} className="font-mono">
                          {f.name} · {(f.size / 1024).toFixed(1)} KB
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setImportOpen(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={importing}
                  className="px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
                >
                  {importing ? '切分入库中...' : '确认导入'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {detailScript && (
        <div className="fixed inset-0 z-40 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg w-full max-w-2xl overflow-hidden shadow-lg">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-slate-900 font-mono">
                  {detailScript.fileName} · 语句 #{detailScript.statementIndex}
                </h3>
                <div className="text-xs text-slate-500 mt-0.5 space-y-0.5">
                  <div>
                    方言：{detailScript.dbType} · 分析状态：
                    {detailScript.analysisStatus === 'analyzed' ? '已分析' : '未分析'} · 来源：
                    {detailScript.sourceType === 'minio' ? 'MinIO' : '手动导入'}（
                    {detailScript.sourceLabel}）· {detailScript.content.length} 字符
                  </div>
                  {(detailScript.notebookName || detailScript.notebookId || detailScript.paragraphId) && (
                    <div className="font-mono">
                      Notebook：{detailScript.notebookName || '—'} ({detailScript.notebookId || '—'}) · 段落 ID：{detailScript.paragraphId || '—'}
                    </div>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDetailScript(null)}
                className="text-slate-400 hover:text-slate-700 p-1"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-6">
              <pre className="p-4 bg-slate-950 text-slate-100 rounded-lg text-xs font-mono overflow-x-auto max-h-96 whitespace-pre-wrap break-words">
                {detailScript.content}
              </pre>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
