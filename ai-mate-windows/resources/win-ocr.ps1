param(
  [Parameter(Mandatory = $true)][string]$InputPath,
  [string]$Pages = ''
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime

[void][Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
[void][Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime]
[void][Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType = WindowsRuntime]
[void][Windows.Graphics.Imaging.BitmapTransform, Windows.Graphics.Imaging, ContentType = WindowsRuntime]
[void][Windows.Media.Ocr.OcrEngine, Windows.Media.Ocr, ContentType = WindowsRuntime]
[void][Windows.Data.Pdf.PdfDocument, Windows.Data.Pdf, ContentType = WindowsRuntime]
[void][Windows.Data.Pdf.PdfPageRenderOptions, Windows.Data.Pdf, ContentType = WindowsRuntime]

$script:asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetGenericArguments().Count -eq 1 -and $_.GetParameters().Count -eq 1
} | Select-Object -First 1
$script:asAction = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and -not $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.FullName -eq 'Windows.Foundation.IAsyncAction'
} | Select-Object -First 1

function Await-Operation($Operation, [Type]$ResultType) {
  $task = $script:asTask.MakeGenericMethod($ResultType).Invoke($null, @($Operation))
  [void]$task.Wait()
  return $task.Result
}

function Await-Action($Operation) {
  $task = $script:asAction.Invoke($null, @($Operation))
  [void]$task.Wait()
}

function Recognize-Stream($Stream, $Engine) {
  $decoder = Await-Operation ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($Stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $largestSide = [Math]::Max($decoder.PixelWidth, $decoder.PixelHeight)
  if ($largestSide -gt $Engine.MaxImageDimension) {
    $scale = $Engine.MaxImageDimension / [double]$largestSide
    $transform = New-Object Windows.Graphics.Imaging.BitmapTransform
    $transform.ScaledWidth = [uint32][Math]::Max(1, [Math]::Floor($decoder.PixelWidth * $scale))
    $transform.ScaledHeight = [uint32][Math]::Max(1, [Math]::Floor($decoder.PixelHeight * $scale))
    $bitmap = Await-Operation ($decoder.GetSoftwareBitmapAsync(
      [Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8,
      [Windows.Graphics.Imaging.BitmapAlphaMode]::Premultiplied,
      $transform,
      [Windows.Graphics.Imaging.ExifOrientationMode]::IgnoreExifOrientation,
      [Windows.Graphics.Imaging.ColorManagementMode]::DoNotColorManage
    )) ([Windows.Graphics.Imaging.SoftwareBitmap])
  } else {
    $bitmap = Await-Operation ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
  }
  try {
    $result = Await-Operation ($Engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
    return @($result.Lines | ForEach-Object { $_.Text }) -join "`n"
  } finally {
    $bitmap.Dispose()
  }
}

try {
  $resolvedPath = (Resolve-Path -LiteralPath $InputPath).Path
  $file = Await-Operation ([Windows.Storage.StorageFile]::GetFileFromPathAsync($resolvedPath)) ([Windows.Storage.StorageFile])
  $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
  if ($null -eq $engine) {
    throw 'No Windows OCR language is installed. Install an OCR language in Windows Settings.'
  }
  $results = @()
  $requestedPages = @()
  if ($Pages) { $requestedPages = @($Pages.Split(',') | ForEach-Object { [int]$_ }) }
  if ([IO.Path]::GetExtension($resolvedPath).ToLowerInvariant() -eq '.pdf') {
    $document = Await-Operation ([Windows.Data.Pdf.PdfDocument]::LoadFromFileAsync($file)) ([Windows.Data.Pdf.PdfDocument])
    $pageCount = [int]$document.PageCount
    $selected = if ($requestedPages.Count) { $requestedPages } else { 1..([Math]::Min($pageCount, 20)) }
    foreach ($number in $selected) {
      if ($number -lt 1 -or $number -gt $pageCount) { throw "Invalid PDF page: $number" }
      $page = $document.GetPage([uint32]($number - 1))
      $memory = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
      try {
        $options = New-Object Windows.Data.Pdf.PdfPageRenderOptions
        $options.DestinationWidth = [uint32][Math]::Min(4096, [Math]::Ceiling($page.Size.Width * 2.5))
        $options.DestinationHeight = [uint32][Math]::Min(4096, [Math]::Ceiling($page.Size.Height * 2.5))
        Await-Action ($page.RenderToStreamAsync($memory, $options))
        $memory.Seek(0)
        $text = Recognize-Stream $memory $engine
        $results += [ordered]@{ page = $number; text = $text }
      } finally {
        $memory.Dispose()
        $page.Dispose()
      }
    }
  } else {
    if ($requestedPages.Count -and -not ($requestedPages.Count -eq 1 -and $requestedPages[0] -eq 1)) { throw 'Images only support page 1.' }
    $stream = Await-Operation ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
    try {
      $text = Recognize-Stream $stream $engine
      $results += [ordered]@{ page = 1; text = $text }
    } finally {
      $stream.Dispose()
    }
  }
  $output = [ordered]@{
    engine = 'Windows OCR'
    local = $true
    pages = $results
    text = @($results | ForEach-Object { $_.text }) -join "`n`n"
  }
  [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
  [Console]::Out.Write((ConvertTo-Json $output -Depth 6 -Compress))
} catch {
  [Console]::Error.WriteLine("OCR failed: $($_.Exception.Message)")
  exit 1
}
