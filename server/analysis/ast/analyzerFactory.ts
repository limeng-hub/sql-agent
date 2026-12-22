import type { DbDialect } from '../../modules/sqlSplitter.ts';
import type { AnalyzeResponse, RuleMeta } from './rules/types.ts';
import { MySqlAnalyzer } from './mySqlAnalyzer.ts';
import { PostgreSqlAnalyzer } from './postgreSqlAnalyzer.ts';

const analyzers: Record<DbDialect, MySqlAnalyzer | PostgreSqlAnalyzer> = {
  MySQL: new MySqlAnalyzer(),
  PostgreSQL: new PostgreSqlAnalyzer(),
};

export function getAnalyzer(dialect: DbDialect): MySqlAnalyzer | PostgreSqlAnalyzer {
  return analyzers[dialect];
}

export function analyzeSql(sql: string, dialect: DbDialect): AnalyzeResponse {
  const analyzer = getAnalyzer(dialect);
  return analyzer.analyze(sql);
}

export function getAllRuleMetas(): RuleMeta[] {
  const seen = new Set<string>();
  const all: RuleMeta[] = [];
  for (const a of Object.values(analyzers)) {
    for (const r of a.getRules()) {
      if (!seen.has(r.meta.code)) {
        seen.add(r.meta.code);
        all.push({ ...r.meta });
      }
    }
  }
  return all;
}

export function isValidDialect(d: string): d is DbDialect {
  return d === 'MySQL' || d === 'PostgreSQL';
}