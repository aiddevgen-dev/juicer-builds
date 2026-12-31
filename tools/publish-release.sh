#!/usr/bin/env bash
# Puts the packages of one run on the release that holds the preview files.
#
#   bash tools/publish-release.sh <folder with the new files>
#
# The folder holds, for each system of the run, the package and its checksum file:
#   Juicer-<version>-<system>-PREVIEW.<ending> (+ .sha256); the ending is exe, dmg, AppImage or tar.gz
#
# Each package goes up under two names: with the version, and with a name that never changes
# (Juicer-<system>-PREVIEW.<ext>), so a download link can stay the same from version to version.
# Files of systems that are not part of this run stay as they are. SHA256SUMS.txt always lists
# every package on the release. Nothing on the release is changed before every check passed.
#
# Needs: gh (signed in through GH_TOKEN), GITHUB_REPOSITORY, GITHUB_SHA. RELEASE_TAG is optional.

set -euo pipefail
shopt -s nullglob

new="${1:?give the folder with the new files}"
repo="${GITHUB_REPOSITORY:?GITHUB_REPOSITORY is not set}"
tag="${RELEASE_TAG:-juicer-preview}"
systems="linux-x64 linux-arm64 macos-arm64 macos-x64 windows-x64"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir "$work/upload" "$work/old"

# The system a package name belongs to, or nothing.
system_of() {
  local k
  for k in $systems; do
    case "$1" in
      Juicer-*-"$k"-PREVIEW.*|Juicer-"$k"-PREVIEW.*) echo "$k"; return ;;
    esac
  done
}

# ---- 1. Check the new packages against their checksum files.
: > "$work/new-sums"
keys=""
for f in "$new"/Juicer-*-PREVIEW.tar.gz "$new"/Juicer-*-PREVIEW.exe "$new"/Juicer-*-PREVIEW.dmg "$new"/Juicer-*-PREVIEW.AppImage; do
  name="$(basename "$f")"
  [ -f "$f.sha256" ] || { echo "$name has no checksum file"; exit 1; }
  want="$(awk 'NR==1 {print tolower($1)}' "$f.sha256")"
  got="$(sha256sum "$f" | awk '{print $1}')"
  [ "$want" = "$got" ] || { echo "$name does not match its checksum file"; exit 1; }
  key="$(system_of "$name")"
  [ -n "$key" ] || { echo "unknown system in the name $name"; exit 1; }
  ext="${name##*-PREVIEW.}"
  fixed="Juicer-$key-PREVIEW.$ext"
  [ "$name" != "$fixed" ] || { echo "$name has no version in its name"; exit 1; }
  case " $keys " in
    *" $key "*) echo "two packages for $key in one run"; exit 1 ;;
  esac
  keys="$keys $key"
  # a second name for the same bytes, without a second copy on the disk
  ln "$f" "$work/upload/$name" 2> /dev/null || cp "$f" "$work/upload/$name"
  ln "$f" "$work/upload/$fixed" 2> /dev/null || cp "$f" "$work/upload/$fixed"
  printf '%s  %s\n%s  %s\n' "$got" "$name" "$got" "$fixed" >> "$work/new-sums"
done
[ -n "$keys" ] || { echo "no packages to publish"; exit 1; }
echo "Systems in this run:$keys"

# ---- 2. Make the release if it is not there yet.
if ! gh release view "$tag" --repo "$repo" > /dev/null 2>&1; then
  gh release create "$tag" --repo "$repo" --target "${GITHUB_SHA:?GITHUB_SHA is not set}" --latest \
    --title "Juicer preview builds" \
    --notes "Preview files. They have only been tried on GitHub's machines, not on a real device. SHA256SUMS.txt lists the checksum of every file."
fi

# ---- 3. Work out what the release will hold afterwards, and the checksum of each file.
gh release view "$tag" --repo "$repo" --json assets --jq '.assets[].name' > "$work/assets"
if grep -qxF 'SHA256SUMS.txt' "$work/assets"; then
  gh release download "$tag" --repo "$repo" --pattern 'SHA256SUMS.txt' --dir "$work/old"
