import type { DbDialect } from '../../modules/sqlSplitter.ts';
import type { SqlToken } from '../sqlParser.ts';
import type { AnalyzeSummary, AstContext, ClauseInfo, ColumnRef, CteInfo, JoinInfo } from './rules/types.ts';

/** Find top-level keyword index from tokens (depth-aware) */
function findTopLevelKeyword(tokens: SqlToken[], keyword: string, fromIdx = 0): number {
  let depth = 0;
  for (let i = fromIdx; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.value === '(') depth++;
    else if (t.value === ')') depth--;
    else if (depth === 0 && t.type === 'word' && t.upper === keyword) return i;
  }
  return -1;
}

/** Get token range text from original SQL */
function rangeText(sql: string, tokens: SqlToken[], startIdx: number, endIdx: number): string {
  const s = tokens[startIdx]?.start ?? 0;
  const e = tokens[endIdx]?.end ?? sql.length;
  return sql.slice(s, e);
}

/** Scan column references from a range of tokens */
function scanColumnRefs(tokens: SqlToken[], startIdx: number, endIdx: number): ColumnRef[] {
  const refs: ColumnRef[] = [];
  let i = startIdx;
  let depth = 0;
  while (i <= endIdx && i < tokens.length) {
    const t = tokens[i];
    if (t.value === '(') { depth++; i++; continue; }
    if (t.value === ')') { depth--; i++; continue; }

    if (t.value === '*') {
      const prev = tokens[i - 1];
      const isCountStar = prev?.value === '(' && tokens[i - 2]?.upper === 'COUNT';
      if (!isCountStar) {
        refs.push({ name: '*', isWildcard: true, inFunction: false });
      }
      i++;
      continue;
    }

    // Check for ident.word pattern (table.column)
    if ((t.type === 'word' || t.type === 'ident')) {
      // Skip SQL keywords
      const kw = t.upper;
      const isKeyword = ['SELECT', 'FROM', 'WHERE', 'AND', 'OR', 'ON', 'IN', 'NOT',
        'EXISTS', 'VALUES', 'SET', 'INTO', 'JOIN', 'USING', 'CASE', 'WHEN', 'THEN',
        'ELSE', 'END', 'AS', 'ANY', 'ALL', 'SOME', 'BETWEEN', 'LIKE', 'ILIKE',
        'GROUP', 'ORDER', 'HAVING', 'LIMIT', 'UNION', 'INTERSECT', 'EXCEPT',
        'WITH', 'RETURNING', 'LEFT', 'RIGHT', 'INNER', 'OUTER', 'CROSS', 'NATURAL',
        'FULL', 'ASC', 'DESC', 'NULLS', 'NULL', 'TRUE', 'FALSE', 'IS', 'DISTINCT',
        'FOR', 'UPDATE', 'SHARE', 'DUPLICATE', 'KEY', 'ON', 'INSERT', 'UPDATE',
        'DELETE', 'REPLACE', 'OFFSET', 'FETCH', 'NEXT', 'ROWS', 'ONLY',
      ].includes(kw);
      if (!isKeyword) {
        // Check if this identifier is inside a function call (word(...))
        let inFunc = false;
        if (tokens[i + 1]?.value === '(') {
          // This is a function name, skip
          i++;
          continue;
        }
        // Check if preceded by a function name
        for (let j = i - 1; j >= startIdx && j >= 0; j--) {
          if (tokens[j].value === '(' && tokens[j - 1]?.type === 'word') {
            const fnName = tokens[j - 1].upper;
            if (!['COUNT', 'SUM', 'AVG', 'MIN', 'MAX', 'EXISTS', 'NOT',
              'IN', 'ANY', 'ALL', 'SOME', 'COALESCE'].includes(fnName) &&
              !['WHERE', 'AND', 'OR', 'ON', 'HAVING'].includes(fnName)) {
              inFunc = true;
            }
            break;
          }
          if (tokens[j].value === ')') { j = startIdx; break; } // bail
          if (tokens[j].upper === 'SELECT' || tokens[j].upper === 'FROM' ||
            tokens[j].upper === 'WHERE' || tokens[j].upper === 'AND' ||
            tokens[j].upper === 'OR' || tokens[j].upper === 'ON') break;
        }

        refs.push({
          name: t.value,
          table: tokens[i - 1]?.value === '.' ? tokens[i - 2]?.value : undefined,
          isWildcard: false,
          inFunction: inFunc,
        });
      }
    }

    i++;
  }
  return refs;
}

