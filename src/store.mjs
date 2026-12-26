// Everything sentinel writes lives in .sentinel/ inside the project.
import { access, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
export const HOME = '.sentinel'
export const has = (f) =>
  access(join(HOME, f)).then(
    () => true,
    () => false
  )
export const load = async (f, none) => {
  try {
    return JSON.parse(await readFile(join(HOME, f), 'utf8'))
  } catch (e) {
    if (e.code === 'ENOENT') return none
    throw new Error(`${join(HOME, f)}: ${e.message}`)
  }
}
export const save = async (f, data) => {
  const to = join(HOME, f)
  await mkdir(dirname(to), { recursive: true })
  await writeFile(join(HOME, '.gitignore'), '*\n', { flag: 'wx' }).catch((e) => {
    if (e.code !== 'EEXIST') throw e
  })
  await writeFile(to, typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data, null, 1))
  return to
}
