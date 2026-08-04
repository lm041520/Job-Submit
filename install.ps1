$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot

$ForceInstall = $args -contains '-Force' -or $args -contains '/force'
$ToolsDir = Join-Path $PSScriptRoot '.tools'
$PortableNodeRoot = Join-Path $ToolsDir 'node'

function Pause-Exit([int]$Code = 0) {
  Write-Host ''
  Write-Host '按任意键关闭窗口...' -ForegroundColor Yellow
  try { $null = $Host.UI.RawUI.ReadKey('NoEcho,IncludeKeyDown') } catch { Read-Host '按回车关闭' }
  exit $Code
}

function Refresh-Path {
  $machine = [System.Environment]::GetEnvironmentVariable('Path', 'Machine')
  $user = [System.Environment]::GetEnvironmentVariable('Path', 'User')
  $parts = @()
  if ($machine) { $parts += $machine }
  if ($user) { $parts += $user }
  if (Test-Path -LiteralPath $PortableNodeRoot) { $parts = @($PortableNodeRoot) + $parts }
  $env:Path = ($parts -join ';')
}

function Test-NodeReady {
  Refresh-Path
  $nodeCmd = Get-Command node -ErrorAction SilentlyContinue
  $npmCmd = Get-Command npm -ErrorAction SilentlyContinue
  if (-not $nodeCmd -or -not $npmCmd) { return $false }
  & node (Join-Path $PSScriptRoot 'scripts\check-node-version.js')
  return ($LASTEXITCODE -eq 0)
}

function Get-NodeLtsVersion {
  try {
    $index = Invoke-RestMethod -Uri 'https://nodejs.org/dist/index.json' -TimeoutSec 30
    $lts = $index | Where-Object { $_.lts -ne $false } | Select-Object -First 1
    if ($lts -and $lts.version) { return $lts.version.TrimStart('v') }
  } catch {
    Write-Host "读取 Node 版本列表失败，将使用备用版本。($($_.Exception.Message))" -ForegroundColor DarkYellow
  }
  return '22.17.0'
}

function Install-PortableNode {
  Write-Host '== 未检测到可用 Node.js，开始自动下载便携版 ==' -ForegroundColor Cyan
  Write-Host '说明：不会修改系统设置，仅下载到项目内 .tools/node/（约 30–50MB）'
  Write-Host ''

  $arch = if ($env:PROCESSOR_ARCHITECTURE -match 'ARM64') { 'arm64' } else { 'x64' }
  $version = Get-NodeLtsVersion
  $folderName = "node-v$version-win-$arch"
  $zipName = "$folderName.zip"
  $url = "https://nodejs.org/dist/v$version/$zipName"
  $zipPath = Join-Path $ToolsDir $zipName
  $extractDir = Join-Path $ToolsDir $folderName

  New-Item -ItemType Directory -Force -Path $ToolsDir | Out-Null
  if (Test-Path -LiteralPath $PortableNodeRoot) {
    Remove-Item -LiteralPath $PortableNodeRoot -Recurse -Force
  }
  if (Test-Path -LiteralPath $extractDir) {
    Remove-Item -LiteralPath $extractDir -Recurse -Force
  }

  Write-Host "下载: $url"
  try {
    Invoke-WebRequest -Uri $url -OutFile $zipPath -UseBasicParsing
  } catch {
    throw "下载 Node.js 失败：$($_.Exception.Message)`n请检查网络，或手动安装: https://nodejs.org/"
  }

  Write-Host '解压中...'
  Expand-Archive -LiteralPath $zipPath -DestinationPath $ToolsDir -Force
  if (-not (Test-Path -LiteralPath (Join-Path $extractDir 'node.exe'))) {
    throw '解压后未找到 node.exe，自动安装失败'
  }

  Move-Item -LiteralPath $extractDir -Destination $PortableNodeRoot
  Remove-Item -LiteralPath $zipPath -Force -ErrorAction SilentlyContinue
  Refresh-Path

  if (-not (Test-NodeReady)) {
    throw '便携版 Node.js 已下载，但当前窗口仍无法调用 node/npm'
  }

  Write-Host "已安装便携 Node: $(node -v) / npm $(npm -v)" -ForegroundColor Green
  Write-Host ''
}