/** Build AstContext from tokens */
export function buildAstContext(
  sql: string,
  dialect: DbDialect,
  tokens: SqlToken[]
): AstContext {
  const nonSemi = tokens.filter((t) => t.value !== ';');
  if (nonSemi.length === 0) {
    return {
      sql,
      dialect,
      tokens,
      clauses: { joins: [], ctes: [], unionQueries: [] },
      tableAliases: new Map(),
      columnReferences: [],
      statementType: '',
    };
  }

  const head = nonSemi[0]?.upper ?? '';
  const clauses: AstContext['clauses'] = {
    joins: [],
    ctes: [],
    unionQueries: [],
  };
  const tableAliases = new Map<string, string>();
  let columnReferences: ColumnRef[] = [];

  // Identify main clause boundaries
  const selectIdx = findTopLevelKeyword(nonSemi, 'SELECT');
  const fromIdx = findTopLevelKeyword(nonSemi, 'FROM');
  const whereIdx = findTopLevelKeyword(nonSemi, 'WHERE');
  const groupByIdx = findTopLevelKeyword(nonSemi, 'GROUP');
  const havingIdx = findTopLevelKeyword(nonSemi, 'HAVING');
  const orderByIdx = findTopLevelKeyword(nonSemi, 'ORDER');
  const limitIdx = findTopLevelKeyword(nonSemi, 'LIMIT');

  // Clause boundaries: each clause spans from its keyword to the start of the next clause keyword
  const clauseKeywords: Array<{ keyword: string; idx: number }> = [];
  if (selectIdx !== -1) clauseKeywords.push({ keyword: 'SELECT', idx: selectIdx });
  if (fromIdx !== -1) clauseKeywords.push({ keyword: 'FROM', idx: fromIdx });
  if (whereIdx !== -1) clauseKeywords.push({ keyword: 'WHERE', idx: whereIdx });
  if (groupByIdx !== -1) clauseKeywords.push({ keyword: 'GROUP', idx: groupByIdx });
  if (havingIdx !== -1) clauseKeywords.push({ keyword: 'HAVING', idx: havingIdx });
  if (orderByIdx !== -1) clauseKeywords.push({ keyword: 'ORDER', idx: orderByIdx });
  if (limitIdx !== -1) clauseKeywords.push({ keyword: 'LIMIT', idx: limitIdx });
  clauseKeywords.sort((a, b) => a.idx - b.idx);

  for (let ci = 0; ci < clauseKeywords.length; ci++) {
    const { keyword, idx: start } = clauseKeywords[ci];
    const next = clauseKeywords[ci + 1];
    const end = next ? next.idx - 1 : nonSemi.length - 1;
    const clause: ClauseInfo = {
      startTokenIdx: start,
      endTokenIdx: end,
      text: rangeText(sql, nonSemi, start, end),
    };

    switch (keyword) {
      case 'SELECT': clauses.select = clause; break;
      case 'FROM': clauses.from = clause; break;
      case 'WHERE': clauses.where = clause; break;
      case 'GROUP': clauses.groupBy = clause; break;
      case 'HAVING': clauses.having = clause; break;
      case 'ORDER': clauses.orderBy = clause; break;
      case 'LIMIT': clauses.limit = clause; break;
    }
  }

  // Extract table references and aliases from FROM clause
  if (clauses.from) {
    const fromStart = clauses.from.startTokenIdx;
    const fromEnd = clauses.from.endTokenIdx;
    // Find tables and comma joins
    let i = fromStart + 1; // skip FROM keyword
    let depth = 0;
    let currentTable = '';
    while (i <= fromEnd && i < nonSemi.length) {
      const t = nonSemi[i];
      if (t.value === '(') { depth++; i++; continue; }
      if (t.value === ')') { depth--; i++; continue; }
      // Stop at JOIN keywords (handled separately)
      if (depth === 0 && ['JOIN', 'INNER', 'LEFT', 'RIGHT', 'CROSS', 'FULL', 'NATURAL'].includes(t.upper)) {
        break;
      }
      if (depth === 0 && (t.type === 'word' || t.type === 'ident')) {
        if (t.upper !== 'AS' && t.value !== ',') {
          currentTable = t.value;
          // Check for alias
          const next1 = nonSemi[i + 1];
          const next2 = nonSemi[i + 2];
          if (next1?.upper === 'AS' && (next2?.type === 'word' || next2?.type === 'ident')) {
            tableAliases.set(next2.value, currentTable);
            i += 3;
            continue;
          }
          if ((next1?.type === 'word' || next1?.type === 'ident') &&
            next1.upper !== 'JOIN' && next1.value !== ',' && next1.upper !== 'ON' &&
            next1.upper !== 'WHERE' && next1.upper !== 'GROUP' && next1.upper !== 'ORDER' &&
            next1.upper !== 'HAVING' && next1.upper !== 'LIMIT') {
            tableAliases.set(next1.value, currentTable);
            i += 2;
            continue;
          }
        }
      }
      if (depth === 0 && t.value === ',') {
        clauses.joins.push({ type: 'comma', table: '' });
      }
      i++;
    }
  }

  // Scan for JOIN clauses
  for (let i = 0; i < nonSemi.length; i++) {
    if (nonSemi[i].upper === 'JOIN') {
      const joinType = nonSemi[i - 1]?.upper ?? 'INNER';
      let tableName = '';
      let alias: string | undefined;
      // Find table name after JOIN
      let j = i + 1;
      while (j < nonSemi.length) {
        const t = nonSemi[j];
        if (t.type === 'word' || t.type === 'ident') {
          tableName = t.value;
          // Check for alias
          const n1 = nonSemi[j + 1];
          const n2 = nonSemi[j + 2];
          if (n1?.upper === 'AS' && (n2?.type === 'word' || n2?.type === 'ident')) {
            alias = n2.value;
            tableAliases.set(n2.value, tableName);
          } else if ((n1?.type === 'word' || n1?.type === 'ident') &&
            n1.upper !== 'ON' && n1.upper !== 'USING' && n1.upper !== 'JOIN') {
            alias = n1.value;
            tableAliases.set(n1.value, tableName);
          }
          break;
        }
        j++;
      }
      clauses.joins.push({
        type: joinType,
        table: tableName,
        alias,
      });
    }
  }

  // Scan column references from SELECT and WHERE clauses
  if (clauses.select) {
    columnReferences.push(...scanColumnRefs(nonSemi, clauses.select.startTokenIdx, clauses.select.endTokenIdx));
  }
  if (clauses.where) {
    columnReferences.push(...scanColumnRefs(nonSemi, clauses.where.startTokenIdx, clauses.where.endTokenIdx));
  }
  if (clauses.orderBy) {
    columnReferences.push(...scanColumnRefs(nonSemi, clauses.orderBy.startTokenIdx, clauses.orderBy.endTokenIdx));
  }
  if (clauses.groupBy) {
    columnReferences.push(...scanColumnRefs(nonSemi, clauses.groupBy.startTokenIdx, clauses.groupBy.endTokenIdx));
  }

  // Scan for CTEs (WITH ... AS (...))
  const withIdx = findTopLevelKeyword(nonSemi, 'WITH');
  if (withIdx !== -1) {
    let i = withIdx + 1;
    while (i < nonSemi.length) {
      const t = nonSemi[i];
      if (t.upper === 'AS' && nonSemi[i + 1]?.value === '(') {
        const cteName = nonSemi[i - 1]?.value ?? '';
        // Find matching closing paren
        let depth = 1;
        let k = i + 2;
        while (k < nonSemi.length && depth > 0) {
          if (nonSemi[k].value === '(') depth++;
          else if (nonSemi[k].value === ')') depth--;
          k++;
        }
        // Build sub-context for CTE query (simplified - just create placeholder)
        const cteTokens = nonSemi.slice(i + 2, k - 1);
        const cteSql = cteTokens.length > 0
          ? sql.slice(cteTokens[0].start, cteTokens[cteTokens.length - 1].end)
          : '';
        clauses.ctes.push({
          name: cteName,
          query: buildAstContext(cteSql, dialect, cteTokens),
        });
        i = k;
        continue;
      }
      if (t.upper === 'SELECT' || t.upper === 'INSERT' || t.upper === 'UPDATE' || t.upper === 'DELETE') break;
      i++;
    }
  }

  // Scan for UNION/INTERSECT/EXCEPT — collect all branches
  for (let i = 0; i < nonSemi.length; i++) {
    if (['UNION', 'INTERSECT', 'EXCEPT'].includes(nonSemi[i].upper)) {
      const nextSelectIdx = findTopLevelKeyword(nonSemi, 'SELECT', i + 1);
      if (nextSelectIdx !== -1) {
        const unionTokens = nonSemi.slice(nextSelectIdx);
        const unionSql = sql.slice(unionTokens[0].start, unionTokens[unionTokens.length - 1].end);
        clauses.unionQueries.push(buildAstContext(unionSql, dialect, unionTokens));
      }
      // Continue scanning for additional UNION branches
    }
  }

  return {
    sql,
    dialect,
    tokens: nonSemi,
    clauses,
    tableAliases,
    columnReferences,
    statementType: head,
  };
}