fi
touch "$work/old/SHA256SUMS.txt"

: > "$work/remove"
: > "$work/kept-sums"
while IFS= read -r asset; do
  case "$asset" in
    Juicer-*) ;;
    *) continue ;;
  esac
  key="$(system_of "$asset")"
  in_run=""
  if [ -n "$key" ]; then
    case " $keys " in
      *" $key "*) in_run="yes" ;;
    esac
  fi
  if [ -n "$in_run" ]; then
    # a file of a system in this run: the new file takes its place, or it is an older version
    [ -e "$work/upload/$asset" ] || echo "$asset" >> "$work/remove"
    continue
  fi
  # a file of another system: it stays, with the checksum it had
  line="$(awk -v n="$asset" '$2 == n {print; exit}' "$work/old/SHA256SUMS.txt")"
  if [ -z "$line" ]; then
    # not in the old list: fetch this one file and work its checksum out
    gh release download "$tag" --repo "$repo" --pattern "$asset" --dir "$work/old"
    line="$(sha256sum "$work/old/$asset" | awk '{print $1}')  $asset"
    rm -f "$work/old/$asset"
  fi
  echo "$line" >> "$work/kept-sums"
done < "$work/assets"

cat "$work/kept-sums" "$work/new-sums" | sort -k 2 > "$work/SHA256SUMS.txt"

# ---- 4. Change the release: older versions out, new files in, the checksum list last.
while IFS= read -r asset; do
  gh release delete-asset "$tag" "$asset" --repo "$repo" --yes
  echo "Removed the older file $asset"
done < "$work/remove"

