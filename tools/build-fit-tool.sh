#!/bin/sh
# Builds and checks the small memory tool (llama-fit-params) on Linux and macOS.
# It is compiled for the processor only, as one self-contained program.
#
#   sh tools/build-fit-tool.sh build <system> <engine source folder> <output folder>
#   sh tools/build-fit-tool.sh check <output folder>
#
#   <system> = linux-x64, linux-arm64, macos-arm64 or macos-x64
#
# The engine source is https://github.com/aiddevgen-dev/aidevgen-engine at a release tag.
# Needs cmake, a C and C++ compiler and, for the check, curl.
set -eu

TINY_MODEL_URL="https://huggingface.co/ggml-org/models/resolve/main/tinyllamas/stories260K.gguf"

usage() {
  echo "use: $0 build <system> <engine source folder> <output folder>"
  echo "     $0 check <output folder>"
  exit 2
}

build() {
  [ $# -eq 3 ] || usage
  system="$1"
  src="$2"
  out="$3"
  build_dir="${BUILD_DIR:-${out}-build}"

  # Options every system shares. No web library, no graphics cards, no OpenMP.
  set -- \
    -DCMAKE_BUILD_TYPE=Release \
    -DBUILD_SHARED_LIBS=OFF \
    -DLLAMA_BUILD_COMMON=ON -DLLAMA_BUILD_TOOLS=ON -DLLAMA_BUILD_SERVER=OFF \
    -DLLAMA_BUILD_TESTS=OFF -DLLAMA_BUILD_EXAMPLES=OFF -DLLAMA_BUILD_APP=OFF \
    -DLLAMA_BUILD_UI=OFF -DLLAMA_USE_PREBUILT_UI=OFF \
    -DLLAMA_OPENSSL=OFF -DLLAMA_BUILD_LIBRESSL=OFF -DLLAMA_BUILD_BORINGSSL=OFF \
    -DGGML_NATIVE=OFF -DGGML_BACKEND_DL=OFF -DGGML_CPU_ALL_VARIANTS=OFF \
    -DGGML_OPENMP=OFF -DGGML_CUDA=OFF -DGGML_VULKAN=OFF -DGGML_METAL=OFF

  # On Intel/AMD processors, leave out the optional instruction sets so the program starts anywhere.
  case "$system" in
    linux-x64 | macos-x64)
      set -- "$@" \
        -DGGML_SSE42=OFF -DGGML_AVX=OFF -DGGML_AVX2=OFF -DGGML_AVX512=OFF \
        -DGGML_FMA=OFF -DGGML_F16C=OFF -DGGML_BMI2=OFF
      ;;
  esac

  case "$system" in
    linux-x64 | linux-arm64)
      set -- "$@" "-DCMAKE_EXE_LINKER_FLAGS=-static-libstdc++ -static-libgcc"
      jobs="$(nproc)"
      ;;
    macos-arm64)
      set -- "$@" -DCMAKE_OSX_DEPLOYMENT_TARGET=13.3 -DCMAKE_OSX_ARCHITECTURES=arm64
      jobs="$(sysctl -n hw.logicalcpu)"
      ;;
    macos-x64)
      set -- "$@" -DCMAKE_OSX_DEPLOYMENT_TARGET=13.3 -DCMAKE_OSX_ARCHITECTURES=x86_64
      jobs="$(sysctl -n hw.logicalcpu)"
      ;;
    *)
      echo "unknown system: $system"
      exit 2
      ;;
  esac

  cmake -S "$src" -B "$build_dir" "$@"
  cmake --build "$build_dir" --target llama-fit-params -j "$jobs"

  mkdir -p "$out"
  cp "$build_dir/bin/llama-fit-params" "$out/llama-fit-params"
  cp "$src/LICENSE" "$out/LICENSE"
  (
    cd "$out"
    if command -v sha256sum >/dev/null 2>&1; then
      sha256sum llama-fit-params LICENSE > SHA256.txt
    else
      shasum -a 256 llama-fit-params LICENSE > SHA256.txt
    fi
    cat SHA256.txt
  )
}

check() {
  [ $# -eq 1 ] || usage
  tool="$(cd "$1" && pwd)/llama-fit-params"
  chmod +x "$tool"

  echo "--- shared libraries the program needs"
  if [ "$(uname -s)" = Darwin ]; then
    otool -L "$tool"
  else
    ldd "$tool" || true
  fi

  echo "--- start it with a tiny public model"
  work="$(mktemp -d)"
  curl -L --fail --retry 3 -o "$work/tiny.gguf" "$TINY_MODEL_URL"
  code=0
  "$tool" -m "$work/tiny.gguf" -fa on -np 1 -ngl 0 -dev none -fitp on -v \
    > "$work/out.txt" 2> "$work/log.txt" || code=$?
  # the full log is long: the last lines say what happened
  tail -n 40 "$work/log.txt"
  echo "--- its answer"
  cat "$work/out.txt"
  answer="$(cat "$work/out.txt")"
  rm -rf "$work"
  if [ "$code" -ne 0 ]; then
    echo "the memory tool did not run (exit code $code)"
    exit 1
  fi
  if [ -z "$answer" ]; then
    echo "the memory tool ran but gave no answer"
    exit 1
  fi
  echo "the memory tool runs"
}

[ $# -ge 1 ] || usage
mode="$1"
shift
case "$mode" in
  build) build "$@" ;;
  check) check "$@" ;;
  *) usage ;;
esac
