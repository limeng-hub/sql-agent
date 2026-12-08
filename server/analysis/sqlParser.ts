import type { DbDialect } from '../modules/sqlSplitter.ts';
import { BUILTIN_RULE_MAP, type FindingSeverity, type RuleCode } from './rulesCatalog.ts';

export interface SqlToken {
  type: 'word' | 'string' | 'ident' | 'number' | 'operator' | 'punct' | 'param';
  value: string;
  upper: string;
  start: number;
  end: number;
}

export interface RuleFinding {
  id: string;
  ruleCode: RuleCode | '';
  title: string;
  severity: FindingSeverity;
  source: 'rule' | 'llm' | 'rule+llm';
  statementIndex: number;
  snippet: string;
  description: string;
  suggestion: string;
}

export interface ParseResult {
  ok: boolean;
  error?: string;
  tokens: SqlToken[];
  hasDynamicConcat: boolean;
}

const VALID_START_KEYWORDS = new Set([
  'SELECT',
  'WITH',
  'INSERT',
  'UPDATE',
  'DELETE',
  'REPLACE',
  'MERGE',
  'CREATE',
  'ALTER',
  'DROP',
  'TRUNCATE',
  'RENAME',
  'EXPLAIN',
  'ANALYZE',
  'SHOW',
  'DESCRIBE',
  'DESC',
  'USE',
  'SET',
  'BEGIN',
  'START',
  'COMMIT',
  'ROLLBACK',
  'SAVEPOINT',
  'DO',
  'CALL',
  'EXECUTE',
  'PREPARE',
  'DEALLOCATE',
  'GRANT',
  'REVOKE',
  'LOCK',
  'UNLOCK',
  'VACUUM',
  'COMMENT',
  'VALUES',
]);

const AGGREGATE_OR_SAFE_FUNCS = new Set([
  'COUNT',
  'SUM',
  'AVG',
  'MIN',
  'MAX',
  'EXISTS',
  'NOT',
  'IN',
  'ANY',
  'ALL',
  'SOME',
  'COALESCE',
]);

const SQL_NON_FUNC_KEYWORDS = new Set([
  'WHERE',
  'AND',
  'OR',
  'ON',
  'IN',
  'NOT',
  'EXISTS',
  'VALUES',
  'SET',
  'INTO',
  'FROM',
  'JOIN',
  'USING',
  'CASE',
  'WHEN',
  'THEN',
  'ELSE',
  'END',
  'AS',
  'ANY',
  'ALL',
  'SOME',
  'BETWEEN',
  'LIKE',
  'ILIKE',
]);

function readDollarTag(sql: string, pos: number): string | null {
  if (sql[pos] !== '$') return null;
  let i = pos + 1;
  if (i < sql.length && sql[i] === '$') return '$$';
  if (i < sql.length && /[a-zA-Z_]/.test(sql[i])) {
    i++;
    while (i < sql.length && /[a-zA-Z0-9_]/.test(sql[i])) i++;
    if (i < sql.length && sql[i] === '$') {
      return sql.slice(pos, i + 1);
    }
  }
  return null;
}

