export function escapeSqlString(s: string): string {
  return s
    .replace(/\u0000/g, "")
    .replace(/\\/g, "\\\\")
    .replace(/'/g, "''")
    .replace(/\n/g, "\\n")
    .replace(/\r/g, "\\r");
}

export function escapeSqlLiteral(s: string): string {
  return `E'${escapeSqlString(s)
    .replace(/\t/g, "\\t")
    .replace(/[\u0001-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, (c) =>
      `\\${c.charCodeAt(0).toString(8).padStart(3, "0")}`)}'`;
}

export function parsePgArray(s: string | null | undefined): string[] {
  if (!s) return [];
  const inner = s.replace(/^\{|\}$/g, "");
  if (!inner) return [];
  const items: string[] = [];
  let i = 0;
  while (i < inner.length) {
    while (i < inner.length && (inner[i] === " " || inner[i] === "\t")) i++;
    if (i >= inner.length) break;
    if (inner[i] === '"') {
      i++;
      let value = "";
      while (i < inner.length && inner[i] !== '"') {
        if (inner[i] === "\\" && i + 1 < inner.length) {
          i++;
          value += inner[i];
        } else {
          value += inner[i];
        }
        i++;
      }
      if (i < inner.length && inner[i] === '"') i++;
      while (i < inner.length && inner[i] !== ",") i++;
      if (i < inner.length && inner[i] === ",") i++;
      if (value) items.push(value);
    } else {
      const start = i;
      while (i < inner.length && inner[i] !== ",") i++;
      const token = inner.slice(start, i).trim();
      if (i < inner.length && inner[i] === ",") i++;
      if (token && token !== "NULL") items.push(token);
    }
  }
  return items;
}
