import type { AnalysisRule } from './rule.interface.ts';
import type { AnalyzeFinding, AstContext, RuleMeta } from './types.ts';
import { randomId } from '../astContext.ts';

export class MysqlOnDupKeyRule implements AnalysisRule {
  readonly meta: RuleMeta = {
    code: 'AST-MYSQL-ON-DUP-KEY',
    title: 'INSERT ON DUPLICATE KEY 大量更新',
    severity: 'medium',
    category: 'performance',
    dialects: ['MySQL'],
    triggerCondition: 'INSERT ... ON DUPLICATE KEY UPDATE 语句',
    suggestion: '评估批量更新量，考虑分批处理；监控自增 ID 跳跃',
  };

  check(ctx: AstContext): AnalyzeFinding[] {
    if (ctx.dialect !== 'MySQL') return [];
    if (ctx.statementType !== 'INSERT') return [];

    const tokens = ctx.tokens;
    let hasOnDup = false;
    for (let i = 0; i < tokens.length - 2; i++) {
      if (tokens[i].upper === 'ON' &&
        tokens[i + 1].upper === 'DUPLICATE' &&
        tokens[i + 2].upper === 'KEY') {
        hasOnDup = true;
        break;
      }
    }

    if (!hasOnDup) return [];

    const snippet = ctx.sql.slice(0, 200).trim();
    return [{
      id: `AST-MYSQL-ON-DUP-KEY-${randomId()}`,
      ruleCode: 'AST-MYSQL-ON-DUP-KEY',
      title: 'INSERT ON DUPLICATE KEY 大量更新',
      severity: 'medium',
      category: 'performance',
      snippet: snippet.length > 150 ? snippet.slice(0, 150) + '...' : snippet,
      description: 'INSERT ... ON DUPLICATE KEY UPDATE 在批量插入时，每次冲突更新都会消耗自增 ID（即使未实际插入），大量操作可能导致自增 ID 快速耗尽。',
      suggestion: '评估批量更新量，考虑分批处理（如每批 500 条）；监控表的 AUTO_INCREMENT 值，必要时使用 BIGINT',
    }];
  }
}