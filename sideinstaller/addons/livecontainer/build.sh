#!/bin/sh
set -eu
cd "$(dirname "$0")"
xcrun --sdk iphoneos clang \
  -target arm64-apple-ios15.0 \
  -dynamiclib -fmodules -fno-objc-arc -Os -Wall -Wextra -Werror \
  -install_name @rpath/SignetJIT.dylib \
  -o SignetJIT.dylib SignetJIT.m
strip -x SignetJIT.dylib
codesign --force --sign - SignetJIT.dylib
