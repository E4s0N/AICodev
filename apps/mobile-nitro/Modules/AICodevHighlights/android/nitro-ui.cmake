set(AICodevH_LEXER "${CMAKE_CURRENT_LIST_DIR}/../lexer")

add_library(AICodevHighlightsLexer STATIC
  "${AICodevH_LEXER}/aicodev_highlights.c"
  "${AICodevH_LEXER}/Vendor/highlights/highlights.c"
  "${AICodevH_LEXER}/Vendor/wasm2c/wasm-rt-impl.c"
  "${AICodevH_LEXER}/Vendor/wasm2c/wasm-rt-mem-impl.c"
)

set_target_properties(AICodevHighlightsLexer PROPERTIES
  C_STANDARD 99
  C_EXTENSIONS ON
)

target_include_directories(AICodevHighlightsLexer
  PUBLIC "${AICodevH_LEXER}/include"
  PRIVATE
    "${AICodevH_LEXER}"
    "${AICodevH_LEXER}/Vendor"
    "${AICodevH_LEXER}/Vendor/highlights"
    "${AICodevH_LEXER}/Vendor/wasm2c"
)

# Plain malloc memory with explicit bounds checks: no guard-page signal handlers competing with ART.
target_compile_definitions(AICodevHighlightsLexer PRIVATE
  WASM_RT_USE_MMAP=0
  WASM_RT_MEMCHECK_BOUNDS_CHECK=1
  WASM_RT_SKIP_SIGNAL_RECOVERY=1
)

# Generated lexers are several times slower unoptimized, so Debug builds use -O2 too.
target_compile_options(AICodevHighlightsLexer PRIVATE -O2)

target_link_libraries(AICodevHighlights AICodevHighlightsLexer)
