import { analyzeSql, getAllRuleMetas, isValidDialect } from './server/analysis/ast/analyzerFactory.ts';

let passed = 0;
let failed = 0;
let total = 0;

function test(name: string, fn: () => boolean | void) {
  total++;
  try {
    fn();
    console.log(`  ✓ ${name}`);
    passed++;
  } catch (e) {
    console.log(`  ✗ ${name}: ${e}`);
    failed++;
  }
}

function assert(cond: boolean, msg: string) {
  if (!cond) throw new Error(msg);
}

// ======================
// Test: Rules endpoint
// ======================
console.log('\n=== AC4: Rules list ===');
const rules = getAllRuleMetas();
console.log(`  Rules count: ${rules.length}`);
test('at least 13 rules', () => assert(rules.length >= 13, `expected >= 13, got ${rules.length}`));
test('all rules have code', () => rules.forEach(r => assert(!!r.code, 'missing code')));
test('all rules have severity', () => rules.forEach(r => assert(!!r.severity, 'missing severity')));
test('all rules have dialects', () => rules.forEach(r => assert(r.dialects.length > 0, 'missing dialects')));

// ======================
// Test: MySQL rules
// ======================
console.log('\n=== AC2: MySQL dialect (11 rules) ===');

// 1. SELECT *
test('AST-SELECT-STAR: SELECT *', () => {
  const r = analyzeSql('SELECT * FROM users', 'MySQL');
  assert(r.parseError === null, 'unexpected parse error');
  assert(r.findings.some(f => f.ruleCode === 'AST-SELECT-STAR'), 'should find SELECT *');
});

// 2. No WHERE
test('AST-NO-WHERE: SELECT without WHERE', () => {
  const r = analyzeSql('SELECT id FROM users', 'MySQL');
  assert(r.findings.some(f => f.ruleCode === 'AST-NO-WHERE'), 'should find no WHERE');
});

// 3. Implicit cross join
test('AST-IMPLICIT-CROSS-JOIN: CROSS JOIN', () => {
  const r = analyzeSql('SELECT * FROM t1 CROSS JOIN t2', 'MySQL');
  assert(r.findings.some(f => f.ruleCode === 'AST-IMPLICIT-CROSS-JOIN'), 'should find CROSS JOIN');
});

// 4. ORDER BY no LIMIT
test('AST-ORDER-BY-NO-LIMIT', () => {
  const r = analyzeSql('SELECT id FROM users ORDER BY created_at', 'MySQL');
  assert(r.findings.some(f => f.ruleCode === 'AST-ORDER-BY-NO-LIMIT'), 'should find ORDER BY no LIMIT');
});

// 5. Function on column
test('AST-FUNC-ON-COL: DATE() on column', () => {
  const r = analyzeSql("SELECT * FROM users WHERE DATE(created_at) = '2026-01-01'", 'MySQL');
  assert(r.findings.some(f => f.ruleCode === 'AST-FUNC-ON-COL'), 'should find function on column');
});

// 6. Implicit cast
test('AST-IMPLICIT-CAST: string col = number', () => {
  const r = analyzeSql('SELECT * FROM users WHERE name = 123', 'MySQL');
  assert(r.findings.some(f => f.ruleCode === 'AST-IMPLICIT-CAST'), 'should find implicit cast');
});

// 7. Leading wildcard
test('AST-LEADING-WILDCARD: LIKE "%x"', () => {
  const r = analyzeSql("SELECT * FROM users WHERE name LIKE '%john'", 'MySQL');
  assert(r.findings.some(f => f.ruleCode === 'AST-LEADING-WILDCARD'), 'should find leading wildcard');
});

// 8. OR cross column
test('AST-OR-CROSS-COL', () => {
  const r = analyzeSql('SELECT * FROM t WHERE col1 = 1 OR col2 = 2', 'MySQL');
  assert(r.findings.some(f => f.ruleCode === 'AST-OR-CROSS-COL'), 'should find OR cross column');
});

