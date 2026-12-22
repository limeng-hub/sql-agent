import type { DbDialect } from '../../modules/sqlSplitter.ts';
import { BaseAnalyzer } from './baseAnalyzer.ts';
import { PgCountStarRule } from './rules/pgCountStar.ts';
import { PgReturningStarRule } from './rules/pgReturningStar.ts';

export class PostgreSqlAnalyzer extends BaseAnalyzer {
  readonly dialect: DbDialect = 'PostgreSQL';

  protected registerRules(): void {
    this.rules.push(
      new PgCountStarRule(),
      new PgReturningStarRule(),
    );
  }
}