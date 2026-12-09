@echo off
setlocal EnableDelayedExpansion

echo ============================================================================
echo Building Qwen/Qwen3-8B Arrow Lake C Engine for ASUS ROG Strix G18 G815LM
echo Target CPU : Intel Core Ultra 9 275HX (AVX2 + FMA3 + F16C + AVX-VNNI-INT8 + AVX-NE-CONVERT)
echo Target OS  : Windows 11 64-bit Native (Win32 + Synchronization + Winsock2)
echo ============================================================================

if not exist bin mkdir bin

set "COMMON_SRCS=src\win32_platform.c src\kernels_arl.c src\tokenizer.c src\sampler.c src\engine.c"
set "PACK_SRCS=src\packer.c"

where clang >nul 2>nul
if %ERRORLEVEL% EQU 0 (
    echo [Toolchain] Detected LLVM Clang for Windows ^(clang.exe^)
    set "CC=clang"
    set "CFLAGS=-std=c11 -O3 -march=arrowlake -flto -DNDEBUG -Wall -Wextra -Wno-unused-parameter -D_CRT_SECURE_NO_WARNINGS"
    set "LDFLAGS=-lsynchronization -lws2_32 -ladvapi32"
    goto :compile_gnu_driver
)

where gcc >nul 2>nul
if %ERRORLEVEL% EQU 0 (
    echo [Toolchain] Detected MinGW-w64 GCC ^(gcc.exe^)
    set "CC=gcc"
    set "CFLAGS=-std=c11 -O3 -march=arrowlake -flto -DNDEBUG -Wall -Wextra -Wno-unused-parameter"
    set "LDFLAGS=-lsynchronization -lws2_32 -ladvapi32 -lm"
    goto :compile_gnu_driver
)

where clang-cl >nul 2>nul
if %ERRORLEVEL% EQU 0 (
    echo [Toolchain] Detected Visual Studio Clang-CL ^(clang-cl.exe^)
    clang-cl /std:c11 /O2 /clang:-O3 /clang:-march=arrowlake /flto /DNDEBUG /D_CRT_SECURE_NO_WARNINGS ^
        %COMMON_SRCS% src\http_server.c src\main_cli.c ^
        /Febin\qwen3.exe /link synchronization.lib ws2_32.lib advapi32.lib
    if %ERRORLEVEL% NEQ 0 exit /b %ERRORLEVEL%

    clang-cl /std:c11 /O2 /clang:-O3 /clang:-march=arrowlake /flto /DNDEBUG /D_CRT_SECURE_NO_WARNINGS ^
        src\win32_platform.c src\kernels_arl.c src\tokenizer.c %PACK_SRCS% src\main_pack.c ^
        /Febin\qwen3_pack.exe /link synchronization.lib advapi32.lib
    if %ERRORLEVEL% NEQ 0 exit /b %ERRORLEVEL%

    clang-cl /std:c11 /O2 /clang:-O3 /clang:-march=arrowlake /flto /DNDEBUG /D_CRT_SECURE_NO_WARNINGS ^
        %COMMON_SRCS% %PACK_SRCS% src\main_test.c ^
        /Febin\qwen3_test.exe /link synchronization.lib advapi32.lib
    if %ERRORLEVEL% NEQ 0 exit /b %ERRORLEVEL%
    goto :done
)

echo [ERROR] Neither clang.exe, gcc.exe (MinGW-w64 14+), nor clang-cl.exe was found in PATH.
echo Install LLVM for Windows (winget install LLVM.LLVM) or Visual Studio "C++ Clang Compiler for Windows".
exit /b 1

:compile_gnu_driver
echo [1/3] Compiling bin\qwen3.exe ...
%CC% %CFLAGS% %COMMON_SRCS% src\http_server.c src\main_cli.c -o bin\qwen3.exe %LDFLAGS%
if %ERRORLEVEL% NEQ 0 exit /b %ERRORLEVEL%

echo [2/3] Compiling bin\qwen3_pack.exe ...
%CC% %CFLAGS% src\win32_platform.c src\kernels_arl.c src\tokenizer.c %PACK_SRCS% src\main_pack.c -o bin\qwen3_pack.exe %LDFLAGS%
if %ERRORLEVEL% NEQ 0 exit /b %ERRORLEVEL%

echo [3/3] Compiling bin\qwen3_test.exe ...
%CC% %CFLAGS% %COMMON_SRCS% %PACK_SRCS% src\main_test.c -o bin\qwen3_test.exe %LDFLAGS%
if %ERRORLEVEL% NEQ 0 exit /b %ERRORLEVEL%

:done
echo.
echo [SUCCESS] Built bin\qwen3.exe, bin\qwen3_pack.exe, and bin\qwen3_test.exe!
endlocal
