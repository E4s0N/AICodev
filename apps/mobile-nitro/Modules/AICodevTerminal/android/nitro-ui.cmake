set(AICODEV_REPO_ROOT "${CMAKE_CURRENT_LIST_DIR}/../../../../..")
set(AICODEV_GHOSTTY_JNILIBS "${AICODEV_REPO_ROOT}/apps/mobile/modules/aicodev-terminal/android/src/main/jniLibs")

add_library(aicodev-ghostty-vt SHARED IMPORTED)
set_target_properties(
  aicodev-ghostty-vt
  PROPERTIES IMPORTED_LOCATION "${AICODEV_GHOSTTY_JNILIBS}/${ANDROID_ABI}/libghostty-vt.so"
)

target_include_directories(
  AICodevTerminal
  PRIVATE "${AICODEV_REPO_ROOT}/native/libghostty-vt/include"
)

target_link_libraries(AICodevTerminal aicodev-ghostty-vt log)

# AICodevTerminal is linked into NitroUIRuntime as a STATIC archive without --whole-archive,
# so lld drops AICodevTerminalJni.cpp.o because its Java_* JNI exports are only resolved via dlsym.
target_sources(
  NitroUIRuntime
  PRIVATE "${CMAKE_CURRENT_LIST_DIR}/src/main/cpp/AICodevTerminalJni.cpp"
)
target_include_directories(
  NitroUIRuntime
  PRIVATE "${AICODEV_REPO_ROOT}/native/libghostty-vt/include"
)
target_link_libraries(NitroUIRuntime PRIVATE aicodev-ghostty-vt log)
