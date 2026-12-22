import type { AnalyzeFinding, AstContext, RuleMeta } from './types.ts';

/** 分析规则接口 */
export interface AnalysisRule {
  readonly meta: RuleMeta;
  check(ctx: AstContext): AnalyzeFinding[];
}