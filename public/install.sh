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
    Darwin:x86_64)
      if [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || true)" = "1" ]; then
        printf "aarch64-macos"
      else
        fail "unsupported platform $os/$arch (supported: aarch64-macos, x86_64-linux, aarch64-linux)"
      fi
      ;;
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
  case "$BASE_URL" in
    -*) fail "invalid HULL_RELEASE_BASE_URL: leading '-' is not allowed" ;;
    https://|https:///*) fail "invalid HULL_RELEASE_BASE_URL: missing host" ;;
    https://*) ;;
    *) fail "invalid HULL_RELEASE_BASE_URL: must start with https://" ;;
  esac
  if printf '%s' "$BASE_URL" | grep -q '[[:space:]]'; then
    fail "invalid HULL_RELEASE_BASE_URL: whitespace is not allowed"
  fi
  DOWNLOAD_BASE="${BASE_URL%/}"
elif [ "$VERSION" = "latest" ]; then
  DOWNLOAD_BASE="https://github.com/${REPO}/releases/latest/download"
else
  case "$VERSION" in
    *..*) fail "invalid HULL_VERSION '${VERSION}': path traversal segments are forbidden" ;;
  esac
  if ! printf '%s\n' "$VERSION" | grep -Eq '^v?[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$'; then
    fail "invalid HULL_VERSION '${VERSION}': expected semver (e.g. 0.6.0 or v0.6.0)"
  fi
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
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

printf "Downloading %s...\n" "${DOWNLOAD_BASE}/${ARCHIVE}"
curl -fsSL --proto '=https' --tlsv1.2 -o "${TMP_DIR}/${ARCHIVE}" -- "${DOWNLOAD_BASE}/${ARCHIVE}" || fail "failed to download ${ARCHIVE}"
curl -fsSL --proto '=https' --tlsv1.2 -o "${TMP_DIR}/SHA256SUMS.txt" -- "${DOWNLOAD_BASE}/SHA256SUMS.txt" || fail "failed to download SHA256SUMS.txt"

EXPECTED="$(awk -v f="$ARCHIVE" '$2 == f || $2 == ("*" f) { print $1; exit }' "${TMP_DIR}/SHA256SUMS.txt")"
[ -n "$EXPECTED" ] || fail "checksum entry for ${ARCHIVE} not found in SHA256SUMS.txt"
ACTUAL="$(sha256_file "${TMP_DIR}/${ARCHIVE}")"
[ "$EXPECTED" = "$ACTUAL" ] || fail "SHA-256 mismatch for ${ARCHIVE} (expected ${EXPECTED}, got ${ACTUAL})"

TAR_LIST="${TMP_DIR}/tar.list"
tar -tzf "${TMP_DIR}/${ARCHIVE}" > "$TAR_LIST" || fail "failed to inspect ${ARCHIVE}"
ENTRY_COUNT=0
while IFS= read -r entry || [ -n "$entry" ]; do
  ENTRY_COUNT=$((ENTRY_COUNT + 1))
  case "$entry" in
    hull|./hull) ;;
    *) fail "archive ${ARCHIVE} contains unexpected entry: ${entry}" ;;
  esac
done < "$TAR_LIST"
[ "$ENTRY_COUNT" -eq 1 ] || fail "archive ${ARCHIVE} must contain exactly one hull binary (found ${ENTRY_COUNT} entries)"

tar --no-same-owner --no-same-permissions -xzf "${TMP_DIR}/${ARCHIVE}" -C "$TMP_DIR" || fail "failed to extract ${ARCHIVE}"
if [ ! -f "${TMP_DIR}/hull" ] || [ -L "${TMP_DIR}/hull" ]; then
  fail "archive ${ARCHIVE} did not contain regular hull binary"
fi
chmod 0755 "${TMP_DIR}/hull"

mkdir -p "$INSTALL_DIR"
if [ -d "${INSTALL_DIR}/hull" ]; then
  fail "cannot install to ${INSTALL_DIR}/hull: destination is a directory"
fi
mv -f "${TMP_DIR}/hull" "${INSTALL_DIR}/hull"
if [ ! -f "${INSTALL_DIR}/hull" ] || [ -L "${INSTALL_DIR}/hull" ] || [ ! -x "${INSTALL_DIR}/hull" ]; then
  fail "failed to verify installed binary at ${INSTALL_DIR}/hull"
fi

printf "Installed hull to %s/hull\n" "$INSTALL_DIR"
case ":${PATH}:" in
  *":${INSTALL_DIR}:"*) ;;
  *) printf "Add to PATH: export PATH=\"%s:\$PATH\"\n" "$INSTALL_DIR" ;;
esac
