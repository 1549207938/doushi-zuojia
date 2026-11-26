import { rollup } from 'rollup'
import resolve from '@rollup/plugin-node-resolve'
import commonjs from '@rollup/plugin-commonjs'
import json from '@rollup/plugin-json'
import { cpSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'

rmSync('build-ts', { recursive: true, force: true })
mkdirSync('web', { recursive: true })

console.log('· TypeScript → build-ts')
execFileSync('./node_modules/.bin/tsc', ['-p', 'tsconfig.build.json'], {
  stdio: 'inherit',
})

// tsc 不会搬运 JSON，这里补齐 src/data 下所有 JSON
mkdirSync('build-ts/data', { recursive: true })
for (const f of readdirSync('src/data')) {
  if (f.endsWith('.json')) cpSync(`src/data/${f}`, `build-ts/data/${f}`)
}

console.log('· CSS → web/app.css')
cpSync('src/styles.css', 'web/app.css')

console.log('· Rollup → web/app.js')
const bundle = await rollup({
  input: 'build-ts/main.js',
  plugins: [
    resolve({ extensions: ['.js', '.json'] }),
    commonjs({ transformMixedEsModules: true }),
    json(),
  ],
})

await bundle.write({
  file: 'web/app.js',
  format: 'esm',
  inlineDynamicImports: true,
  sourcemap: false,
})

await bundle.close()

// 给 Node 压测脚本用的 lib 打包（tsc 产物是 extensionless import，Node ESM 不能直接跑）
const nodeBundle = await rollup({
  input: 'build-ts/lib.js',
  plugins: [
    resolve({ extensions: ['.js', '.json'] }),
    commonjs({ transformMixedEsModules: true }),
    json(),
  ],
})
await nodeBundle.write({
  file: 'build-ts/lib-bundle.mjs',
  format: 'esm',
  inlineDynamicImports: true,
})
await nodeBundle.close()

// 供 Node 校验/导出使用的 seed 打包
const seedBundle = await rollup({
  input: 'build-ts/data/seed.js',
  plugins: [
    resolve({ extensions: ['.js', '.json'] }),
    commonjs({ transformMixedEsModules: true }),
    json(),
  ],
})
await seedBundle.write({
  file: 'build-ts/seed-bundle.mjs',
  format: 'esm',
  inlineDynamicImports: true,
})
await seedBundle.close()

console.log('✓ build complete → web/ + lib-bundle + seed-bundle')
