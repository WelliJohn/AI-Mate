import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import JSZip from 'jszip'
import pngToIco from 'png-to-ico'
import { x as extractTar } from 'tar'

const execFileAsync = promisify(execFile)

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const resources = path.join(root, 'resources')
const pythonRoot = path.join(resources, 'python')
const nodeRoot = path.join(resources, 'node')
const fontRoot = path.join(resources, 'fonts')

async function download(url) {
  let lastError
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      console.log(`Downloading ${url} (${attempt}/4)`)
      const response = await fetch(url, { headers: { 'user-agent': 'AI-Mate-Windows-Builder' }, signal: AbortSignal.timeout(180000) })
      if (!response.ok) throw new Error(`下载失败 ${response.status}: ${url}`)
      const data = Buffer.from(await response.arrayBuffer())
      console.log(`Downloaded ${data.length} bytes`)
      return data
    } catch (error) {
      lastError = error
      if (attempt < 4) await new Promise((resolve) => setTimeout(resolve, attempt * 1000))
    }
  }
  throw lastError
}

async function extractZip(data, destination, stripRoot = false) {
  const archive = await JSZip.loadAsync(data)
  const entries = Object.values(archive.files).filter((entry) => !entry.dir)
  for (const entry of entries) {
    const parts = entry.name.split('/').filter(Boolean)
    if (stripRoot) parts.shift()
    if (!parts.length || parts.some((part) => part === '..' || part === '.')) continue
    const target = path.join(destination, ...parts)
    if (!path.resolve(target).startsWith(`${path.resolve(destination)}${path.sep}`)) throw new Error('压缩包路径无效')
    await fs.promises.mkdir(path.dirname(target), { recursive: true })
    await fs.promises.writeFile(target, await entry.async('nodebuffer'))
  }
}

async function preparePython(temporary) {
  if (fs.existsSync(path.join(pythonRoot, 'python.exe'))) {
    await fs.promises.writeFile(path.join(pythonRoot, 'python3.cmd'), '@"%~dp0python.exe" %*\r\n', 'ascii')
    return
  }
  await fs.promises.rm(pythonRoot, { recursive: true, force: true })
  await fs.promises.mkdir(pythonRoot, { recursive: true })
  const pythonArchive = await download('https://www.python.org/ftp/python/3.11.9/python-3.11.9-embed-amd64.zip')
  await extractZip(pythonArchive, pythonRoot)
  const sitePackages = path.join(pythonRoot, 'Lib', 'site-packages')
  await fs.promises.mkdir(sitePackages, { recursive: true })
  const pipMetadata = await download('https://pypi.org/pypi/pip/25.3/json')
  const metadata = JSON.parse(pipMetadata.toString('utf8'))
  const wheel = metadata.urls.find((item) => item.packagetype === 'bdist_wheel')
  if (!wheel) throw new Error('未找到 pip wheel')
  await extractZip(await download(wheel.url), sitePackages)
  const pathFile = path.join(pythonRoot, 'python311._pth')
  await fs.promises.writeFile(pathFile, 'python311.zip\n.\nLib\\site-packages\nimport site\n', 'utf8')
  await fs.promises.writeFile(path.join(pythonRoot, 'python3.cmd'), '@"%~dp0python.exe" %*\r\n', 'ascii')
  const marker = path.join(temporary, 'python-ready')
  await fs.promises.writeFile(marker, 'ready')
}

