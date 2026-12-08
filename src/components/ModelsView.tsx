import { useEffect, useState, type FormEvent } from 'react';
import { Check, Edit3, Plus, Star, Trash2, X } from 'lucide-react';
import { api } from '../api';
import type { ModelConfig, SystemSettings } from '../types';

interface ModelsViewProps {
  models: ModelConfig[];
  settings: SystemSettings;
  loading: boolean;
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error', text: string) => void;
}

interface ModelFormState {
  name: string;
  baseUrl: string;
  apiKey: string;
  modelName: string;
  temperature: string;
  maxTokens: string;
  isDefault: boolean;
}

const EMPTY_FORM: ModelFormState = {
  name: '',
  baseUrl: 'https://api.deepseek.com',
  apiKey: '',
  modelName: 'deepseek-chat',
  temperature: '0.2',
  maxTokens: '',
  isDefault: false,
};

export function ModelsView({
  models,
  settings,
  loading,
  onRefresh,
  onNotify,
}: ModelsViewProps) {
  const [modalOpen, setModalOpen] = useState(false);
  const [editingModel, setEditingModel] = useState<ModelConfig | null>(null);
  const [form, setForm] = useState<ModelFormState>(EMPTY_FORM);
  const [submitting, setSubmitting] = useState(false);

  const [concurrencyInput, setConcurrencyInput] = useState(String(settings.analysisConcurrency));
  const [maxCharsInput, setMaxCharsInput] = useState(String(settings.maxScriptChars));
  const [savingSettings, setSavingSettings] = useState(false);

  useEffect(() => {
    setConcurrencyInput(String(settings.analysisConcurrency));
    setMaxCharsInput(String(settings.maxScriptChars));
  }, [settings.analysisConcurrency, settings.maxScriptChars]);

  const openCreate = () => {
    setEditingModel(null);
    setForm({
      ...EMPTY_FORM,
      isDefault: models.length === 0,
    });
    setModalOpen(true);
  };

  const openEdit = (m: ModelConfig) => {
    setEditingModel(m);
    setForm({
      name: m.name,
      baseUrl: m.baseUrl,
      apiKey: '',
      modelName: m.modelName,
      temperature: m.params.temperature !== undefined ? String(m.params.temperature) : '',
      maxTokens: m.params.maxTokens !== undefined ? String(m.params.maxTokens) : '',
      isDefault: m.isDefault,
    });
    setModalOpen(true);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const params: { temperature?: number; maxTokens?: number } = {};
      if (form.temperature.trim() !== '') {
        const t = Number(form.temperature);
        if (!Number.isFinite(t)) throw new Error('Temperature 必须为数字');
        params.temperature = t;
      }
      if (form.maxTokens.trim() !== '') {
        const mt = Number(form.maxTokens);
        if (!Number.isFinite(mt)) throw new Error('Max Tokens 必须为数字');
        params.maxTokens = mt;
      }

      if (editingModel) {
        await api.updateModel(editingModel.id, {
          name: form.name,
          baseUrl: form.baseUrl,
          apiKey: form.apiKey.trim() || undefined,
          modelName: form.modelName,
          params,
          isDefault: form.isDefault,
        });
        onNotify('success', `已更新模型配置「${form.name}」`);
      } else {
        await api.createModel({
          name: form.name,
          baseUrl: form.baseUrl,
          apiKey: form.apiKey,
          modelName: form.modelName,
          params,
          isDefault: form.isDefault,
        });
        onNotify('success', `已添加模型配置「${form.name}」`);
      }
      setModalOpen(false);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : '保存失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSetDefault = async (m: ModelConfig) => {
    try {
      await api.setDefaultModel(m.id);
      onNotify('success', `已将「${m.name}」设为全局默认模型`);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : '设置默认模型失败');
    }
  };

  const handleDelete = async (m: ModelConfig) => {
    try {
      await api.deleteModel(m.id);
      onNotify('success', `已删除模型「${m.name}」`);
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : '删除失败');
    }
  };

  const handleSaveSettings = async (e: FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      const updated = await api.updateSettings({
        analysisConcurrency: Number(concurrencyInput),
        maxScriptChars: Number(maxCharsInput),
      });
      setConcurrencyInput(String(updated.analysisConcurrency));
      setMaxCharsInput(String(updated.maxScriptChars));
      onNotify('success', '分析引擎参数已更新');
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : '保存参数失败');
    } finally {
      setSavingSettings(false);
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">模型配置与引擎参数</h1>
          <p className="text-sm text-slate-500 mt-1">
            管理 OpenAI 兼容协议的 LLM 模型配置，API Key 使用 AES 加密存储并在界面脱敏展示。
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          添加模型配置
        </button>
      </div>

      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">已配置模型列表</h2>
          <span className="text-xs text-slate-500 tabular-nums">共 {models.length} 项</span>
        </div>

        {loading ? (
          <div className="p-6 space-y-3">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-11 bg-slate-100 rounded animate-pulse" />
            ))}
          </div>
        ) : models.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-medium text-slate-900">尚未配置任何 LLM 模型</p>
            <p className="text-sm text-slate-500 mt-1 max-w-md mx-auto">
              添加支持 OpenAI 兼容协议的模型（如 DeepSeek、OpenAI、Qwen 或 Gemini OpenAI 兼容端点）后，即可创建深度分析任务。
            </p>
            <button
              type="button"
              onClick={openCreate}
              className="mt-4 inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              添加首个模型
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                  <th className="py-3 px-6">显示名称</th>
                  <th className="py-3 px-4">模型标识</th>
                  <th className="py-3 px-4">Base URL</th>
                  <th className="py-3 px-4">API Key（脱敏）</th>
                  <th className="py-3 px-4">参数</th>
                  <th className="py-3 px-4">默认状态</th>
                  <th className="py-3 px-6 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {models.map((m) => (
                  <tr key={m.id} className="hover:bg-slate-50/60 transition-colors">
                    <td className="py-3.5 px-6 font-medium text-slate-900">{m.name}</td>
                    <td className="py-3.5 px-4 font-mono text-xs text-slate-700">{m.modelName}</td>
                    <td className="py-3.5 px-4 font-mono text-xs text-slate-500 max-w-xs truncate">
                      {m.baseUrl}
                    </td>
                    <td className="py-3.5 px-4 font-mono text-xs text-slate-600 tabular-nums">
                      {m.apiKeyMasked}
                    </td>
                    <td className="py-3.5 px-4 text-xs text-slate-500 tabular-nums">
                      {m.params.temperature !== undefined ? `temp=${m.params.temperature}` : '默认参数'}
                      {m.params.maxTokens !== undefined ? ` · max=${m.params.maxTokens}` : ''}
                    </td>
                    <td className="py-3.5 px-4">
                      {m.isDefault ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium bg-teal-50 text-teal-800 border border-teal-200 rounded">
                          <Check className="w-3 h-3" />
                          全局默认
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleSetDefault(m)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-teal-700 transition-colors whitespace-nowrap"
                        >
                          <Star className="w-3.5 h-3.5" />
                          设为默认
                        </button>
                      )}
                    </td>
                    <td className="py-3.5 px-6 text-right">
                      <div className="inline-flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => openEdit(m)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          编辑
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(m)}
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

      <section className="bg-white border border-slate-200 rounded-lg p-6">
        <h2 className="text-sm font-semibold text-slate-900">分析引擎全局参数</h2>
        <p className="text-xs text-slate-500 mt-1">
          控制单个分析任务内的最大并发分析脚本数与送入 LLM 前的脚本内容截断阈值。
        </p>

        <form onSubmit={handleSaveSettings} className="mt-5 grid grid-cols-1 md:grid-cols-3 gap-6 items-end">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              任务内最大并发脚本数（默认 4）
            </label>
            <input
              type="number"
              min={1}
              max={32}
              value={concurrencyInput}
              onChange={(e) => setConcurrencyInput(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
              required
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              送 LLM 截断字符阈值（超出将截断并标注）
            </label>
            <input
              type="number"
              min={200}
              max={500000}
              value={maxCharsInput}
              onChange={(e) => setMaxCharsInput(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
              required
            />
          </div>
          <div>
            <button
              type="submit"
              disabled={savingSettings}
              className="px-4 py-2 text-sm font-medium text-slate-900 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
            >
              {savingSettings ? '保存中...' : '保存引擎参数'}
            </button>
          </div>
        </form>
      </section>

      {modalOpen && (
        <div className="fixed inset-0 z-40 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg w-full max-w-lg overflow-hidden shadow-lg">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">
                {editingModel ? '编辑模型配置' : '添加模型配置'}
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
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  显示名称 *
                </label>
                <input
                  type="text"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="例如：DeepSeek Chat 主力模型"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Base URL（OpenAI 兼容接口地址）*
                </label>
                <input
                  type="url"
                  value={form.baseUrl}
                  onChange={(e) => setForm({ ...form, baseUrl: e.target.value })}
                  placeholder="https://api.deepseek.com"
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  模型名（modelName）*
                </label>
                <input
                  type="text"
                  value={form.modelName}
                  onChange={(e) => setForm({ ...form, modelName: e.target.value })}
                  placeholder="deepseek-chat"
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  API Key {editingModel ? '（留空则保持原密钥不变）' : '*'}
                </label>
                <input
                  type="password"
                  value={form.apiKey}
                  onChange={(e) => setForm({ ...form, apiKey: e.target.value })}
                  placeholder={editingModel ? `当前：${editingModel.apiKeyMasked}` : 'sk-...'}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                  required={!editingModel}
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Temperature（可选）
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    max="2"
                    value={form.temperature}
                    onChange={(e) => setForm({ ...form, temperature: e.target.value })}
                    placeholder="0.2"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Max Tokens（可选）
                  </label>
                  <input
                    type="number"
                    min="64"
                    max="128000"
                    value={form.maxTokens}
                    onChange={(e) => setForm({ ...form, maxTokens: e.target.value })}
                    placeholder="默认不限制"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 pt-1 text-sm text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.isDefault}
                  onChange={(e) => setForm({ ...form, isDefault: e.target.checked })}
                  disabled={Boolean(editingModel?.isDefault)}
                  className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                />
                <span>设为全局默认模型（系统中唯一）</span>
              </label>

              <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-3">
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
                  {submitting ? '保存中...' : '保存配置'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
