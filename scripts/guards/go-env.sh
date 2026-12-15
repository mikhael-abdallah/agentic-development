#!/usr/bin/env bash
# Shared Go toolchain bootstrap for the go-* guards. Source it after lib.sh,
# then call ensure_go: installs the pinned Go release into the tool cache
# (CI's RUNNER_TOOL_CACHE, or ~/.cache/agentic-tools locally) on first use
# and prepends it to PATH — CI and local runs get the exact same toolchain.

GO_VERSION=1.26.12
# Official checksum from https://go.dev/dl/ — the toolchain runs everything
# else, so it gets verified, not just pinned.
GO_SHA256=625e6b3f7170876645a980a9c5813c1bba8b3182ba2d06f002b8dcbb599b9f1f

ensure_go() {
  local dir="$TOOL_CACHE/go/$GO_VERSION" tarball
  if [ ! -x "$dir/go/bin/go" ]; then
    echo "guards: installing go $GO_VERSION into $dir (first run)" >&2
    mkdir -p "$dir"
    tarball="$dir/go.tar.gz"
    if ! curl -sSfL -o "$tarball" "https://go.dev/dl/go${GO_VERSION}.linux-amd64.tar.gz"; then
      echo "guards: failed to download go $GO_VERSION" >&2
      return 1
    fi
    if ! echo "$GO_SHA256  $tarball" | sha256sum -c --quiet -; then
      echo "guards: go $GO_VERSION tarball failed checksum verification" >&2
      rm -f "$tarball"
      return 1
    fi
    tar -xzf "$tarball" -C "$dir"
    rm -f "$tarball"
  fi
  export PATH="$dir/go/bin:$PATH"
}
