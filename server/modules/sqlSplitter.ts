export type DbDialect = 'MySQL' | 'PostgreSQL';

function isIdentStart(ch: string): boolean {
  return /[a-zA-Z_]/.test(ch);
}

function isIdentChar(ch: string): boolean {
  return /[a-zA-Z0-9_$]/.test(ch);
}

function readDollarTag(sql: string, pos: number): string | null {
  if (sql[pos] !== '$') return null;
  let i = pos + 1;
  if (i < sql.length && sql[i] === '$') {
    return '$$';
  }
  if (i < sql.length && isIdentStart(sql[i])) {
    i++;
    while (i < sql.length && /[a-zA-Z0-9_]/.test(sql[i])) {
      i++;
    }
    if (i < sql.length && sql[i] === '$') {
      return sql.slice(pos, i + 1);
    }
  }
  return null;
}

function hasMeaningfulSql(stmt: string): boolean {
  // Strip comments and check if any non-whitespace token remains
  let i = 0;
  const n = stmt.length;
  while (i < n) {
    const ch = stmt[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '-' && stmt[i + 1] === '-') {
      while (i < n && stmt[i] !== '\n') i++;
      continue;
    }
    if (ch === '#') {
      while (i < n && stmt[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && stmt[i + 1] === '*') {
      i += 2;
      while (i < n && !(stmt[i] === '*' && stmt[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    return true;
  }
  return false;
}

const END_BLOCK_FOLLOWERS = new Set(['IF', 'CASE', 'LOOP', 'WHILE', 'REPEAT', 'FOR']);

/**
 * Split SQL text into individual statements respecting:
 * - String literals ('...', "...", `...`, and PostgreSQL $tag$...$tag$)
 * - Line comments (-- ..., # ...) and block comments (/* ... *\/)
 * - CREATE PROCEDURE / CREATE FUNCTION / CREATE TRIGGER blocks with BEGIN...END kept intact as a single statement
 */
export function splitSqlStatements(sql: string, dialect: DbDialect): string[] {
  const statements: string[] = [];
  const n = sql.length;

  let start = 0;
  let i = 0;
  let wordsInStmt: string[] = [];
  let isRoutineStmt = false;
  let beginEndDepth = 0;

  const flushStatement = (endExclusive: number) => {
    const raw = sql.slice(start, endExclusive).trim();
    if (raw && hasMeaningfulSql(raw)) {
      statements.push(raw);
    }
    wordsInStmt = [];
    isRoutineStmt = false;
    beginEndDepth = 0;
  };

  while (i < n) {
    const ch = sql[i];

    // Line comment: --
    if (ch === '-' && sql[i + 1] === '-') {
      i += 2;
      while (i < n && sql[i] !== '\n') i++;
      continue;
    }

    // MySQL line comment: #
    if (dialect === 'MySQL' && ch === '#') {
      i += 1;
      while (i < n && sql[i] !== '\n') i++;
      continue;
    }

    // Block comment: /* ... */
    if (ch === '/' && sql[i + 1] === '*') {
      i += 2;
      while (i < n && !(sql[i] === '*' && sql[i + 1] === '/')) i++;
      i = Math.min(n, i + 2);
      continue;
    }

    // Single-quoted string
    if (ch === "'") {
      i++;
      while (i < n) {
        if (dialect === 'MySQL' && sql[i] === '\\') {
          i += 2;
          continue;
        }
        if (sql[i] === "'") {
          if (sql[i + 1] === "'") {
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      continue;
    }

    // Double-quoted identifier / string
    if (ch === '"') {
      i++;
      while (i < n) {
        if (dialect === 'MySQL' && sql[i] === '\\') {
          i += 2;
          continue;
        }
        if (sql[i] === '"') {
          if (sql[i + 1] === '"') {
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      continue;
    }

    // Backtick identifier (MySQL)
    if (ch === '`') {
      i++;
      while (i < n) {
        if (sql[i] === '`') {
          if (sql[i + 1] === '`') {
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      continue;
    }

    // PostgreSQL dollar-quoted string $tag$...$tag$
    if (dialect === 'PostgreSQL' && ch === '$') {
      const tag = readDollarTag(sql, i);
      if (tag) {
        const closeIdx = sql.indexOf(tag, i + tag.length);
        if (closeIdx !== -1) {
          i = closeIdx + tag.length;
          continue;
        }
        // Unclosed dollar quote: advance to end so parser can catch it
        i = n;
        continue;
      }
    }

    // Word token
    if (isIdentStart(ch)) {
      const wordStart = i;
      i++;
      while (i < n && isIdentChar(sql[i])) i++;
      const wordUpper = sql.slice(wordStart, i).toUpperCase();
      if (wordsInStmt.length < 16) {
        wordsInStmt.push(wordUpper);
        if (
          wordsInStmt[0] === 'CREATE' &&
          (wordUpper === 'PROCEDURE' || wordUpper === 'FUNCTION' || wordUpper === 'TRIGGER')
        ) {
          isRoutineStmt = true;
        }
      }

      if (isRoutineStmt) {
        if (wordUpper === 'BEGIN') {
          beginEndDepth++;
        } else if (wordUpper === 'END' && beginEndDepth > 0) {
          // Peek next non-whitespace word to check if END IF / END LOOP / END CASE / etc.
          let k = i;
          while (k < n && /\s/.test(sql[k])) k++;
          let nextWord = '';
          if (k < n && isIdentStart(sql[k])) {
            const nwStart = k;
            k++;
            while (k < n && isIdentChar(sql[k])) k++;
            nextWord = sql.slice(nwStart, k).toUpperCase();
          }
          if (!END_BLOCK_FOLLOWERS.has(nextWord)) {
            beginEndDepth--;
          }
        }
      }
      continue;
    }

    // Statement terminator ';'
    if (ch === ';') {
      if (isRoutineStmt && beginEndDepth > 0) {
        i++;
        continue;
      }
      flushStatement(i + 1);
      i++;
      start = i;
      continue;
    }

    i++;
  }

  if (start < n) {
    flushStatement(n);
  }

  return statements;
}
