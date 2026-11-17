'use strict';
// Deterministic 5 MB payload shared by test-upstream.js (serves it) and test.js (checks it).
const crypto = require('crypto'), SIZE = 5 * 1024 * 1024, block = Buffer.alloc(SIZE);
let x = 12345; for (let i = 0; i < SIZE; i++) { x = (x * 1103515245 + 12345) & 0x7fffffff; block[i] = x >> 16; }
module.exports = { SIZE, block, sha: (b) => crypto.createHash('sha256').update(b).digest('hex') };