Write-Host '== Job Submit 一键安装与构建 ==' -ForegroundColor Cyan
Write-Host "目录: $PWD"
Write-Host ''

try {
  if (-not (Test-NodeReady)) {
    Install-PortableNode
  } else {
    Refresh-Path
  }

  Write-Host "node: $(node -v)"
  Write-Host "npm:  $(npm -v)"
  if ($env:Path -like "*$PortableNodeRoot*") {
    Write-Host '来源: 项目内便携版 (.tools/node)'
  } else {
    Write-Host '来源: 系统已安装'
  }
  Write-Host ''

  $nm = Join-Path $PWD 'node_modules'
  $binDir = Join-Path $nm '.bin'
  $hasNodeModules = Test-Path -LiteralPath $nm
  $hasBin = (Test-Path -LiteralPath (Join-Path $binDir 'tsc.cmd')) -or
    (Test-Path -LiteralPath (Join-Path $binDir 'tsc'))
  $pkgCount = 0
  if ($hasNodeModules) {
    $pkgCount = @(Get-ChildItem -LiteralPath $nm -Force -ErrorAction SilentlyContinue).Count
  }

  $depsReady = -not $ForceInstall -and $hasNodeModules -and $hasBin -and $pkgCount -gt 0

  if ($depsReady) {
    Write-Host "== 跳过依赖安装：已有完整依赖（node_modules ${pkgCount} 项，含 .bin）==" -ForegroundColor Yellow
    Write-Host '不会执行 npm ci / npm install。'
    Write-Host '若要强制重装：删除 node_modules 文件夹后，再双击「一键安装依赖.bat」。'
  } else {
    if ($hasNodeModules -and -not $hasBin) {
      Write-Host '== 检测到依赖不完整（缺少 node_modules/.bin），重新安装 ==' -ForegroundColor DarkYellow
    } elseif ($ForceInstall) {
      Write-Host '== 强制重装依赖 ==' -ForegroundColor Cyan
    }
    if (Test-Path -LiteralPath (Join-Path $PWD 'package-lock.json')) {
      Write-Host '== 安装依赖: npm ci ==' -ForegroundColor Cyan
      npm ci
    } else {
      Write-Host '== 安装依赖: npm install ==' -ForegroundColor Cyan
      npm install
    }
    if ($LASTEXITCODE -ne 0) { throw "依赖安装失败 (exit=$LASTEXITCODE)" }
  }

  Write-Host ''
  Write-Host '== 运行测试: npm test ==' -ForegroundColor Cyan
  npm test
  if ($LASTEXITCODE -ne 0) { throw "测试失败 (exit=$LASTEXITCODE)" }

  Write-Host ''
  Write-Host '== 构建: npm run build ==' -ForegroundColor Cyan
  npm run build
  if ($LASTEXITCODE -ne 0) { throw "构建失败 (exit=$LASTEXITCODE)" }
} catch {
  Write-Host ''
  Write-Host "[错误] $_" -ForegroundColor Red
  Pause-Exit 1
}

Write-Host ''
Write-Host '完成！依赖安装、测试和构建均已通过。' -ForegroundColor Green
Write-Host ''
Write-Host '接下来请按下面步骤加载扩展：' -ForegroundColor Cyan
Write-Host '  1. 打开 Chrome 地址栏输入 chrome://extensions/'
Write-Host '     （Edge 则输入 edge://extensions/）'
Write-Host '  2. 打开右上角「开发者模式」'
Write-Host '  3. 点击「加载未打包的扩展程序」'
Write-Host '     （有的浏览器写的是「加载已解压的扩展程序」，点同一个按钮即可）'
Write-Host '  4. 选择下面这个文件夹（注意是 dist，不是项目根目录）：'
Write-Host "     $(Join-Path $PWD 'dist')" -ForegroundColor Yellow
Write-Host '  5. 加载成功后，把 Job Submit 固定到浏览器工具栏即可使用'
Pause-Exit 0