gh release upload "$tag" "$work"/upload/* --repo "$repo" --clobber
gh release upload "$tag" "$work/SHA256SUMS.txt" --repo "$repo" --clobber

# ---- 5. Look at the result: the list and the files must agree.
gh release view "$tag" --repo "$repo" --json assets --jq '.assets[].name' | grep '^Juicer-' | sort > "$work/after"
awk '{print $2}' "$work/SHA256SUMS.txt" | sort > "$work/listed"
if ! diff "$work/after" "$work/listed" > /dev/null; then
  echo "The release and SHA256SUMS.txt do not agree:"
  diff "$work/after" "$work/listed" || true
  exit 1
fi

# ---- 6. The text of the release: one download link for each system that is there.
base="${GITHUB_SERVER_URL:-https://github.com}/$repo/releases/download/$tag"
label_of() {
  case "$1" in
    windows-x64) echo "Windows 10 or 11, 64-bit" ;;
    linux-x64) echo "Linux, Intel or AMD processor" ;;
    linux-arm64) echo "Linux, ARM processor" ;;
    macos-arm64) echo "Mac with an Apple chip (M1 or newer)" ;;
    macos-x64) echo "Mac with an Intel chip" ;;
  esac
}
# The name without a version that a system has on the release, and the ending of that name.
fixed_of() {
  awk -v k="$1" 'index($2, "Juicer-" k "-PREVIEW.") == 1 {print $2; exit}' "$work/SHA256SUMS.txt"
}
kind_of() {
  local f
  f="$(fixed_of "$1")"
  echo "${f##*-PREVIEW.}"
}
# any_kind <ending> <system>...: one of these systems has a file with that ending
any_kind() {
  local want="$1" k
  shift
  for k in "$@"; do
    if [ "$(kind_of "$k")" = "$want" ]; then return 0; fi
  done
  return 1
}
tar_names=""
if any_kind tar.gz linux-x64 linux-arm64; then tar_names="Linux"; fi
if any_kind tar.gz macos-arm64 macos-x64; then tar_names="${tar_names:+$tar_names and }Mac"; fi
{
  echo "## Download"
  echo ""
  echo "| Your computer | File | Version |"
  echo "|---|---|---|"
  for key in windows-x64 linux-x64 linux-arm64 macos-arm64 macos-x64; do
    fixed="$(fixed_of "$key")"
    [ -n "$fixed" ] || continue
    versioned="$(awk -v k="-$key-PREVIEW." -v f="$fixed" '$2 != f && index($2, k) > 0 {print $2; exit}' "$work/SHA256SUMS.txt")"
    version="${versioned#Juicer-}"
    version="${version%%-"$key"-PREVIEW.*}"
    echo "| $(label_of "$key") | [$fixed]($base/$fixed) | $version |"
  done
  echo ""
  echo "## How to start"
  echo ""
  if any_kind exe windows-x64; then
    echo "**Windows**"
    echo ""
    echo "1. Open the downloaded file. It is not signed, so Windows shows a blue window \"Windows protected your PC\": click \"More info\", then \"Run anyway\". This is needed only once."
    echo "2. A window shows the progress. Juicer installs itself for your user (about 5 minutes, no administrator rights needed) and then starts by itself: your browser opens Juicer's page."
    echo "3. Later, start Juicer from the Desktop or the Start menu. The Start menu also has \"Stop Juicer\"."
    echo ""
    echo "To remove Juicer, use \"Apps\" in the Windows Settings. Your models and chats stay on the disk."
    echo ""
  fi
  if any_kind AppImage linux-x64 linux-arm64; then
    echo "**Linux**"
    echo ""
    echo "1. Allow the file to run: right-click it, choose Properties and turn on \"Executable as Program\" (on older systems: Permissions, \"Allow executing file as program\"). In a terminal: \`chmod +x Juicer-*.AppImage\`."
    echo "2. Double-click it. Juicer installs itself for your user, adds itself to the app menu and starts: your browser opens Juicer's page."
    echo "3. Later, start Juicer from the app menu. A right-click on that entry offers \"Stop Juicer\"."
    echo ""
    echo "If the double-click does nothing, start it in a terminal: \`./Juicer-*.AppImage --appimage-extract-and-run\`."
    echo ""
  fi
  if any_kind dmg macos-arm64 macos-x64; then
    echo "**Mac**"
    echo ""
    echo "1. Open the downloaded file. A window with Juicer appears: drag Juicer onto the Applications folder in that window."
    echo "2. Open Applications and double-click Juicer. The Mac says it could not check the app, because this preview is not signed by Apple. Click \"Done\" (not \"Move to Trash\")."
    echo "3. Open System Settings, then Privacy & Security. Scroll down to Security and click \"Open Anyway\". Confirm, and type your Mac password if asked. This is needed only once."
    echo "4. Juicer installs itself for your user (about a minute) and starts: your browser opens Juicer's page."
    echo "5. Later, double-click Juicer in Applications. While Juicer runs, that offers \"Stop Juicer\"."
    echo ""
  fi
  if [ -n "$tar_names" ]; then
    echo "**$tar_names**"
    echo ""
    echo "Unpack the file, open a terminal in the new folder and run \`./start.sh\`. The file README.txt in that folder has the details."
    echo ""
  else
    echo "**A newer file** is installed the same way: download it and open it. It replaces the installed Juicer and keeps your models, chats and settings. An older file never replaces a newer Juicer."
    echo ""
  fi
  echo "**The first start** downloads a model once: about 21 to 34 GB, depending on the computer. The disk needs that much free space."
  echo ""
  echo "These are preview files. Each one was checked on a GitHub machine with a small test model, not yet on a real device of its kind."
  echo ""
  echo "\`SHA256SUMS.txt\` lists the checksum of every file."
  echo ""
  echo "GitHub adds the two \"Source code\" files below to every release page by itself. They hold only the build steps of this repository, not Juicer."
} > "$work/notes.md"
gh release edit "$tag" --repo "$repo" --notes-file "$work/notes.md"

cat "$work/SHA256SUMS.txt"
if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
  {
    echo "Published to the release \`$tag\`:"
    echo ""
    for key in $keys; do
      for f in "$work"/upload/Juicer-"$key"-PREVIEW.*; do
        echo "- ${GITHUB_SERVER_URL:-https://github.com}/$repo/releases/download/$tag/$(basename "$f")"
      done
    done
  } >> "$GITHUB_STEP_SUMMARY"
fi
