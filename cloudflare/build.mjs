import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { VERSION } from '../src/data.mjs'

const read = path => readFile(new URL(path,import.meta.url),'utf8')
const config = {...JSON.parse(await read('./deployment.json')),version:VERSION}
const html = await read('../dist/index.html')
const template = await read('./worker.template.mjs')
const worker = template.replace('__CONFIG_JSON__',() => JSON.stringify(config))
  .replace('__APP_JSON__',() => JSON.stringify(html))
const out = new URL('./dist/',import.meta.url)
await mkdir(out,{recursive:true})
await writeFile(new URL('_worker.js',out),worker)
await writeFile(new URL('manifest.json',out),'{}\n')
const hash = value => createHash('sha256').update(value).digest('hex')
await writeFile(new URL('build.json',out),JSON.stringify({config,
  html_sha256:hash(html),worker_sha256:hash(worker),html_bytes:Buffer.byteLength(html),
  worker_bytes:Buffer.byteLength(worker)},null,2)+'\n')
