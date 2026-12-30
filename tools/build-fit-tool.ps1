# Builds and checks the small memory tool (llama-fit-params.exe) on Windows, 64-bit Intel/AMD.
# It is compiled for the processor only, as one self-contained program.
#
#   .\tools\build-fit-tool.ps1 build <engine source folder> <output folder>
#   .\tools\build-fit-tool.ps1 check <output folder>
#
# The engine source is https://github.com/aiddevgen-dev/aidevgen-engine at a release tag.
# Needs cmake and Visual Studio with the C++ tools.
param(
    [Parameter(Mandatory = $true, Position = 0)][ValidateSet('build', 'check')][string]$Mode,
    [Parameter(Mandatory = $true, Position = 1)][string]$First,
    [Parameter(Position = 2)][string]$Second
)

$ErrorActionPreference = 'Stop'
$TinyModelUrl = 'https://huggingface.co/ggml-org/models/resolve/main/tinyllamas/stories260K.gguf'

function Assert-LastExit([string]$What) {
    if ($LASTEXITCODE -ne 0) { throw "$What failed (exit code $LASTEXITCODE)" }
}

if ($Mode -eq 'build') {
    if (-not $Second) { throw 'use: build-fit-tool.ps1 build <engine source folder> <output folder>' }
    $src = (Resolve-Path -LiteralPath $First).Path
    $out = $Second
    $buildDir = if ($env:BUILD_DIR) { $env:BUILD_DIR } else { "$out-build" }

    $options = @(
        '-DCMAKE_MSVC_RUNTIME_LIBRARY=MultiThreaded'
        '-DBUILD_SHARED_LIBS=OFF'
        '-DLLAMA_BUILD_COMMON=ON', '-DLLAMA_BUILD_TOOLS=ON', '-DLLAMA_BUILD_SERVER=OFF'
        '-DLLAMA_BUILD_TESTS=OFF', '-DLLAMA_BUILD_EXAMPLES=OFF', '-DLLAMA_BUILD_APP=OFF'
        '-DLLAMA_BUILD_UI=OFF', '-DLLAMA_USE_PREBUILT_UI=OFF'
        '-DLLAMA_OPENSSL=OFF', '-DLLAMA_BUILD_LIBRESSL=OFF', '-DLLAMA_BUILD_BORINGSSL=OFF'
        '-DGGML_NATIVE=OFF', '-DGGML_BACKEND_DL=OFF', '-DGGML_CPU_ALL_VARIANTS=OFF'
        '-DGGML_OPENMP=OFF', '-DGGML_CUDA=OFF', '-DGGML_VULKAN=OFF', '-DGGML_METAL=OFF'
        # leave out the optional instruction sets so the program starts on any 64-bit processor
        # (with Microsoft's compiler, FMA and F16C come only with AVX2, so they have no option of their own)
        '-DGGML_SSE42=OFF', '-DGGML_AVX=OFF', '-DGGML_AVX2=OFF', '-DGGML_AVX512=OFF', '-DGGML_BMI2=OFF'
    )

    & cmake -S $src -B $buildDir -A x64 @options
    Assert-LastExit 'cmake setup'
    & cmake --build $buildDir --config Release --target llama-fit-params --parallel $env:NUMBER_OF_PROCESSORS
    Assert-LastExit 'compile'

    New-Item -ItemType Directory -Force -Path $out | Out-Null
    Copy-Item -LiteralPath (Join-Path $buildDir 'bin\Release\llama-fit-params.exe') -Destination $out
    Copy-Item -LiteralPath (Join-Path $src 'LICENSE') -Destination $out
    $lines = foreach ($name in 'llama-fit-params.exe', 'LICENSE') {
        $hash = (Get-FileHash -LiteralPath (Join-Path $out $name) -Algorithm SHA256).Hash.ToLower()
        "$hash  $name"
    }
    $lines | Set-Content -LiteralPath (Join-Path $out 'SHA256.txt') -Encoding ascii
    $lines
    exit 0
}

$tool = (Resolve-Path -LiteralPath (Join-Path $First 'llama-fit-params.exe')).Path

Write-Host '--- DLL files the program needs'
$vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
$dumpbin = $null
if (Test-Path -LiteralPath $vswhere) {
    $dumpbin = & $vswhere -latest -products * -find 'VC\Tools\MSVC\**\bin\Hostx64\x64\dumpbin.exe' | Select-Object -First 1
}
if ($dumpbin) { & $dumpbin /nologo /dependents $tool } else { Write-Host 'dumpbin not found; list skipped' }

Write-Host '--- start it with a tiny public model'
$work = Join-Path ([System.IO.Path]::GetTempPath()) ([System.IO.Path]::GetRandomFileName())
New-Item -ItemType Directory -Path $work | Out-Null
$model = Join-Path $work 'tiny.gguf'
$log = Join-Path $work 'log.txt'
& curl.exe -L --fail --retry 3 -o $model $TinyModelUrl
Assert-LastExit 'model download'

# the program writes its report to the error stream; that must not stop this script
$ErrorActionPreference = 'Continue'
$answer = & $tool -m $model -fa on -np 1 -ngl 0 -dev none -fitp on -v 2> $log
$code = $LASTEXITCODE
# the full log is long: the last lines say what happened
Get-Content -LiteralPath $log -Tail 40
Write-Host '--- its answer'
$answer
Remove-Item -LiteralPath $work -Recurse -Force
if ($code -ne 0) {
    Write-Host "the memory tool did not run (exit code $code)"
    exit 1
}
if (-not "$answer".Trim()) {
    Write-Host 'the memory tool ran but gave no answer'
    exit 1
}
Write-Host 'the memory tool runs'
exit 0
