#!/bin/sh
set -eu

REPO="hull-lang/hull"
INSTALL_DIR="${HULL_INSTALL_DIR:-$HOME/.local/bin}"
VERSION="${HULL_VERSION:-latest}"
BASE_URL="${HULL_RELEASE_BASE_URL:-}"

fail() {
  printf "hull install: %s\n" "$1" >&2
  exit 1
}

detect_target() {
  os="$(uname -s)"
  arch="$(uname -m)"
  case "$os:$arch" in
    Darwin:arm64|Darwin:aarch64) printf "aarch64-macos" ;;
    Linux:x86_64|Linux:amd64) printf "x86_64-linux" ;;
    Linux:aarch64|Linux:arm64) printf "aarch64-linux" ;;
    *) fail "unsupported platform $os/$arch (supported: aarch64-macos, x86_64-linux, aarch64-linux)" ;;
  esac
}

sha256_file() {
  if command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | awk '{print $1}'
  elif command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  else
    fail "missing shasum or sha256sum for checksum verification"
  fi
}

command -v curl >/dev/null 2>&1 || fail "curl is required"
command -v tar >/dev/null 2>&1 || fail "tar is required"

TARGET="$(detect_target)"
ARCHIVE="hull-${TARGET}.tar.gz"

if [ -n "$BASE_URL" ]; then
  DOWNLOAD_BASE="${BASE_URL%/}"
elif [ "$VERSION" = "latest" ]; then
  DOWNLOAD_BASE="https://github.com/${REPO}/releases/latest/download"
else
  case "$VERSION" in
    v*) TAG="$VERSION" ;;
    *) TAG="v${VERSION}" ;;
  esac
  DOWNLOAD_BASE="https://github.com/${REPO}/releases/download/${TAG}"
fi

TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/hull-install.XXXXXX")"
cleanup() {
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT INT TERM

printf "Downloading %s...\n" "${DOWNLOAD_BASE}/${ARCHIVE}"
curl -fsSL "${DOWNLOAD_BASE}/${ARCHIVE}" -o "${TMP_DIR}/${ARCHIVE}" || fail "failed to download ${ARCHIVE}"
curl -fsSL "${DOWNLOAD_BASE}/SHA256SUMS.txt" -o "${TMP_DIR}/SHA256SUMS.txt" || fail "failed to download SHA256SUMS.txt"

EXPECTED="$(awk -v f="$ARCHIVE" '$2 == f || $2 == ("*" f) { print $1; exit }' "${TMP_DIR}/SHA256SUMS.txt")"
[ -n "$EXPECTED" ] || fail "checksum entry for ${ARCHIVE} not found in SHA256SUMS.txt"
ACTUAL="$(sha256_file "${TMP_DIR}/${ARCHIVE}")"
[ "$EXPECTED" = "$ACTUAL" ] || fail "SHA-256 mismatch for ${ARCHIVE} (expected ${EXPECTED}, got ${ACTUAL})"

tar -xzf "${TMP_DIR}/${ARCHIVE}" -C "$TMP_DIR"
[ -f "${TMP_DIR}/hull" ] || fail "archive ${ARCHIVE} did not contain hull binary"
chmod 755 "${TMP_DIR}/hull"

mkdir -p "$INSTALL_DIR"
mv -f "${TMP_DIR}/hull" "${INSTALL_DIR}/hull"

printf "Installed hull to %s/hull\n" "$INSTALL_DIR"
case ":${PATH}:" in
  *":${INSTALL_DIR}:"*) ;;
  *) printf "Add to PATH: export PATH=\"%s:\$PATH\"\n" "$INSTALL_DIR" ;;
esac
