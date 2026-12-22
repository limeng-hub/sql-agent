import type { DbDialect } from '../../modules/sqlSplitter.ts';
import { BaseAnalyzer } from './baseAnalyzer.ts';
import { MysqlOnDupKeyRule } from './rules/mysqlOnDupKey.ts';
import { MysqlForUpdateNoIndexRule } from './rules/mysqlForUpdateNoIndex.ts';

export class MySqlAnalyzer extends BaseAnalyzer {
  readonly dialect: DbDialect = 'MySQL';

  protected registerRules(): void {
    this.rules.push(
      new MysqlOnDupKeyRule(),
      new MysqlForUpdateNoIndexRule(),
    );
  }
}