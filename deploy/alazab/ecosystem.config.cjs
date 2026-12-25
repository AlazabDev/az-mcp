/* eslint-disable @typescript-eslint/no-require-imports */
// Alazab MCP Hub: native Node.js + PM2. Secrets live in .env, never here.
const path = require('node:path');

const port = Number(process.env.AZ_MCP_PORT || 3210);
if (!Number.isInteger(port) || port < 1024 || port > 65535) {
  throw new Error('AZ_MCP_PORT must be a TCP port between 1024 and 65535.');
}

module.exports = {
  apps: [
    {
      name: 'az-mcp',
      cwd: path.resolve(__dirname, '..', '..'),
      script: 'dist/index.js',
      interpreter: 'node',
      exec_mode: 'fork',
      instances: 1,
      watch: false,
      autorestart: true,
      min_uptime: '10s',
      max_restarts: 10,
      max_memory_restart: '800M',
      kill_timeout: 12000,
      time: true,
      env: { NODE_ENV: 'production', PORT: String(port) },
    },
  ],
};
