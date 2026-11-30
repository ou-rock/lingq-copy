// Optional A/B fixture for video-plan-performance.test.ts. Both copies have the same module
// depth as dist/course so production paths, SQL, tokenizer, caches and static assets work.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const ts = require('typescript');
const backend = path.resolve(__dirname, '..');
const originalHashes = {
  'routes/api.js': 'ae672210f18fa6d64d3a7bc7c8e300faf6fe218d71a701a523eb99de57129535',
  'typesafe.js': 'd7de687168aa859363abe2e5e9127d98dc2dff0bb3d80610bd0f3f5baac93721',
  'transcriptapi.js': '0bf62791c7f352bf87d4ab8507f7517098d125dda08e214f030f9e6919adc3df',
};

function prepareVariants(snapshotDir) {
  const sha256 = data => createHash('sha256').update(data).digest('hex');
  const apps = {};
  const hashes = { before: {}, after: {} };
  const directories = [];
  const dispose = () => directories.forEach(dir => fs.rmSync(dir, { recursive: true, force: true }));
  try {
    for (const variant of ['before', 'after']) {
      const dir = fs.mkdtempSync(path.join(backend, 'dist', 'course-benchmark-'));
      directories.push(dir);
      fs.cpSync(path.join(backend, 'dist', 'course'), dir, {
        recursive: true, filter: source => fs.statSync(source).isDirectory() || source.endsWith('.js'),
      });
      for (const file of [...Object.keys(originalHashes), ...(variant === 'after' ? ['lib/in-flight.js'] : [])]) {
        let code;
        if (variant === 'before') {
          code = fs.readFileSync(path.join(snapshotDir, path.basename(file)));
          if (sha256(code) !== originalHashes[file]) throw new Error('Unexpected baseline file: ' + file);
        } else {
          const source = fs.readFileSync(path.join(backend, 'src/course', file.replace(/\.js$/, '.ts')), 'utf8');
          code = ts.transpileModule(source, {
            compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
          }).outputText;
        }
        hashes[variant][file] = sha256(code);
        fs.writeFileSync(path.join(dir, file), code);
      }
      apps[variant] = require(path.join(dir, 'app.js')).createCourseApp(async () => 'fixture-learner');
    }
    return { apps, hashes, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}

module.exports = { prepareVariants };
