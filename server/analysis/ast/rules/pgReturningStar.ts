import type { AnalysisRule } from './rule.interface.ts';
import type { AnalyzeFinding, AstContext, RuleMeta } from './types.ts';
import { randomId } from '../astContext.ts';

export class PgReturningStarRule implements AnalysisRule {
  readonly meta: RuleMeta = {
    code: 'AST-PG-RETURNING-STAR',
    title: 'RETURNING * 返回过多',
    severity: 'low',
    category: 'performance',
    dialects: ['PostgreSQL'],
    triggerCondition: 'INSERT/UPDATE/DELETE ... RETURNING *',
    suggestion: '显式指定 RETURNING 列，减少数据返回量',
  };

  check(ctx: AstContext): AnalyzeFinding[] {
    if (ctx.dialect !== 'PostgreSQL') return [];

    const tokens = ctx.tokens;
    for (let i = 0; i < tokens.length - 1; i++) {
      if (tokens[i].upper === 'RETURNING' && tokens[i + 1].value === '*') {
        const snippet = ctx.sql.slice(
          tokens[Math.max(0, i - 2)]?.start ?? tokens[i].start,
          Math.min(ctx.sql.length, tokens[i + 1].end + 15)
        );

        return [{
          id: `AST-PG-RETURNING-STAR-${randomId()}`,
          ruleCode: 'AST-PG-RETURNING-STAR',
          title: 'RETURNING * 返回过多',
          severity: 'low',
          category: 'performance',
          snippet,
          description: 'RETURNING * 返回被修改行的全部列数据，在批量 DML 操作中会增加不必要的网络传输与内存开销。',
          suggestion: '显式指定需要的列，例如：RETURNING id, name, updated_at',
        }];
      }
    }
    return [];
  }
}