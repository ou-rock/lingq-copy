// Match String.prototype.trim() used by the reader. SQLite's one-argument
// trim only removes ASCII spaces. Built-in SQL keeps standalone seed tools
// compatible with the expression index.
const whitespace = 'char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279)';
export function readerWordKeySql(column: 'text' | 'w.text'): string {
  return `trim(${column}, ${whitespace})`;
}
