#!/usr/bin/env node
// Build script for dsh-local-memory.
//
// The source is plain ESM JavaScript, so "building" is a deterministic copy of
// src/*.mjs into lib/*.mjs. lib/ is committed so installing from a git source
// does not need to run a prepare/build script (pnpm >= 10 blocks those until
// explicitly allowed).

import { mkdirSync, readdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SRC = join(ROOT, 'src')
const LIB = join(ROOT, 'lib')

rmSync(LIB, { recursive: true, force: true })
mkdirSync(LIB, { recursive: true })

const files = readdirSync(SRC).filter((f) => f.endsWith('.mjs'))
for (const file of files) {
  const content = readFileSync(join(SRC, file), 'utf-8')
  writeFileSync(join(LIB, file), content, 'utf-8')
}

console.log(`[dsh-local-memory] built ${files.length} file(s) into lib/`)
