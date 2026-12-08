export interface ZeppelinSqlParagraph {
  notebookId: string;
  notebookName: string;
  paragraphId: string;
  interpreter: string;
  sqlBody: string;
}

interface RawZplnParagraph {
  id?: unknown;
  text?: unknown;
}

interface RawZplnDocument {
  id?: unknown;
  name?: unknown;
  paragraphs?: unknown;
}

// Matches %sql or %jdbc (optionally with (%jdbc(mysql), %jdbc.pg, %sql(hive)) followed by whitespace or EOL)
const INTERPRETER_RE = /^%(sql|jdbc)(?:\([^)\r\n]*\)|\.[a-zA-Z0-9_-]+)?(?=[ \t\r\n]|$)/i;

/**
 * Parse an Apache Zeppelin (.zpln) JSON document and extract only %sql / %jdbc paragraphs.
 */
export function parseZplnNotebook(rawContent: string, fileName: string): ZeppelinSqlParagraph[] {
  const cleaned = rawContent.replace(/^\uFEFF/, '').trim();
  let doc: RawZplnDocument;
  try {
    doc = JSON.parse(cleaned) as RawZplnDocument;
  } catch {
    throw new Error(`文件 "${fileName}" 不是有效的 Zeppelin .zpln JSON 格式`);
  }

  if (!doc || typeof doc !== 'object' || !Array.isArray(doc.paragraphs)) {
    throw new Error(`文件 "${fileName}" 缺少 Zeppelin paragraphs 数组`);
  }

  const notebookId =
    typeof doc.id === 'string' && doc.id.trim() ? doc.id.trim() : fileName;
  const notebookName =
    typeof doc.name === 'string' && doc.name.trim() ? doc.name.trim() : fileName;

  const result: ZeppelinSqlParagraph[] = [];

  doc.paragraphs.forEach((rawPara, idx) => {
    const p = rawPara as RawZplnParagraph | null;
    if (!p || typeof p !== 'object' || typeof p.text !== 'string') return;

    const trimmed = p.text.replace(/^\s+/, '');
    const match = trimmed.match(INTERPRETER_RE);
    if (!match) return;

    const sqlBody = trimmed.slice(match[0].length).trim();
    if (!sqlBody) return;

    const paragraphId =
      typeof p.id === 'string' && p.id.trim() ? p.id.trim() : `paragraph_${idx + 1}`;

    result.push({
      notebookId,
      notebookName,
      paragraphId,
      interpreter: match[0],
      sqlBody,
    });
  });

  return result;
}
