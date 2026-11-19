const fs = require('fs');
const path = require('path');

const backendRoot = path.resolve(__dirname, '..');
const source = path.join(backendRoot, 'src', 'db', 'schema.sql');
const destination = path.join(backendRoot, 'dist', 'db', 'schema.sql');

fs.mkdirSync(path.dirname(destination), { recursive: true });
fs.copyFileSync(source, destination);

console.log(`Copied ${path.relative(backendRoot, source)} -> ${path.relative(backendRoot, destination)}`);