/** Build zero summary */
export function zeroSummary(): AnalyzeSummary {
  return {
    totalFindings: 0,
    bySeverity: { critical: 0, high: 0, medium: 0, low: 0 },
  };
}

/** Compute summary from findings */
export function computeSummary(findings: Array<{ severity: string }>): AnalyzeSummary {
  const bySeverity: Record<string, number> = { critical: 0, high: 0, medium: 0, low: 0 };
  for (const f of findings) {
    bySeverity[f.severity] = (bySeverity[f.severity] || 0) + 1;
  }
  return { totalFindings: findings.length, bySeverity } as AnalyzeSummary;
}

/** Severity order for sorting */
const SEVERITY_ORDER: Record<string, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

/** Sort findings by severity descending */
export function sortFindings<T extends { severity: string }>(findings: T[]): T[] {
  return [...findings].sort((a, b) =>
    (SEVERITY_ORDER[a.severity] ?? 99) - (SEVERITY_ORDER[b.severity] ?? 99)
  );
}

/** Generate random ID suffix */
export function randomId(): string {
  return Math.random().toString(36).slice(2, 7);
}

/** Check if tokens sequence is empty or only comments */
export function isEffectivelyEmpty(sql: string): boolean {
  const stripped = sql
    .replace(/--[^\n]*/g, '')
    .replace(/#[^\n]*/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .trim();
  return stripped.length === 0;
}