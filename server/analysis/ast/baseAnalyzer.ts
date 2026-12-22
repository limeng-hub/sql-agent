import type { DbDialect } from '../../modules/sqlSplitter.ts';
import { tokenizeSql } from '../sqlParser.ts';
import { buildAstContext, computeSummary, sortFindings, zeroSummary } from './astContext.ts';
import { SelectStarRule } from './rules/selectStar.ts';
import { NoWhereRule } from './rules/noWhere.ts';
import { ImplicitCrossJoinRule } from './rules/implicitCrossJoin.ts';
import { OrderByNoLimitRule } from './rules/orderByNoLimit.ts';
import { FuncOnColumnRule } from './rules/funcOnColumn.ts';
import { ImplicitCastRule } from './rules/implicitCast.ts';
import { LeadingWildcardRule } from './rules/leadingWildcard.ts';
import { OrCrossColumnRule } from './rules/orCrossColumn.ts';
import { CompositeIndexPrefixRule } from './rules/compositeIndexPrefix.ts';
import type { AnalysisRule } from './rules/rule.interface.ts';
import type { AnalyzeFinding, AnalyzeResponse, AstContext } from './rules/types.ts';

export abstract class BaseAnalyzer {
  abstract readonly dialect: DbDialect;
  protected rules: AnalysisRule[] = [];

  constructor() {
    this.registerCommonRules();
    this.registerRules();
  }

  /** Public accessor for rules (used by factory) */
  getRules(): readonly AnalysisRule[] {
    return this.rules;
  }

  /** Subclasses override to register dialect-specific rules */
  protected abstract registerRules(): void;

  /** Register the 9 common rules */
  private registerCommonRules(): void {
    this.rules.push(
      new SelectStarRule(),
      new NoWhereRule(),
      new ImplicitCrossJoinRule(),
      new OrderByNoLimitRule(),
      new FuncOnColumnRule(),
      new ImplicitCastRule(),
      new LeadingWildcardRule(),
      new OrCrossColumnRule(),
      new CompositeIndexPrefixRule(),
    );
  }

  /** Template method: the analysis pipeline */
  analyze(sql: string): AnalyzeResponse {
    // 1. Tokenize
    const parsed = tokenizeSql(sql, this.dialect);
    if (!parsed.ok) {
      return {
        sql,
        dialect: this.dialect,
        parseError: parsed.error ?? 'SQL 语法解析失败',
        summary: zeroSummary(),
        findings: [],
      };
    }

    // 2. Build AST context
    const ctx = buildAstContext(sql, this.dialect, parsed.tokens);

    // 3. Run all rules on all contexts (top-level + sub-contexts)
    const findings = this.collectAllFindings(ctx);

    // 4. Summarize & sort
    return {
      sql,
      dialect: this.dialect,
      parseError: null,
      summary: computeSummary(findings),
      findings: sortFindings(findings),
    };
  }

  /** Recursively run rules on a context and its sub-contexts */
  private collectAllFindings(ctx: AstContext): AnalyzeFinding[] {
    const findings: AnalyzeFinding[] = [];

    // Run rules on current context
    for (const rule of this.rules) {
      try {
        const results = rule.check(ctx);
        findings.push(...results);
      } catch {
        // Ignore individual rule failures, continue with others
      }
    }

    // Recurse into UNION sub-queries
    for (const subCtx of ctx.clauses.unionQueries) {
      findings.push(...this.collectAllFindings(subCtx));
    }

    // Recurse into CTE sub-queries
    for (const cte of ctx.clauses.ctes) {
      findings.push(...this.collectAllFindings(cte.query));
    }

    // Deduplicate by id
    const seen = new Set<string>();
    return findings.filter((f) => {
      if (seen.has(f.id)) return false;
      seen.add(f.id);
      return true;
    });
  }
}