async function preparePythonPackages(temporary) {
  const sitePackages = path.join(pythonRoot, 'Lib', 'site-packages')
  const packages = [
    ['requests==2.34.2', 'requests-2.34.2.dist-info'],
    ['beautifulsoup4==4.15.0', 'beautifulsoup4-4.15.0.dist-info'],
    ['lxml==6.1.3', 'lxml-6.1.3.dist-info'],
    ['python-dateutil==2.9.0.post0', 'python_dateutil-2.9.0.post0.dist-info'],
    ['PyYAML==6.0.3', 'pyyaml-6.0.3.dist-info'],
    ['Pillow==12.3.0', 'pillow-12.3.0.dist-info'],
    ['numpy==2.4.6', 'numpy-2.4.6.dist-info'],
    ['pandas==2.3.3', 'pandas-2.3.3.dist-info'],
    ['openpyxl==3.1.5', 'openpyxl-3.1.5.dist-info'],
    ['matplotlib==3.11.2', 'matplotlib-3.11.2.dist-info'],
  ]
  if (packages.every(([, marker]) => fs.existsSync(path.join(sitePackages, marker)))) return
  const wheelRoot = path.join(temporary, 'python-wheels')
  await fs.promises.mkdir(wheelRoot, { recursive: true })
  console.log('Downloading Windows CPython 3.11 library wheels')
  const args = [
    '-m', 'pip', 'download', '--disable-pip-version-check', '--no-input',
    '--dest', wheelRoot, '--platform', 'win_amd64', '--python-version', '3.11',
    '--implementation', 'cp', '--abi', 'cp311', '--only-binary=:all:',
    ...packages.map(([specifier]) => specifier),
  ]
  const indexes = [...new Set([process.env.PIP_INDEX_URL || 'https://pypi.org/simple', 'https://mirrors.aliyun.com/pypi/simple/'])]
  let downloadError
  for (const indexUrl of indexes) {
    try {
      await execFileAsync(process.env.PYTHON || 'python3', args, {
        timeout: 900000,
        maxBuffer: 16 * 1024 * 1024,
        windowsHide: true,
        env: { ...process.env, PIP_INDEX_URL: indexUrl, PIP_TIMEOUT: process.env.PIP_TIMEOUT || '120', PIP_RETRIES: process.env.PIP_RETRIES || '8' },
      })
      downloadError = undefined
      break
    } catch (error) {
      downloadError = error
      if (indexUrl !== indexes.at(-1)) console.warn(`PyPI 源下载失败，改用镜像：${indexUrl}`)
    }
  }
  if (downloadError) {
    const detail = downloadError.stderr || downloadError.message || String(downloadError)
    throw new Error(`无法下载 Windows Python 常用库，请通过 PYTHON 指定可用的 Python 3：${detail}`)
  }
  const wheels = (await fs.promises.readdir(wheelRoot)).filter((name) => name.endsWith('.whl')).sort()
  if (!wheels.length) throw new Error('Windows Python 常用库下载结果为空')
  await fs.promises.mkdir(sitePackages, { recursive: true })
  for (const wheel of wheels) {
    await extractZip(await fs.promises.readFile(path.join(wheelRoot, wheel)), sitePackages)
  }
  const missing = packages.filter(([, marker]) => !fs.existsSync(path.join(sitePackages, marker))).map(([specifier]) => specifier)
  if (missing.length) throw new Error(`Windows Python 常用库不完整：${missing.join(', ')}`)
}

async function prepareNode() {
  if (fs.existsSync(path.join(nodeRoot, 'node.exe'))) return
  await fs.promises.rm(nodeRoot, { recursive: true, force: true })
  await fs.promises.mkdir(nodeRoot, { recursive: true })
  const archive = await download('https://nodejs.org/dist/v22.23.1/node-v22.23.1-win-x64.zip')
  await extractZip(archive, nodeRoot, true)
}

async function prepareIcon() {
  const target = path.join(resources, 'icon.ico')
  if (fs.existsSync(target)) return
  await fs.promises.writeFile(target, await pngToIco(path.join(resources, 'icon.png')))
}

async function prepareNativeModules(temporary) {
  const target = path.join(root, 'node_modules', '@napi-rs', 'canvas-win32-x64-msvc')
  if (fs.existsSync(path.join(target, 'skia.win32-x64-msvc.node'))) return
  const destination = path.join(temporary, 'native-canvas')
  const archive = path.join(destination, 'canvas-win32-x64-msvc.tgz')
  await fs.promises.mkdir(destination, { recursive: true })
  await fs.promises.writeFile(archive, await download('https://registry.npmjs.org/@napi-rs/canvas-win32-x64-msvc/-/canvas-win32-x64-msvc-0.1.80.tgz'))
  await extractTar({ file: archive, cwd: destination })
  await fs.promises.rm(target, { recursive: true, force: true })
  await fs.promises.mkdir(path.dirname(target), { recursive: true })
  await fs.promises.cp(path.join(destination, 'package'), target, { recursive: true })
}

async function prepareFont(temporary) {
  const font = path.join(fontRoot, 'NotoSerifSC-Regular.ttf')
  const license = path.join(fontRoot, 'OFL.txt')
  if (fs.existsSync(font) && fs.existsSync(license)) return
  await fs.promises.mkdir(fontRoot, { recursive: true })
  const destination = path.join(temporary, 'noto-font')
  const archive = path.join(destination, 'noto-serif-sc.tgz')
  await fs.promises.mkdir(destination, { recursive: true })
  await fs.promises.writeFile(archive, await download('https://registry.npmjs.org/@expo-google-fonts/noto-serif-sc/-/noto-serif-sc-0.4.4.tgz'))
  await extractTar({ file: archive, cwd: destination }, ['package/400Regular/NotoSerifSC_400Regular.ttf', 'package/LICENSE_FONT'])
  await fs.promises.copyFile(path.join(destination, 'package', '400Regular', 'NotoSerifSC_400Regular.ttf'), font)
  await fs.promises.copyFile(path.join(destination, 'package', 'LICENSE_FONT'), license)
}

const temporary = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wbmax-windows-runtimes-'))
try {
  await fs.promises.mkdir(resources, { recursive: true })
  await Promise.all([preparePython(temporary).then(() => preparePythonPackages(temporary)), prepareNode(), prepareIcon(), prepareFont(temporary), prepareNativeModules(temporary)])
  console.log('Windows x64 runtimes are ready')
} finally {
  await fs.promises.rm(temporary, { recursive: true, force: true })
}