// 9. Composite index prefix (heuristic)
test('AST-COMPOSITE-INDEX-PREFIX: multiple AND no common first col', () => {
  const r = analyzeSql('SELECT * FROM t WHERE category = 1 AND region = 2', 'MySQL');
  assert(r.findings.some(f => f.ruleCode === 'AST-COMPOSITE-INDEX-PREFIX'), 'should find composite index issue');
});

// 10. MySQL ON DUPLICATE KEY
test('AST-MYSQL-ON-DUP-KEY', () => {
  const r = analyzeSql("INSERT INTO t (id, name) VALUES (1, 'x') ON DUPLICATE KEY UPDATE name = 'x'", 'MySQL');
  assert(r.findings.some(f => f.ruleCode === 'AST-MYSQL-ON-DUP-KEY'), 'should find ON DUP KEY');
});

// 11. MySQL FOR UPDATE no index
test('AST-MYSQL-FOR-UPDATE-NO-INDEX: no WHERE', () => {
  const r = analyzeSql('SELECT * FROM t FOR UPDATE', 'MySQL');
  assert(r.findings.some(f => f.ruleCode === 'AST-MYSQL-FOR-UPDATE-NO-INDEX'), 'should find FOR UPDATE no index');
});

// ======================
// Test: PostgreSQL rules
// ======================
console.log('\n=== AC3: PostgreSQL dialect (11 rules) ===');

// 1. SELECT * (PG)
test('PG: AST-SELECT-STAR', () => {
  const r = analyzeSql('SELECT * FROM users', 'PostgreSQL');
  assert(r.findings.some(f => f.ruleCode === 'AST-SELECT-STAR'), 'should find SELECT *');
});

// 2. No WHERE (PG)
test('PG: AST-NO-WHERE', () => {
  const r = analyzeSql('SELECT id FROM users', 'PostgreSQL');
  assert(r.findings.some(f => f.ruleCode === 'AST-NO-WHERE'), 'should find no WHERE');
});

// 3. Leading wildcard with ILIKE (PG)
test('PG: AST-LEADING-WILDCARD with ILIKE', () => {
  const r = analyzeSql("SELECT * FROM users WHERE name ILIKE '%john'", 'PostgreSQL');
  assert(r.findings.some(f => f.ruleCode === 'AST-LEADING-WILDCARD'), 'should find ILIKE leading wildcard');
});

// 4. PG: :: cast
test('PG: AST-IMPLICIT-CAST with ::', () => {
  const r = analyzeSql("SELECT * FROM t WHERE name::text = 'hello'", 'PostgreSQL');
  assert(r.findings.some(f => f.ruleCode === 'AST-IMPLICIT-CAST'), 'should find :: cast');
});

// 5. PG: COUNT(*)
test('PG: AST-PG-COUNT-STAR', () => {
  const r = analyzeSql('SELECT COUNT(*) FROM users', 'PostgreSQL');
  assert(r.findings.some(f => f.ruleCode === 'AST-PG-COUNT-STAR'), 'should find COUNT(*)');
});

// 6. PG: RETURNING *
test('PG: AST-PG-RETURNING-STAR', () => {
  const r = analyzeSql("INSERT INTO t (name) VALUES ('x') RETURNING *", 'PostgreSQL');
  assert(r.findings.some(f => f.ruleCode === 'AST-PG-RETURNING-STAR'), 'should find RETURNING *');
});

// ======================
// Test: Validation & Edge Cases
// ======================
console.log('\n=== AC5-AC7: Validation & Edge Cases ===');

// AC5: Parse error returns 200-style response
test('parse error returns findings empty', () => {
  const r = analyzeSql('SELECT FROM', 'MySQL');
  assert(r.parseError !== null, 'should have parse error');
  assert(r.findings.length === 0, 'findings should be empty');
  assert(r.summary.totalFindings === 0, 'summary should be zero');
});

// AC6: Invalid dialect
test('invalid dialect check', () => {
  assert(!isValidDialect('Oracle'), 'Oracle should be invalid');
  assert(!isValidDialect(''), 'empty should be invalid');
  assert(isValidDialect('MySQL'), 'MySQL should be valid');
  assert(isValidDialect('PostgreSQL'), 'PostgreSQL should be valid');
});

