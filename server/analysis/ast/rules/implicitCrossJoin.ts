import type { AnalysisRule } from './rule.interface.ts';
import type { AnalyzeFinding, AstContext, RuleMeta } from './types.ts';
import { randomId } from '../astContext.ts';

export class ImplicitCrossJoinRule implements AnalysisRule {
  readonly meta: RuleMeta = {
    code: 'AST-IMPLICIT-CROSS-JOIN',
    title: '隐式笛卡尔积',
    severity: 'critical',
    category: 'performance',
    dialects: ['MySQL', 'PostgreSQL'],
    triggerCondition: 'FROM 子句中逗号连接多表且缺少 WHERE 关联条件，或显式 CROSS JOIN',
    suggestion: '改用 INNER JOIN ... ON 明确关联条件',
  };

  check(ctx: AstContext): AnalyzeFinding[] {
    const findings: AnalyzeFinding[] = [];

    // Check for CROSS JOIN
    const crossJoins = ctx.clauses.joins.filter((j) => j.type === 'CROSS');
    if (crossJoins.length > 0) {
      const snippet = ctx.sql.slice(0, 200).trim();
      findings.push({
        id: `${this.meta.code}-${findings.length}-${randomId()}`,
        ruleCode: 'AST-IMPLICIT-CROSS-JOIN',
        title: '隐式笛卡尔积',
        severity: 'critical',
        category: 'performance',
        snippet: snippet.length > 120 ? snippet.slice(0, 120) + '...' : snippet,
        description: '检测到显式 CROSS JOIN，将产生笛卡尔积，可能导致结果集爆炸。',
        suggestion: '确认 CROSS JOIN 是否为预期行为；如非预期，改用 INNER JOIN ... ON 明确关联条件',
      });
    }

    // Check for comma joins (implicit cross join)
    const commaJoins = ctx.clauses.joins.filter((j) => j.type === 'comma');
    const hasNoWhere = !ctx.clauses.where;

    if (commaJoins.length > 0) {
      const snippet = ctx.clauses.from
        ? ctx.sql.slice(ctx.clauses.from.startTokenIdx > 0
          ? ctx.tokens[ctx.clauses.from.startTokenIdx].start : 0, 200).trim()
        : ctx.sql.slice(0, 120).trim();

      if (hasNoWhere) {
        findings.push({
          id: `${this.meta.code}-${findings.length}-${randomId()}`,
          ruleCode: 'AST-IMPLICIT-CROSS-JOIN',
          title: '隐式笛卡尔积',
          severity: 'critical',
          category: 'performance',
          snippet: snippet.length > 120 ? snippet.slice(0, 120) + '...' : snippet,
          description: 'FROM 子句使用逗号（,）连接多个表且缺少 WHERE 关联条件，将产生隐式笛卡尔积。',
          suggestion: '改用 INNER JOIN ... ON 明确关联条件，例如：FROM t1 INNER JOIN t2 ON t1.id = t2.t1_id',
        });
      } else {
        // Comma join with WHERE — check if WHERE references columns from comma-joined tables
        // If WHERE only touches columns from one side, it's still a cross join
        const whereText = ctx.clauses.where!.text.toLowerCase();
        findings.push({
          id: `${this.meta.code}-${findings.length}-${randomId()}`,
          ruleCode: 'AST-IMPLICIT-CROSS-JOIN',
          title: '隐式笛卡尔积',
          severity: 'critical',
          category: 'performance',
          snippet: snippet.length > 120 ? snippet.slice(0, 120) + '...' : snippet,
          description: 'FROM 子句使用逗号（,）连接多个表。即使存在 WHERE 条件，若未包含表间关联条件（如 t1.id = t2.t1_id），仍将产生隐式笛卡尔积。' +
            ' ⚠️ 此为启发式检测，请确认 WHERE 条件中是否包含表间关联。',
          suggestion: '改用 INNER JOIN ... ON 明确关联条件，例如：FROM t1 INNER JOIN t2 ON t1.id = t2.t1_id',
        });
      }
    }

    return findings;
  }
}