// The admin build outputs admin.html; web servers serve index.html for a folder, so copy it.
const fs = require('fs');
const path = require('path');
const dir = path.join(__dirname, '..', 'dist-admin');
fs.copyFileSync(path.join(dir, 'admin.html'), path.join(dir, 'index.html'));
console.log('dist-admin/index.html ready');
