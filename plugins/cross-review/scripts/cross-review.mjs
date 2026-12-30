#!/usr/bin/env node
// Claude Code and Codex review each other's work. See ../README.md.
import { fileURLToPath } from 'node:url';
process.env.CROSS_REVIEW_PLUGIN = '1';
const { pairCommand } = await import('./lib/pair.mjs');
try { process.exitCode = await pairCommand(process.argv.slice(2), fileURLToPath(import.meta.url)); }
catch (error) { process.stderr.write(`cross-review: ${error.message}\n`); process.exitCode = 1; }
process.exit();
