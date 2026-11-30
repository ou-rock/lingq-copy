import fs from 'node:fs';
import path from 'node:path';

export function npmInvocation(args) {
  const cli = process.env.npm_execpath;
  if (cli && fs.existsSync(cli)) return { cmd: process.execPath, args: [cli, ...args] };
  if (process.platform !== 'win32') return { cmd: 'npm', args };

  // .cmd launchers need a shell. Invoke npm's JavaScript entry to retain literal arguments.
  const directories = [path.dirname(process.execPath), ...(process.env.PATH || '').split(path.delimiter)];
  for (const dir of directories.filter(Boolean)) {
    const candidate = path.join(dir.replace(/^"|"$/g, ''), 'node_modules', 'npm', 'bin', 'npm-cli.js');
    if (fs.existsSync(candidate)) return { cmd: process.execPath, args: [candidate, ...args] };
  }
  throw new Error('找不到 npm-cli.js，请安装带 npm 的 Node.js 或从 npm 脚本运行。');
}