// AC7: isEffectivelyEmpty
import { isEffectivelyEmpty } from './server/analysis/ast/astContext.ts';
test('empty SQL detection', () => {
  assert(isEffectivelyEmpty(''), 'empty string');
  assert(isEffectivelyEmpty('  \n  '), 'whitespace only');
  assert(isEffectivelyEmpty('-- comment only'), 'line comment only');
  assert(isEffectivelyEmpty('/* block */'), 'block comment only');
  assert(!isEffectivelyEmpty('SELECT 1'), 'has SQL');
});

// ======================
// Test: AC8 Complex Syntax
// ======================
console.log('\n=== AC8: Complex Syntax ===');

// Subquery
test('subquery parsing', () => {
  const r = analyzeSql('SELECT * FROM (SELECT id FROM users) AS sub', 'MySQL');
  assert(r.parseError === null, 'should not error on subquery');
});

// UNION (B2 fix: should detect issues in union branches)
test('UNION branch detection (B2 fix)', () => {
  const r = analyzeSql('SELECT a FROM t1 UNION SELECT * FROM t2', 'MySQL');
  assert(r.parseError === null, 'should parse UNION');
  assert(r.findings.some(f => f.ruleCode === 'AST-SELECT-STAR'), 'should find SELECT * in UNION branch');
});

// CTE (B2 fix: should detect issues in CTE)
test('CTE detection (B2 fix)', () => {
  const r = analyzeSql('WITH cte AS (SELECT * FROM big_table) SELECT a FROM cte', 'MySQL');
  assert(r.parseError === null, 'should parse CTE');
  const starFindings = r.findings.filter(f => f.ruleCode === 'AST-SELECT-STAR');
  assert(starFindings.length > 0, 'should find SELECT * inside CTE');
});

// Multiple UNIONs (M3 fix)
test('multiple UNION branches (M3 fix)', () => {
  const r = analyzeSql('SELECT a FROM t1 UNION SELECT b FROM t2 UNION SELECT * FROM t3', 'MySQL');
  assert(r.parseError === null, 'should parse multi-UNION');
  assert(r.findings.some(f => f.ruleCode === 'AST-SELECT-STAR'), 'should find SELECT * in third branch');
});

// ======================
// Test: Multi-finding (H1 fix)
// ======================
console.log('\n=== H1: Multi-finding ===');

test('multiple function-wrapped columns', () => {
  const r = analyzeSql("SELECT * FROM t WHERE DATE(a)='x' AND LOWER(b)='y'", 'MySQL');
  const funcFindings = r.findings.filter(f => f.ruleCode === 'AST-FUNC-ON-COL');
  assert(funcFindings.length >= 2, `expected >= 2 func findings, got ${funcFindings.length}`);
});

test('multiple leading wildcards', () => {
  const r = analyzeSql("SELECT * FROM t WHERE a LIKE '%x' OR b LIKE '%y'", 'MySQL');
  const wildFindings = r.findings.filter(f => f.ruleCode === 'AST-LEADING-WILDCARD');
  assert(wildFindings.length >= 2, `expected >= 2 wildcard findings, got ${wildFindings.length}`);
});

// ======================
// Test: H3 fix (comma join)
// ======================
console.log('\n=== H3: Comma join with WHERE ===');

test('comma join with WHERE still detected', () => {
  const r = analyzeSql('SELECT * FROM t1, t2 WHERE t1.x = 5', 'MySQL');
  assert(r.findings.some(f => f.ruleCode === 'AST-IMPLICIT-CROSS-JOIN'), 'should detect comma join even with WHERE');
});

// ======================
// Test: M1 fix (FOR UPDATE heuristic)
// ======================
console.log('\n=== M1: FOR UPDATE heuristic ===');

test('FOR UPDATE with indexed column is silent', () => {
  const r = analyzeSql('SELECT * FROM t WHERE id = 1 FOR UPDATE', 'MySQL');
  const fuFindings = r.findings.filter(f => f.ruleCode === 'AST-MYSQL-FOR-UPDATE-NO-INDEX');
  assert(fuFindings.length === 0, 'should NOT alert when WHERE uses id (common indexed col)');
});