function detectDynamicSqlConcat(sql: string): boolean {
  // Pattern 1: "SELECT ... " + var + "..." or 'SELECT ... ' + var
  if (
    /["'`][^"'`\n]*(?:SELECT|INSERT|UPDATE|DELETE|WHERE|FROM|AND|OR)[^"'`\n]*["'`]\s*(?:\+|\|\||\.)\s*[a-zA-Z_$][a-zA-Z0-9_$.()]*/i.test(
      sql
    )
  ) {
    return true;
  }
  // Pattern 2: var + " ... " inside SQL construction
  if (
    /[a-zA-Z_$][a-zA-Z0-9_$.()]*\s*(?:\+|\|\|)\s*["'`][^"'`\n]*(?:WHERE|AND|OR|FROM|=|LIKE|')/i.test(
      sql
    )
  ) {
    return true;
  }
  // Pattern 3: Template interpolation ${var} or #{...} vs ${...} (MyBatis ${var}) or JS `${var}`
  if (/\$\{[a-zA-Z_][a-zA-Z0-9_.]*\}/.test(sql)) {
    return true;
  }
  // Pattern 4: PL/pgSQL EXECUTE '...' || var or MySQL CONCAT('SELECT...', var)
  if (/\bEXECUTE\b[\s\S]*?(?:\|\||\bFORMAT\s*\()/i.test(sql)) {
    return true;
  }
  if (/\bCONCAT\s*\(\s*['"][^'"]*(?:SELECT|UPDATE|DELETE|INSERT|WHERE)\b/i.test(sql)) {
    return true;
  }
  return false;
}

export function tokenizeSql(sql: string, dialect: DbDialect): ParseResult {
  const tokens: SqlToken[] = [];
  const hasDynamicConcat = detectDynamicSqlConcat(sql);
  const n = sql.length;
  let i = 0;
  let parenDepth = 0;

  while (i < n) {
    const ch = sql[i];

    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    // Comments
    if (ch === '-' && sql[i + 1] === '-') {
      i += 2;
      while (i < n && sql[i] !== '\n') i++;
      continue;
    }
    if (dialect === 'MySQL' && ch === '#') {
      i++;
      while (i < n && sql[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && sql[i + 1] === '*') {
      i += 2;
      let closed = false;
      while (i < n) {
        if (sql[i] === '*' && sql[i + 1] === '/') {
          i += 2;
          closed = true;
          break;
        }
        i++;
      }
      if (!closed) {
        return { ok: false, error: '未闭合的块注释 /* ... */', tokens, hasDynamicConcat };
      }
      continue;
    }

    // Single-quoted string
    if (ch === "'") {
      const start = i;
      i++;
      let closed = false;
      while (i < n) {
        if (dialect === 'MySQL' && sql[i] === '\\') {
          i += 2;
          continue;
        }
        if (sql[i] === "'") {
          if (sql[i + 1] === "'") {
            i += 2;
            continue;
          }
          i++;
          closed = true;
          break;
        }
        i++;
      }
      if (!closed) {
        return { ok: false, error: '未闭合的单引号字符串字面量', tokens, hasDynamicConcat };
      }
      const value = sql.slice(start, i);
      tokens.push({ type: 'string', value, upper: value.toUpperCase(), start, end: i });
      continue;
    }

    // Double-quoted identifier / string
    if (ch === '"') {
      const start = i;
      i++;
      let closed = false;
      while (i < n) {
        if (dialect === 'MySQL' && sql[i] === '\\') {
          i += 2;
          continue;
        }
        if (sql[i] === '"') {
          if (sql[i + 1] === '"') {
            i += 2;
            continue;
          }
          i++;
          closed = true;
          break;
        }
        i++;
      }
      if (!closed) {
        return { ok: false, error: '未闭合的双引号标识符或字符串', tokens, hasDynamicConcat };
      }
      const value = sql.slice(start, i);
      tokens.push({
        type: hasDynamicConcat ? 'string' : 'ident',
        value,
        upper: value.toUpperCase(),
        start,
        end: i,
      });
      continue;
    }

    // Backtick identifier
    if (ch === '`') {
      if (dialect === 'PostgreSQL') {
        return {
          ok: false,
          error: 'PostgreSQL 方言不支持反引号 (`) 标识符语法',
          tokens,
          hasDynamicConcat,
        };
      }
      const start = i;
      i++;
      let closed = false;
      while (i < n) {
        if (sql[i] === '`') {
          if (sql[i + 1] === '`') {
            i += 2;
            continue;
          }
          i++;
          closed = true;
          break;
        }
        i++;
      }
      if (!closed) {
        return { ok: false, error: '未闭合的反引号标识符', tokens, hasDynamicConcat };
      }
      const value = sql.slice(start, i);
      tokens.push({ type: 'ident', value, upper: value.toUpperCase(), start, end: i });
      continue;
    }

    // PostgreSQL dollar quote or positional param ($1)
    if (ch === '$') {
      if (dialect === 'PostgreSQL') {
        const tag = readDollarTag(sql, i);
        if (tag) {
          const start = i;
          const closeIdx = sql.indexOf(tag, i + tag.length);
          if (closeIdx === -1) {
            return { ok: false, error: `未闭合的 PostgreSQL 美元引号 ${tag}`, tokens, hasDynamicConcat };
          }
          i = closeIdx + tag.length;
          const value = sql.slice(start, i);
          tokens.push({ type: 'string', value, upper: value.toUpperCase(), start, end: i });
          continue;
        }
        if (/[0-9]/.test(sql[i + 1] ?? '')) {
          const start = i;
          i++;
          while (i < n && /[0-9]/.test(sql[i])) i++;
          const value = sql.slice(start, i);
          tokens.push({ type: 'param', value, upper: value, start, end: i });
          continue;
        }
      } else if (/[0-9]/.test(sql[i + 1] ?? '')) {
        return {
          ok: false,
          error: 'MySQL 方言不支持 PostgreSQL $n 参数占位符语法',
          tokens,
          hasDynamicConcat,
        };
      }
    }

    // Parameter placeholder ? or :name
    if (ch === '?' || (ch === ':' && /[a-zA-Z_]/.test(sql[i + 1] ?? ''))) {
      const start = i;
      i++;
      if (ch === ':') {
        while (i < n && /[a-zA-Z0-9_]/.test(sql[i])) i++;
      }
      const value = sql.slice(start, i);
      tokens.push({ type: 'param', value, upper: value.toUpperCase(), start, end: i });
      continue;
    }

    // Numbers
    if (/[0-9]/.test(ch)) {
      const start = i;
      i++;
      while (i < n && /[0-9.]/.test(sql[i])) i++;
      const value = sql.slice(start, i);
      tokens.push({ type: 'number', value, upper: value, start, end: i });
      continue;
    }

    // Words / keywords / identifiers
    if (/[a-zA-Z_@]/.test(ch)) {
      const start = i;
      i++;
      while (i < n && /[a-zA-Z0-9_$]/.test(sql[i])) i++;
      const value = sql.slice(start, i);
      tokens.push({ type: 'word', value, upper: value.toUpperCase(), start, end: i });
      continue;
    }

    // Multi-char operators
    const two = sql.slice(i, i + 2);
    if (['<>', '!=', '<=', '>=', '||', '::', '->', '->>'].includes(two)) {
      if (two === '::' && dialect === 'MySQL') {
        return {
          ok: false,
          error: 'MySQL 方言不支持 PostgreSQL :: 类型转换语法',
          tokens,
          hasDynamicConcat,
        };
      }
      tokens.push({ type: 'operator', value: two, upper: two, start: i, end: i + 2 });
      i += 2;
      continue;
    }

    if (ch === '(') {
      parenDepth++;
      tokens.push({ type: 'punct', value: ch, upper: ch, start: i, end: i + 1 });
      i++;
      continue;
    }
    if (ch === ')') {
      parenDepth--;
      if (parenDepth < 0) {
        return { ok: false, error: '多余的右括号 )', tokens, hasDynamicConcat };
      }
      tokens.push({ type: 'punct', value: ch, upper: ch, start: i, end: i + 1 });
      i++;
      continue;
    }
    if (ch === ',' || ch === ';' || ch === '.') {
      tokens.push({ type: 'punct', value: ch, upper: ch, start: i, end: i + 1 });
      i++;
      continue;
    }
    if ('=<>+-*/%&|^~!'.includes(ch)) {
      tokens.push({ type: 'operator', value: ch, upper: ch, start: i, end: i + 1 });
      i++;
      continue;
    }

    // Unknown/invalid character outside strings/comments (allow {} only if dynamic interpolation)
    if ((ch === '{' || ch === '}') && hasDynamicConcat) {
      tokens.push({ type: 'punct', value: ch, upper: ch, start: i, end: i + 1 });
      i++;
      continue;
    }

    return {
      ok: false,
      error: `存在无法识别的非法字符 "${ch}"`,
      tokens,
      hasDynamicConcat,
    };
  }

  if (parenDepth !== 0) {
    return { ok: false, error: '括号未闭合，缺少右括号 )', tokens, hasDynamicConcat };
  }

  if (tokens.length === 0) {
    return { ok: false, error: '空语句或仅包含注释', tokens, hasDynamicConcat };
  }

  // If it's a dynamic SQL string concatenation snippet (like "SELECT * FROM users WHERE name = '" + userName + "'"),
  // treat as parseable for S01 security rule inspection.
  if (hasDynamicConcat) {
    return { ok: true, tokens, hasDynamicConcat };
  }

  const first = tokens[0];
  const startsWithParenSelect =
    first.value === '(' && tokens.some((t) => t.upper === 'SELECT');
  if (!startsWithParenSelect && !VALID_START_KEYWORDS.has(first.upper)) {
    return {
      ok: false,
      error: `不支持或非法的 SQL 起始关键字 "${first.value}"`,
      tokens,
      hasDynamicConcat,
    };
  }

  // Dialect-specific structural checks
  const syntaxErr = validateStatementStructure(tokens, dialect);
  if (syntaxErr) {
    return { ok: false, error: syntaxErr, tokens, hasDynamicConcat };
  }

  return { ok: true, tokens, hasDynamicConcat };
}

function validateStatementStructure(tokens: SqlToken[], dialect: DbDialect): string | null {
  const nonSemi = tokens.filter((t) => t.value !== ';');
  if (nonSemi.length === 0) return '空语句';

  const head = nonSemi[0].upper;

  if (head === 'SELECT') {
    const fromIdx = findTopLevelKeyword(nonSemi, 'FROM');
    if (fromIdx === 1) {
      return 'SELECT 语句缺少查询列表达式';
    }
    if (fromIdx !== -1 && fromIdx === nonSemi.length - 1) {
      return 'FROM 子句后缺少表名';
    }
    const whereIdx = findTopLevelKeyword(nonSemi, 'WHERE');
    if (whereIdx !== -1 && whereIdx === nonSemi.length - 1) {
      return 'WHERE 子句后缺少条件表达式';
    }
  }

  if (head === 'UPDATE') {
    const setIdx = findTopLevelKeyword(nonSemi, 'SET');
    if (setIdx === -1 || setIdx <= 1 || setIdx === nonSemi.length - 1) {
      return 'UPDATE 语句语法不完整，缺少表名或 SET 赋值子句';
    }
  }

  if (head === 'DELETE') {
    const fromIdx = findTopLevelKeyword(nonSemi, 'FROM');
    if (fromIdx === -1 || fromIdx === nonSemi.length - 1) {
      return 'DELETE 语句缺少 FROM 目标表';
    }
  }

  if (head === 'DROP' || head === 'TRUNCATE') {
    if (nonSemi.length < 2) {
      return `${head} 语句缺少目标对象`;
    }
  }

  // Dialect-specific LIMIT offset, count check (invalid in PostgreSQL)
  if (dialect === 'PostgreSQL') {
    for (let i = 0; i < nonSemi.length; i++) {
      if (nonSemi[i].upper === 'ILIKE') continue;
      if (nonSemi[i].upper === 'LIMIT') {
        const t1 = nonSemi[i + 1];
        const t2 = nonSemi[i + 2];
        const t3 = nonSemi[i + 3];
        if (t1 && t2?.value === ',' && t3) {
          return 'PostgreSQL 方言不支持 LIMIT offset, count 逗号语法，请使用 LIMIT count OFFSET offset';
        }
      }
    }
  } else if (dialect === 'MySQL') {
    for (const tok of nonSemi) {
      if (tok.upper === 'ILIKE') {
        return 'MySQL 方言不支持 PostgreSQL ILIKE 关键字';
      }
    }
  }

  return null;
}

function findTopLevelKeyword(tokens: SqlToken[], keyword: string): number {
  let depth = 0;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.value === '(') depth++;
    else if (t.value === ')') depth--;
    else if (depth === 0 && t.type === 'word' && t.upper === keyword) {
      return i;
    }
  }
  return -1;
}

function makeFinding(
  code: RuleCode,
  statementIndex: number,
  snippet: string,
  description: string,
  suggestionOverride?: string
): RuleFinding {
  const def = BUILTIN_RULE_MAP.get(code)!;
  return {
    id: `${code}-${statementIndex}-${Math.random().toString(36).slice(2, 7)}`,
    ruleCode: code,
    title: def.title,
    severity: def.severity,
    source: 'rule',
    statementIndex,
    snippet: snippet.slice(0, 200),
    description,
    suggestion: suggestionOverride ?? def.defaultSuggestion,
  };
}

/**
 * Analyze a single SQL statement with dialect-aware static rules (P01-P05, S01-S02).
 */
export function runStaticRules(
  sql: string,
  dialect: DbDialect,
  statementIndex: number
): { parseError: string | null; findings: RuleFinding[] } {
  const parsed = tokenizeSql(sql, dialect);
  if (!parsed.ok) {
    return { parseError: parsed.error ?? 'SQL 语法解析失败', findings: [] };
  }

  const findings: RuleFinding[] = [];
  const addedCodes = new Set<RuleCode>();
  const addOnce = (
    code: RuleCode,
    snippet: string,
    description: string,
    suggestion?: string
  ) => {
    if (addedCodes.has(code)) return;
    addedCodes.add(code);
    findings.push(makeFinding(code, statementIndex, snippet, description, suggestion));
  };

  // S01: SQL Injection risk (string concatenation / dynamic SQL construction)
  if (parsed.hasDynamicConcat) {
    addOnce(
      'S01',
      sql.trim(),
      '检测到 SQL 语句存在变量字符串拼接或动态插值构造，存在 SQL 注入风险。'
    );
    // If the entire snippet is a concatenated JS/Java string literal, skip structural SELECT/UPDATE checks unless parseable
    if (/^["'`]/.test(sql.trim())) {
      return { parseError: null, findings };
    }
  }

  const tokens = parsed.tokens.filter((t) => t.value !== ';');
  if (tokens.length === 0) return { parseError: null, findings };

  // Also detect procedure/function dynamic EXECUTE inside routine body
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].upper === 'PREPARE' || tokens[i].upper === 'EXECUTE') {
      const windowSql = sql.slice(tokens[i].start, Math.min(sql.length, tokens[i].start + 160));
      if (/\|\||\bCONCAT\s*\(/i.test(windowSql)) {
        addOnce(
          'S01',
          windowSql,
          '检测到存储过程/函数内使用字符串拼接构造动态 SQL 并执行，存在 SQL 注入风险。'
        );
      }
    }
  }

  // Split multi-substatement awareness by scanning top-level clauses
  const head = tokens[0].upper;

  // P01: SELECT * usage (excluding COUNT(*))
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].upper === 'SELECT') {
      // Scan projection until top-level FROM / INTO / ; at current paren depth
      let depth = 0;
      for (let j = i + 1; j < tokens.length; j++) {
        const tj = tokens[j];
        if (tj.value === '(') depth++;
        else if (tj.value === ')') {
          if (depth === 0) break;
          depth--;
        } else if (depth === 0 && (tj.upper === 'FROM' || tj.upper === 'UNION' || tj.upper === 'INTERSECT' || tj.upper === 'EXCEPT')) {
          break;
        }
        if (tj.value === '*') {
          const prev = tokens[j - 1];
          // Exclude COUNT(*) and multiplication (expr * expr)
          const isCountStar = prev?.value === '(' && tokens[j - 2]?.upper === 'COUNT';
          const isWildcard =
            !prev ||
            prev.upper === 'SELECT' ||
            prev.upper === 'DISTINCT' ||
            prev.value === ',' ||
            prev.value === '.';
          if (!isCountStar && isWildcard) {
            const snippet = sql.slice(tokens[i].start, Math.min(sql.length, tj.end + 40));
            addOnce('P01', snippet, '使用 SELECT *，未明确列清单，可能带来多余回表与网络传输开销。');
            break;
          }
        }
      }
    }
  }

  // P02 & S02: Missing WHERE on SELECT / UPDATE / DELETE, and DROP / TRUNCATE
  if (head === 'SELECT') {
    const fromIdx = findTopLevelKeyword(tokens, 'FROM');
    const whereIdx = findTopLevelKeyword(tokens, 'WHERE');
    const limitIdx = findTopLevelKeyword(tokens, 'LIMIT');
    if (fromIdx !== -1 && whereIdx === -1) {
      // Allow SELECT ... FROM table LIMIT 1? Still warn unless LIMIT is absent or huge, wait: spec says SELECT/UPDATE/DELETE缺少WHERE过滤条件
      const hasFromTable = fromIdx + 1 < tokens.length && tokens[fromIdx + 1].value !== '(';
      if (hasFromTable || limitIdx === -1) {
        addOnce(
          'P02',
          sql.trim(),
          'SELECT 查询缺少 WHERE 过滤条件，存在全表扫描风险。'
        );
      }
    }
  }

  if (head === 'UPDATE' || head === 'DELETE') {
    const whereIdx = findTopLevelKeyword(tokens, 'WHERE');
    if (whereIdx === -1) {
      addOnce(
        'P02',
        sql.trim(),
        `${head} 语句缺少 WHERE 过滤条件，将扫描并修改整张表。`
      );
      addOnce(
        'S02',
        sql.trim(),
        `检测到无 WHERE 条件的 ${head} 高危操作，可能导致全表数据被误更新或清空。`
      );
    }
  }

  // Inside routine bodies, also check nested UPDATE/DELETE without WHERE and DROP/TRUNCATE
  if (head === 'CREATE' || head === 'DO' || head === 'BEGIN') {
    for (let i = 0; i < tokens.length; i++) {
      const u = tokens[i].upper;
      if (u === 'UPDATE' || u === 'DELETE') {
        // Scan until ';' or END
        let hasWhere = false;
        let endIdx = i + 1;
        while (endIdx < tokens.length && tokens[endIdx].value !== ';') {
          if (tokens[endIdx].upper === 'WHERE') hasWhere = true;
          endIdx++;
        }
        if (!hasWhere) {
          const snippet = sql.slice(tokens[i].start, tokens[Math.min(endIdx, tokens.length - 1)].end);
          addOnce('P02', snippet, `过程体内的 ${u} 语句缺少 WHERE 过滤条件，存在全表扫描风险。`);
          addOnce('S02', snippet, `过程体内存在无 WHERE 条件的 ${u} 高危操作。`);
        }
      }
    }
  }

  if (head === 'DROP' || head === 'TRUNCATE') {
    addOnce(
      'S02',
      sql.trim(),
      `检测到 ${head} 高危 DDL/数据清理操作，执行后可能造成不可逆的数据或对象丢失。`
    );
  } else {
    for (let i = 1; i < tokens.length; i++) {
      if (tokens[i].upper === 'DROP' || tokens[i].upper === 'TRUNCATE') {
        // Ignore ALTER TABLE ... DROP COLUMN? Spec says DROP/TRUNCATE 等高危 DDL; ALTER DROP COLUMN is also destructive!
        const snippet = sql.slice(tokens[i].start, Math.min(sql.length, tokens[i].start + 120));
        addOnce('S02', snippet, `检测到 ${tokens[i].upper} 高危 DDL 操作，需要保护与复核流程。`);
        break;
      }
    }
  }

  // P03: Index-invalidation patterns (function on column, implicit/explicit cast or arithmetic on column in WHERE/ON, leading % LIKE/ILIKE)
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.upper === 'WHERE' || t.upper === 'ON') {
      // Scan predicate tokens until GROUP / ORDER / HAVING / LIMIT / UNION / ;
      let j = i + 1;
      while (j < tokens.length) {
        const tj = tokens[j];
        if (
          tj.upper === 'GROUP' ||
          tj.upper === 'ORDER' ||
          tj.upper === 'HAVING' ||
          tj.upper === 'LIMIT' ||
          tj.upper === 'UNION' ||
          tj.upper === 'SET' ||
          tj.upper === 'RETURNING'
        ) {
          break;
        }

        // 1) Leading % or _ in LIKE / ILIKE
        if (tj.upper === 'LIKE' || tj.upper === 'ILIKE') {
          const next = tokens[j + 1];
          if (next && next.type === 'string') {
            const inner = next.value.slice(1, -1);
            if (inner.startsWith('%') || inner.startsWith('_')) {
              const snippet = sql.slice(Math.max(0, tokens[j - 1]?.start ?? tj.start), next.end);
              addOnce(
                'P03',
                snippet,
                `检测到前置通配符的 ${tj.upper} 模式（${next.value}），会导致 B-Tree 索引失效。`
              );
            }
          }
        }

        // 2) Function call applied to a column on left side of comparison (e.g. DATE(create_time) = '2026-01-01')
        if (
          tj.type === 'word' &&
          !SQL_NON_FUNC_KEYWORDS.has(tj.upper) &&
          !AGGREGATE_OR_SAFE_FUNCS.has(tj.upper) &&
          tokens[j + 1]?.value === '('
        ) {
          // Find matching ')'
          let depth = 1;
          let k = j + 2;
          let hasIdentArg = false;
          while (k < tokens.length && depth > 0) {
            if (tokens[k].value === '(') depth++;
            else if (tokens[k].value === ')') depth--;
            else if (tokens[k].type === 'word' || tokens[k].type === 'ident') {
              hasIdentArg = true;
            }
            k++;
          }
          const afterParen = tokens[k];
          if (
            depth === 0 &&
            hasIdentArg &&
            afterParen &&
            (['=', '!=', '<>', '<', '>', '<=', '>='].includes(afterParen.value) ||
              afterParen.upper === 'IN' ||
              afterParen.upper === 'BETWEEN' ||
              afterParen.upper === 'LIKE' ||
              afterParen.upper === 'ILIKE')
          ) {
            const snippet = sql.slice(tj.start, Math.min(sql.length, afterParen.end + 25));
            addOnce(
              'P03',
              snippet,
              `在过滤条件中对索引列使用了函数 ${tj.value}(...)，会导致索引失效。`
            );
          }
        }

        // 3) PostgreSQL column::type cast or arithmetic on column in predicate (e.g. col + 1 = 5, col::text = '1')
        if (
          (tj.type === 'word' || tj.type === 'ident') &&
          tokens[j + 1]?.value === '::'
        ) {
          const snippet = sql.slice(tj.start, Math.min(sql.length, tokens[j + 1].end + 25));
          addOnce(
            'P03',
            snippet,
            `在过滤条件中对列执行了隐式/显式类型转换（::），可能导致无法使用索引。`
          );
        }

        if (
          (tj.type === 'word' || tj.type === 'ident') &&
          ['+', '-', '*', '/'].includes(tokens[j + 1]?.value ?? '') &&
          tokens[j + 2] &&
          ['=', '!=', '<>', '<', '>', '<=', '>='].includes(tokens[j + 3]?.value ?? '')
        ) {
          const snippet = sql.slice(tj.start, Math.min(sql.length, tokens[j + 3].end + 15));
          addOnce(
            'P03',
            snippet,
            `在过滤条件中对列执行了算术运算，会导致索引失效。`
          );
        }

        j++;
      }
    }
  }

  // P04: JOIN missing ON / USING condition (or CROSS JOIN / comma join without WHERE)
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].upper === 'JOIN') {
      const prev = tokens[i - 1]?.upper ?? '';
      if (prev === 'NATURAL') continue;

      if (prev === 'CROSS') {
        const snippet = sql.slice(tokens[Math.max(0, i - 1)].start, Math.min(sql.length, tokens[i].end + 40));
        addOnce('P04', snippet, '使用 CROSS JOIN 产生笛卡尔积，请确认并补充关联过滤条件。');
        continue;
      }

      // Scan forward at same paren depth until next JOIN, WHERE, GROUP, ORDER, HAVING, LIMIT, UNION, SET, ;
      let hasOnOrUsing = false;
      let depth = 0;
      let k = i + 1;
      while (k < tokens.length) {
        const tk = tokens[k];
        if (tk.value === '(') depth++;
        else if (tk.value === ')') {
          if (depth === 0) break;
          depth--;
        } else if (depth === 0) {
          if (tk.upper === 'ON' || tk.upper === 'USING') {
            hasOnOrUsing = true;
            break;
          }
          if (
            tk.upper === 'JOIN' ||
            tk.upper === 'WHERE' ||
            tk.upper === 'GROUP' ||
            tk.upper === 'ORDER' ||
            tk.upper === 'HAVING' ||
            tk.upper === 'LIMIT' ||
            tk.upper === 'UNION' ||
            tk.upper === 'SET'
          ) {
            break;
          }
        }
        k++;
      }
      if (!hasOnOrUsing) {
        const snippet = sql.slice(tokens[Math.max(0, i - 2)].start, tokens[Math.min(k - 1, tokens.length - 1)].end);
        addOnce('P04', snippet, '多表 JOIN 缺少 ON 或 USING 关联条件，可能引发笛卡尔积爆炸。');
      }
    }
  }

  // Also check comma join in FROM t1, t2 without WHERE
  const fromIdx = findTopLevelKeyword(tokens, 'FROM');
  if (fromIdx !== -1 && findTopLevelKeyword(tokens, 'WHERE') === -1) {
    let depth = 0;
    let commaCount = 0;
    for (let i = fromIdx + 1; i < tokens.length; i++) {
      const t = tokens[i];
      if (t.value === '(') depth++;
      else if (t.value === ')') {
        if (depth === 0) break;
        depth--;
      } else if (depth === 0) {
        if (
          t.upper === 'JOIN' ||
          t.upper === 'GROUP' ||
          t.upper === 'ORDER' ||
          t.upper === 'HAVING' ||
          t.upper === 'LIMIT' ||
          t.upper === 'UNION'
        ) {
          break;
        }
        if (t.value === ',') commaCount++;
      }
    }
    if (commaCount > 0) {
      addOnce(
        'P04',
        sql.slice(tokens[fromIdx].start, Math.min(sql.length, tokens[fromIdx].start + 120)),
        'FROM 子句存在逗号隐式多表关联且缺少 WHERE 关联条件，可能导致笛卡尔积。'
      );
    }
  }

  // P05: Deep pagination (large OFFSET >= 1000, either OFFSET N or MySQL LIMIT N, M)
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.upper === 'OFFSET') {
      const next = tokens[i + 1];
      if (next && next.type === 'number' && Number(next.value) >= 1000) {
        const snippet = sql.slice(t.start, next.end);
        addOnce('P05', snippet, `检测到深分页 OFFSET ${next.value}，大数据量下会导致大量扫描与丢弃。`);
      }
    }
    if (dialect === 'MySQL' && t.upper === 'LIMIT') {
      const n1 = tokens[i + 1];
      const comma = tokens[i + 2];
      const n2 = tokens[i + 3];
      if (n1?.type === 'number' && comma?.value === ',' && n2?.type === 'number') {
        const offset = Number(n1.value);
        if (offset >= 1000) {
          const snippet = sql.slice(t.start, n2.end);
          addOnce(
            'P05',
            snippet,
            `检测到 MySQL 深分页 LIMIT ${n1.value}, ${n2.value}（偏移量 ${offset}），会造成性能显著下降。`
          );
        }
      }
    }
  }

  return { parseError: null, findings };
}
