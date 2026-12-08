import type { ModelConfigInternal } from '../modules/config.ts';
import type { DbDialect } from '../modules/sqlSplitter.ts';
import {
  BUILTIN_RULES,
  isBuiltinRuleCode,
  type FindingSeverity,
  type RuleCode,
} from './rulesCatalog.ts';

export interface LlmRawFinding {
  ruleCode: RuleCode | '';
  title: string;
  severity: FindingSeverity;
  snippet: string;
  description: string;
  suggestion: string;
}

function buildChatCompletionsEndpoints(baseUrl: string): string[] {
  const clean = baseUrl.trim().replace(/\/+$/, '');
  if (clean.endsWith('/chat/completions')) {
    return [clean];
  }
  const parsed = new URL(clean);
  const path = parsed.pathname.replace(/\/+$/, '');
  // If user configured a bare host (e.g., https://api.deepseek.com or https://api.openai.com),
  // prefer /v1/chat/completions and fallback to /chat/completions if 404.
  if (!path || path === '') {
    return [`${clean}/v1/chat/completions`, `${clean}/chat/completions`];
  }
  return [`${clean}/chat/completions`];
}

function buildSystemPrompt(dialect: DbDialect): string {
  const rulesTable = BUILTIN_RULES.map(
    (r) => `- ${r.code} (${r.title}): 触发条件=${r.triggerCondition}；参考方向=${r.defaultSuggestion}`
  ).join('\n');

  return `你是一名资深数据库架构师与 SQL 安全审计专家，当前分析目标数据库方言为：${dialect}。
请严格依据 ${dialect} 的语法特性、执行计划与优化器行为、索引机制及安全规范，对提供的 SQL 脚本进行深度分析。

系统内置规则目录如下（仅当你的发现明确对应以下规则时标注对应 ruleCode；若为内置规则之外的性能、架构、锁、事务、方言特性或安全问题，请将 ruleCode 置为空字符串 "" 作为独立发现保留）：
${rulesTable}

请严格以合法 JSON 对象格式返回，不要输出 Markdown 代码块或任何额外解释文字，格式如下：
{
  "findings": [
    {
      "ruleCode": "P01" 或 "",
      "title": "简短问题标题（中文）",
      "severity": "critical" | "high" | "medium" | "low",
      "snippet": "命中的关键 SQL 片段",
      "description": "结合 ${dialect} 方言的具体问题成因与影响说明",
      "suggestion": "可执行的具体优化方案或改写建议（含示例 SQL）"
    }
  ]
}
如果脚本质量良好且无任何问题，返回 {"findings": []}。`;
}

function buildUserPrompt(params: {
  dialect: DbDialect;
  fileName: string;
  statementIndex: number;
  sql: string;
  truncated: boolean;
  parseError: string | null;
}): string {
  const lines = [
    `数据库方言: ${params.dialect}`,
    `来源文件: ${params.fileName} (语句 #${params.statementIndex})`,
  ];
  if (params.truncated) {
    lines.push('注意: 原始脚本内容过长，送入模型前已按系统阈值截断，请基于可见片段分析并在建议中留意完整性。');
  }
  if (params.parseError) {
    lines.push(`静态解析提示: ${params.parseError}`);
  }
  lines.push('待分析 SQL 内容:');
  lines.push(params.sql);
  return lines.join('\n');
}

function normalizeSeverity(val: unknown): FindingSeverity {
  const s = String(val ?? '').toLowerCase().trim();
  if (s === 'critical' || s === 'high' || s === 'medium' || s === 'low') {
    return s;
  }
  if (s === 'error' || s === 'severe') return 'high';
  if (s === 'warning' || s === 'warn') return 'medium';
  if (s === 'info') return 'low';
  return 'medium';
}

