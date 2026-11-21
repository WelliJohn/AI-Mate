/*
 * Copyright (c) 2026 AI Mate
 * Author: wellijohn1991@gmail.com
 *
 * Licensed under the Apache License, Version 2.0.
 * For commercial licensing, contact: wellijohn1991@gmail.com
 * Note: "AI Mate" and logo are trademarks, not licensed by Apache 2.0.
 */

/**
 * 生成调用 Windows 内置 OCR（Windows.Media.Ocr / WinRT）的 PowerShell 脚本。
 *
 * 特点：
 *  - 完全离线，使用系统随附 OCR 引擎与已安装语言包，无需第三方依赖；
 *  - 图片走 SoftwareBitmap 识别；PDF 先用 Windows.Data.Pdf 逐页渲染为位图再识别；
 *  - 结果以单行 JSON 打印到 stdout，形状与 mac vision-ocr 对齐：{ "text": "..." }
 *    或 { "pages": [ { "text": "..." } ] }，由上层 parseVisionOcrText 统一解析；
 *  - 用普通单引号字符串数组拼接（避免 JS 模板字符串与 PowerShell 反引号转义冲突），
 *    输入路径经单引号转义后嵌入，脚本以 -ExecutionPolicy Bypass -File 运行。
 */
export function buildWindowsOcrScript(target: string, pages: number[]): string {
  const escapedTarget = target.replace(/'/g, "''")
  const pageList = pages.length ? `@(${pages.join(',')})` : '@()'
  const nl = '\n'
  const lines = [
    "$ErrorActionPreference = 'Stop'",
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    'Add-Type -AssemblyName System.Runtime.WindowsRuntime',
    '',
    'function Await($Async, $ResultType) {',
    '  $asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {',
    "    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and",
    "    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'",
    '  } | Select-Object -First 1',
    '  $task = $asTask.MakeGenericMethod($ResultType).Invoke($null, @($Async))',
    '  $task.Wait()',
    '  $task.Result',
    '}',
    '',
    'function Await-Action($Async) {',
    '  # IAsyncAction 无返回值，用 AsTask().Wait() 同步等待；扩展方法经 WindowsRuntimeSystemExtensions 解析。',
    '  $asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {',
    "    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and",
    "    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction'",
    '  } | Select-Object -First 1',
    '  $task = $asTask.Invoke($null, @($Async))',
    '  $task.Wait()',
    '}',
    '',
    'function Load-Bitmap($Path) {',
    '  $uri = [Windows.Foundation.Uri]::new([System.Uri]::new($Path).AbsoluteUri)',
    '  $file = Await ([Windows.Storage.StorageFile]::GetFileFromApplicationUriAsync($uri)) ([Windows.Storage.StorageFile])',
    '  $stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])',
    '  $bitmap = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])',
    '  $software = Await ($bitmap.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])',
    '  $stream.Dispose()',
    '  return $software',
    '}',
    '',
    'function Ocr-Bitmap($Bitmap) {',
    '  $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()',
    "  if ($null -eq $engine) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage('en-US') }",
    "  if ($null -eq $engine) { throw 'Windows OCR engine unavailable' }",
    '  $result = Await ($engine.RecognizeAsync($Bitmap)) ([Windows.Media.Ocr.OcrResult])',
    "  return ($result.Lines | ForEach-Object { $_.Text }) -join [Environment]::NewLine",
    '}',
    '',
    `$target = '${escapedTarget}'`,
    `$requestedPages = ${pageList}`,
    " $isPdf = [System.IO.Path]::GetExtension($target).ToLower() -eq '.pdf'",
    '$outputs = @()',
    '',
    'if ($isPdf) {',
    '  $uri = [Windows.Foundation.Uri]::new([System.Uri]::new($target).AbsoluteUri)',
    '  $file = Await ([Windows.Storage.StorageFile]::GetFileFromApplicationUriAsync($uri)) ([Windows.Storage.StorageFile])',
    '  $pdfStream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])',
    '  $pdf = Await ([Windows.Data.Pdf.PdfDocument]::LoadFromStreamAsync($pdfStream)) ([Windows.Data.Pdf.PdfDocument])',
    '  $total = $pdf.PageCount',
    '  if ($requestedPages.Count -eq 0) {',
    '    $max = [Math]::Min(20, $total)',
    '    $requestedPages = 1..$max',
    '  }',
    '  foreach ($pageNo in $requestedPages) {',
    '    if ($pageNo -lt 1 -or $pageNo -gt $total) { continue }',
    '    $page = $pdf.GetPage($pageNo - 1)',
    '    $mem = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream',
    '    Await-Action ($page.RenderToStreamAsync($mem))',
    '    $mem.Seek(0) | Out-Null',
    '    $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($mem)) ([Windows.Graphics.Imaging.BitmapDecoder])',
    '    $bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])',
    '    $outputs += [PSCustomObject]@{ text = (Ocr-Bitmap $bitmap) }',
    '    $mem.Dispose()',
    '  }',
    '  $pdfStream.Dispose()',
    '  $payload = [PSCustomObject]@{ pages = $outputs }',
    '} else {',
    '  $bitmap = Load-Bitmap $target',
    '  $text = Ocr-Bitmap $bitmap',
    '  $payload = [PSCustomObject]@{ text = $text }',
    '}',
    '',
    '$json = $payload | ConvertTo-Json -Compress -Depth 6',
    '[Console]::Out.Write($json)',
  ]
  return lines.join(nl) + nl
}
