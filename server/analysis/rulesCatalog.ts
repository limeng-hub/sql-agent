export type RuleCode = 'P01' | 'P02' | 'P03' | 'P04' | 'P05' | 'S01' | 'S02';
export type FindingSeverity = 'critical' | 'high' | 'medium' | 'low';

export interface BuiltinRuleDef {
  code: RuleCode;
  category: 'performance' | 'security';
  title: string;
  severity: FindingSeverity;
  triggerCondition: string;
  defaultSuggestion: string;
}

export const BUILTIN_RULES: readonly BuiltinRuleDef[] = [
  {
    code: 'P01',
    category: 'performance',
    title: 'SELECT * 使用',
    severity: 'medium',
    triggerCondition: '查询使用 SELECT * 或未明确列清单',
    defaultSuggestion: '显式指定所需列，减少 IO 并利用覆盖索引',
  },
  {
    code: 'P02',
    category: 'performance',
    title: '全表扫描风险',
    severity: 'high',
    triggerCondition: 'SELECT/UPDATE/DELETE 缺少 WHERE 过滤条件',
    defaultSuggestion: '补充过滤条件，避免全表扫描',
  },
  {
    code: 'P03',
    category: 'performance',
    title: '索引失效写法',
    severity: 'medium',
    triggerCondition: '列上使用函数、隐式类型转换、前置 % 的 LIKE',
    defaultSuggestion: '改写为可命中索引的形式',
  },
  {
    code: 'P04',
    category: 'performance',
    title: 'JOIN 缺关联条件',
    severity: 'high',
    triggerCondition: '多表 JOIN 缺少 ON 关联条件（笛卡尔积）',
    defaultSuggestion: '补充关联条件',
  },
  {
    code: 'P05',
    category: 'performance',
    title: '深分页',
    severity: 'medium',
    triggerCondition: '大 OFFSET 分页',
    defaultSuggestion: '改用键集/游标分页',
  },
  {
    code: 'S01',
    category: 'security',
    title: 'SQL 注入风险',
    severity: 'critical',
    triggerCondition: '变量以字符串拼接方式动态构造 SQL',
    defaultSuggestion: '使用参数化查询/预编译语句',
  },
  {
    code: 'S02',
    category: 'security',
    title: '高危操作',
    severity: 'critical',
    triggerCondition: '无 WHERE 的 UPDATE/DELETE，或 DROP/TRUNCATE 等高危 DDL',
    defaultSuggestion: '加保护条件、事务与复核流程',
  },
] as const;

export const BUILTIN_RULE_MAP = new Map<RuleCode, BuiltinRuleDef>(
  BUILTIN_RULES.map((r) => [r.code, r])
);

export function isBuiltinRuleCode(code: string | null | undefined): code is RuleCode {
  if (!code) return false;
  return BUILTIN_RULE_MAP.has(code.trim().toUpperCase() as RuleCode);
}
