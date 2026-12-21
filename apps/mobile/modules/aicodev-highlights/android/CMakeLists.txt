cmake_minimum_required(VERSION 3.22.1)

project(aicodevhighlights LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(AICODEV_HIGHLIGHTS_ROOT "${CMAKE_SOURCE_DIR}/..")

add_library(
  aicodevhighlights SHARED
  src/main/cpp/cpp-adapter.cpp
  "${AICODEV_HIGHLIGHTS_ROOT}/cpp/HybridAICodevHighlights.cpp"
  "${AICODEV_HIGHLIGHTS_ROOT}/cpp/Utf16ToUtf8.cpp"
  "${AICODEV_HIGHLIGHTS_ROOT}/cpp/aicodev_highlights.c"
  "${AICODEV_HIGHLIGHTS_ROOT}/Vendor/highlights/highlights.c"
  "${AICODEV_HIGHLIGHTS_ROOT}/Vendor/wasm2c/wasm-rt-impl.c"
  "${AICODEV_HIGHLIGHTS_ROOT}/Vendor/wasm2c/wasm-rt-mem-impl.c"
)

include(${CMAKE_SOURCE_DIR}/../nitrogen/generated/android/aicodevhighlights+autolinking.cmake)

target_include_directories(
  aicodevhighlights
  PRIVATE "${AICODEV_HIGHLIGHTS_ROOT}/cpp" "${AICODEV_HIGHLIGHTS_ROOT}/Vendor"
          "${AICODEV_HIGHLIGHTS_ROOT}/Vendor/highlights" "${AICODEV_HIGHLIGHTS_ROOT}/Vendor/wasm2c"
)

# Plain malloc memory with explicit bounds checks: no guard-page signal
# handlers competing with ART's.
target_compile_definitions(
  aicodevhighlights PRIVATE WASM_RT_USE_MMAP=0 WASM_RT_MEMCHECK_BOUNDS_CHECK=1
                       WASM_RT_SKIP_SIGNAL_RECOVERY=1
)

# The lexers are generated code; keep them fast in debug builds too.
target_compile_options(aicodevhighlights PRIVATE -O2)

target_link_options(
  aicodevhighlights PRIVATE "-Wl,-z,common-page-size=16384" "-Wl,-z,max-page-size=16384"
)