function parseLlmJsonResponse(rawText: string): LlmRawFinding[] {
  let cleaned = rawText.trim();
  // Strip optional markdown code fences
  const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch) {
    cleaned = fenceMatch[1].trim();
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    // Try extracting the outermost JSON object or array
    const objStart = cleaned.indexOf('{');
    const objEnd = cleaned.lastIndexOf('}');
    if (objStart !== -1 && objEnd > objStart) {
      parsed = JSON.parse(cleaned.slice(objStart, objEnd + 1));
    } else {
      const arrStart = cleaned.indexOf('[');
      const arrEnd = cleaned.lastIndexOf(']');
      if (arrStart !== -1 && arrEnd > arrStart) {
        parsed = { findings: JSON.parse(cleaned.slice(arrStart, arrEnd + 1)) };
      } else {
        throw new Error('无法将模型输出解析为 JSON');
      }
    }
  }

  const list = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as { findings?: unknown }).findings)
      ? (parsed as { findings: unknown[] }).findings
      : null;

  if (!list) {
    throw new Error('模型 JSON 缺少 findings 数组');
  }

  return list
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => {
      const rawCode = String(item.ruleCode ?? item.rule_code ?? '').trim().toUpperCase();
      const ruleCode: RuleCode | '' = isBuiltinRuleCode(rawCode) ? rawCode : '';
      const title = String(item.title ?? item.issue ?? 'SQL 优化建议').trim();
      const description = String(item.description ?? item.detail ?? item.reason ?? title).trim();
      const suggestion = String(item.suggestion ?? item.recommendation ?? item.fix ?? '').trim();
      const snippet = String(item.snippet ?? '').trim();
      return {
        ruleCode,
        title: title || 'SQL 优化建议',
        severity: normalizeSeverity(item.severity),
        snippet: snippet.slice(0, 200),
        description,
        suggestion: suggestion || '请根据业务场景评估并优化该语句。',
      };
    });
}

async function callOpenAiCompatibleOnce(
  model: ModelConfigInternal,
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>
): Promise<string> {
  const endpoints = buildChatCompletionsEndpoints(model.baseUrl);
  const body: Record<string, unknown> = {
    model: model.modelName,
    messages,
  };
  if (typeof model.params.temperature === 'number') {
    body.temperature = model.params.temperature;
  } else {
    body.temperature = 0.2;
  }
  if (typeof model.params.maxTokens === 'number') {
    body.max_tokens = model.params.maxTokens;
  }
  if (typeof model.params.topP === 'number') {
    body.top_p = model.params.topP;
  }

  let lastErr: Error | null = null;

  for (const endpoint of endpoints) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 45000);
    try {
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${model.apiKeyPlain}`,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (resp.status === 404 && endpoints.length > 1 && endpoint === endpoints[0]) {
        lastErr = new Error(`HTTP 404 from ${endpoint}`);
        continue;
      }

      const text = await resp.text();
      if (!resp.ok) {
        throw new Error(`LLM 接口返回 HTTP ${resp.status}: ${text.slice(0, 240)}`);
      }

      let data: {
        choices?: Array<{ message?: { content?: string } }>;
        error?: { message?: string };
      };
      try {
        data = JSON.parse(text);
      } catch {
        throw new Error(`LLM 接口返回非 JSON 响应: ${text.slice(0, 200)}`);
      }

      if (data.error?.message) {
        throw new Error(data.error.message);
      }

      const content = data.choices?.[0]?.message?.content;
      if (typeof content !== 'string' || !content.trim()) {
        throw new Error('LLM 返回内容为空');
      }
      return content;
    } catch (err) {
      lastErr = err instanceof Error ? err : new Error(String(err));
      if (lastErr.name === 'AbortError') {
        lastErr = new Error('LLM 请求超时（45s）');
      }
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastErr ?? new Error('LLM 调用失败');
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Call LLM with up to 2 network/API retries (3 attempts total) and 1 structured format-repair retry on JSON parse failure.
 */
export async function analyzeSqlWithLlm(params: {
  model: ModelConfigInternal;
  dialect: DbDialect;
  fileName: string;
  statementIndex: number;
  sql: string;
  truncated: boolean;
  parseError: string | null;
}): Promise<LlmRawFinding[]> {
  const systemPrompt = buildSystemPrompt(params.dialect);
  const userPrompt = buildUserPrompt(params);

  let rawContent = '';
  let callError: Error | null = null;

  // Retry 2 times on call failure (3 total attempts)
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      rawContent = await callOpenAiCompatibleOnce(params.model, [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ]);
      callError = null;
      break;
    } catch (err) {
      callError = err instanceof Error ? err : new Error(String(err));
      if (attempt < 2) {
        await sleep(500 * (attempt + 1));
      }
    }
  }

  if (callError) {
    throw callError;
  }

  // Parse JSON; on parse failure, perform 1 structured retry
  try {
    return parseLlmJsonResponse(rawContent);
  } catch (parseErr) {
    const repairContent = await callOpenAiCompatibleOnce(params.model, [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
      { role: 'assistant', content: rawContent },
      {
        role: 'user',
        content: `你的上一次输出无法按 JSON 格式解析（${
          parseErr instanceof Error ? parseErr.message : '格式错误'
        }）。请严格只输出符合 schema 的纯 JSON 对象 {"findings": [...]}，不要包含任何 Markdown 代码块或前后缀说明文字。`,
      },
    ]);
    return parseLlmJsonResponse(repairContent);
  }
}