test('FOR UPDATE with non-indexed column alerts', () => {
  const r = analyzeSql("SELECT * FROM t WHERE foo = 'bar' FOR UPDATE", 'MySQL');
  assert(r.findings.some(f => f.ruleCode === 'AST-MYSQL-FOR-UPDATE-NO-INDEX'), 'should alert when WHERE uses uncommon column');
});

// ======================
// Test: Negative cases
// ======================
console.log('\n=== Negative Cases ===');

test('COUNT(*) does not trigger SELECT STAR', () => {
  const r = analyzeSql('SELECT COUNT(*) FROM users', 'MySQL');
  assert(!r.findings.some(f => f.ruleCode === 'AST-SELECT-STAR'), 'COUNT(*) should not trigger SELECT *');
});

test('SELECT with WHERE does not trigger NO WHERE', () => {
  const r = analyzeSql('SELECT id FROM users WHERE id = 1', 'MySQL');
  assert(!r.findings.some(f => f.ruleCode === 'AST-NO-WHERE'), 'has WHERE, should not trigger');
});

test('ORDER BY with LIMIT does not trigger', () => {
  const r = analyzeSql('SELECT id FROM users ORDER BY id LIMIT 10', 'MySQL');
  assert(!r.findings.some(f => f.ruleCode === 'AST-ORDER-BY-NO-LIMIT'), 'has LIMIT, should not trigger');
});

// ======================
// Test: JSON Schema compliance
// ======================
console.log('\n=== AC1: JSON Schema compliance ===');

test('response has all required fields', () => {
  const r = analyzeSql('SELECT 1', 'MySQL');
  assert(typeof r.sql === 'string', 'sql must be string');
  assert(typeof r.dialect === 'string', 'dialect must be string');
  assert(r.parseError === null || typeof r.parseError === 'string', 'parseError must be null|string');
  assert(typeof r.summary === 'object', 'summary must be object');
  assert(typeof r.summary.totalFindings === 'number', 'totalFindings must be number');
  assert(typeof r.summary.bySeverity === 'object', 'bySeverity must be object');
  assert(Array.isArray(r.findings), 'findings must be array');
  const severities = ['critical', 'high', 'medium', 'low'];
  for (const s of severities) {
    assert(typeof r.summary.bySeverity[s] === 'number', `bySeverity.${s} must be number`);
  }
});

test('finding has all required fields', () => {
  const r = analyzeSql('SELECT * FROM users', 'MySQL');
  const f = r.findings.find(x => x.ruleCode === 'AST-SELECT-STAR');
  assert(f !== undefined, 'must have a finding');
  assert(typeof f!.id === 'string', 'id must be string');
  assert(typeof f!.ruleCode === 'string', 'ruleCode must be string');
  assert(typeof f!.title === 'string', 'title must be string');
  assert(['critical', 'high', 'medium', 'low'].includes(f!.severity), 'severity must be valid');
  assert(['performance', 'security'].includes(f!.category), 'category must be valid');
  assert(typeof f!.description === 'string', 'description must be string');
  assert(typeof f!.suggestion === 'string', 'suggestion must be string');
});

// ======================
// Test: Performance
// ======================
console.log('\n=== AC10: Performance (< 2s) ===');

test('analysis under 2 seconds', () => {
  const start = Date.now();
  const r = analyzeSql("SELECT * FROM users u JOIN orders o ON u.id = o.user_id WHERE DATE(o.created_at) = '2026-01-01' AND u.status = 'active' ORDER BY o.total DESC", 'MySQL');
  const elapsed = Date.now() - start;
  assert(elapsed < 2000, `took ${elapsed}ms, expected < 2000ms`);
  console.log(`    (took ${elapsed}ms)`);
});

// ======================
// Summary
// ======================
console.log(`\n========================================`);
console.log(`RESULTS: ${passed}/${total} passed, ${failed} failed`);
console.log(`========================================`);
if (failed > 0) process.exit(1);