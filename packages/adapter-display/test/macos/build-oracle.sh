#!/bin/sh
# Builds the macOS conformance oracle (oracle.swift) to the path given, or
# beside this script: for a guest without a Swift toolchain, build it here and
# copy it in, then name it with YAM_MACOS_ORACLE. It runs nothing.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
out=${1:-"$here/yam-oracle"}
swiftc -O -swift-version 5 -o "$out" "$here/oracle.swift"
echo "$out"
