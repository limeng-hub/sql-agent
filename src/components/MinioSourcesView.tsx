import { useState, type FormEvent } from 'react';
import { DownloadCloud, Edit3, Plus, PlugZap, Trash2, X } from 'lucide-react';
import { api } from '../api';
import type { DbDialect, MinioSource } from '../types';

interface MinioSourcesViewProps {
  sources: MinioSource[];
  loading: boolean;
  onRefresh: () => Promise<void>;
  onScriptsPulled: () => Promise<void>;
  onNotify: (type: 'success' | 'error', text: string) => void;
}

interface SourceFormState {
  name: string;
  endpoint: string;
  accessKey: string;
  secretKey: string;
  bucket: string;
  prefix: string;
  dbType: DbDialect;
}

const EMPTY_FORM: SourceFormState = {
  name: '',
  endpoint: 'http://127.0.0.1:9000',
  accessKey: '',
  secretKey: '',
  bucket: '',
  prefix: '',
  dbType: 'MySQL',
};

export function MinioSourcesView({
  sources,
  loading,
  onRefresh,
  onScriptsPulled,
  onNotify,
}: MinioSourcesViewProps) {
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<MinioSource | null>(null);
  const [form, setForm] = useState<SourceFormState>(EMPTY_FORM);
  const [submitting, setSubmitting] = useState(false);
  const [testingModal, setTestingModal] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [pullingId, setPullingId] = useState<string | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);

  const openCreate = () => {
    setEditing(null);
    setForm(EMPTY_FORM);
    setTestResult(null);
    setModalOpen(true);
  };

  const openEdit = (s: MinioSource) => {
    setEditing(s);
    setForm({
      name: s.name,
      endpoint: s.endpoint,
      accessKey: '',
      secretKey: '',
      bucket: s.bucket,
      prefix: s.prefix,
      dbType: s.dbType,
    });
    setTestResult(null);
    setModalOpen(true);
  };

  const handleTestInModal = async () => {
    setTestingModal(true);
    setTestResult(null);
    try {
      const res = await api.testMinioConnection({
        sourceId: editing?.id,
        endpoint: form.endpoint,
        accessKey: form.accessKey.trim() || undefined,
        secretKey: form.secretKey.trim() || undefined,
        bucket: form.bucket,
        prefix: form.prefix,
      });
      setTestResult({ ok: true, text: res.message });
    } catch (err) {
      setTestResult({
        ok: false,
        text: err instanceof Error ? err.message : '连接测试失败',
      });
    } finally {
      setTestingModal(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      if (editing) {
        await api.updateMinioSource(editing.id, {
          name: form.name,
          endpoint: form.endpoint,
          accessKey: form.accessKey.trim() || undefined,
          secretKey: form.secretKey.trim() || undefined,
          bucket: form.bucket,
          prefix: form.prefix,
          dbType: form.dbType,
        });
        onNotify('success', `已更新 MinIO 源「${form.name || form.bucket}」`);
      } else {
        await api.createMinioSource(form);
        onNotify('success', `已创建 MinIO 源「${form.name || form.bucket}」`);
      }
      setModalOpen(false);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : '保存失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handleTestRow = async (s: MinioSource) => {
    setTestingId(s.id);
    try {
      const res = await api.testMinioConnection({ sourceId: s.id });
      onNotify('success', `${s.name}：${res.message}`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : '连通性测试失败');
    } finally {
      setTestingId(null);
    }
  };

  const handlePull = async (s: MinioSource) => {
    setPullingId(s.id);
    try {
      const res = await api.pullMinioScripts(s.id);
      onNotify(
        'success',
        `从「${s.name}」读取 ${res.filesProcessed} 个 .zpln 文件，解析 %sql/%jdbc 段落并切分入库 ${res.statementsCreated} 条语句（方言：${s.dbType}）`
      );
      await onRefresh();
      await onScriptsPulled();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : '拉取脚本失败');
    } finally {
      setPullingId(null);
    }
  };

  const handleDelete = async (s: MinioSource) => {
    try {
      await api.deleteMinioSource(s.id);
      onNotify('success', `已删除 MinIO 源「${s.name}」`);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : '删除失败');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">MinIO 对象存储源</h1>
          <p className="text-sm text-slate-500 mt-1">
            配置只读 MinIO Bucket 与前缀过滤，批量拉取 Apache Zeppelin（.zpln）文件，仅解析 %sql / %jdbc 段落并按源方言切分入库。凭据加密存储并脱敏展示。
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          新建 MinIO 源
        </button>
      </div>

      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">数据源列表</h2>
          <span className="text-xs text-slate-500 tabular-nums">共 {sources.length} 项</span>
        </div>

        {loading ? (
          <div className="p-6 space-y-3">
            {[1, 2].map((i) => (
              <div key={i} className="h-12 bg-slate-100 rounded animate-pulse" />
            ))}
          </div>
        ) : sources.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-medium text-slate-900">尚未配置 MinIO 数据源</p>
            <p className="text-sm text-slate-500 mt-1 max-w-md mx-auto">
              添加 MinIO 连接信息并指定数据库方言（MySQL / PostgreSQL）后，可一键测试连通性并拉取 Bucket 中的 SQL 文件。
            </p>
            <button
              type="button"
              onClick={openCreate}
              className="mt-4 inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              配置首个 MinIO 源
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                  <th className="py-3 px-6">源名称</th>
                  <th className="py-3 px-4">Endpoint / Bucket / 前缀</th>
                  <th className="py-3 px-4">方言</th>
                  <th className="py-3 px-4">凭据（脱敏）</th>
                  <th className="py-3 px-4">最近拉取</th>
                  <th className="py-3 px-6 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {sources.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50/60 transition-colors">
                    <td className="py-3.5 px-6 font-medium text-slate-900">{s.name}</td>
                    <td className="py-3.5 px-4">
                      <div className="font-mono text-xs text-slate-700">{s.endpoint}</div>
                      <div className="text-xs text-slate-500 mt-0.5 font-mono">
                        {s.bucket}
                        {s.prefix ? ` / ${s.prefix}` : ''}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 text-xs font-medium text-slate-800">{s.dbType}</td>
                    <td className="py-3.5 px-4 font-mono text-xs text-slate-500 tabular-nums">
                      AK: {s.accessKeyMasked} / SK: {s.secretKeyMasked}
                    </td>
                    <td className="py-3.5 px-4 text-xs text-slate-500 font-mono tabular-nums">
                      {s.lastPulledAt ? s.lastPulledAt.replace('T', ' ').slice(0, 19) : '尚未拉取'}
                    </td>
                    <td className="py-3.5 px-6 text-right">
                      <div className="inline-flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => handleTestRow(s)}
                          disabled={testingId === s.id}
                          className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap disabled:opacity-50"
                        >
                          <PlugZap className="w-3.5 h-3.5" />
                          {testingId === s.id ? '测试中...' : '测试'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handlePull(s)}
                          disabled={pullingId === s.id}
                          className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:text-teal-900 whitespace-nowrap disabled:opacity-50"
                        >
                          <DownloadCloud className="w-3.5 h-3.5" />
                          {pullingId === s.id ? '拉取中...' : '拉取脚本'}
                        </button>
                        <button
                          type="button"
                          onClick={() => openEdit(s)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          编辑
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(s)}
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

      {modalOpen && (
        <div className="fixed inset-0 z-40 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg w-full max-w-lg overflow-hidden shadow-lg">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">
                {editing ? '编辑 MinIO 源' : '新建 MinIO 源'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="text-slate-400 hover:text-slate-700 p-1"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-6 space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">源名称</label>
                  <input
                    type="text"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder="生产 SQL 归档库"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    数据库方言（db_type）*
                  </label>
                  <select
                    value={form.dbType}
                    onChange={(e) => setForm({ ...form, dbType: e.target.value as DbDialect })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                  >
                    <option value="MySQL">MySQL</option>
                    <option value="PostgreSQL">PostgreSQL</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Endpoint *</label>
                <input
                  type="text"
                  value={form.endpoint}
                  onChange={(e) => setForm({ ...form, endpoint: e.target.value })}
                  placeholder="http://127.0.0.1:9000"
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Bucket *
                  </label>
                  <input
                    type="text"
                    value={form.bucket}
                    onChange={(e) => setForm({ ...form, bucket: e.target.value })}
                    placeholder="sql-scripts"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    对象前缀过滤（可选）
                  </label>
                  <input
                    type="text"
                    value={form.prefix}
                    onChange={(e) => setForm({ ...form, prefix: e.target.value })}
                    placeholder="migrations/2026/"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    AccessKey {editing ? '（留空不变）' : '*'}
                  </label>
                  <input
                    type="password"
                    value={form.accessKey}
                    onChange={(e) => setForm({ ...form, accessKey: e.target.value })}
                    placeholder={editing ? editing.accessKeyMasked : 'minioadmin'}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                    required={!editing}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    SecretKey {editing ? '（留空不变）' : '*'}
                  </label>
                  <input
                    type="password"
                    value={form.secretKey}
                    onChange={(e) => setForm({ ...form, secretKey: e.target.value })}
                    placeholder={editing ? editing.secretKeyMasked : 'minioadmin'}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                    required={!editing}
                  />
                </div>
              </div>

              {testResult && (
                <div
                  className={`px-3 py-2 text-xs rounded border ${
                    testResult.ok
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-red-50 border-red-200 text-red-800'
                  }`}
                >
                  {testResult.text}
                </div>
              )}

              <div className="pt-3 border-t border-slate-200 flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={handleTestInModal}
                  disabled={testingModal}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
                >
                  <PlugZap className="w-3.5 h-3.5" />
                  {testingModal ? '测试中...' : '测试连接'}
                </button>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setModalOpen(false)}
                    className="px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap"
                  >
                    取消
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
                  >
                    {submitting ? '保存中...' : '保存数据源'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
