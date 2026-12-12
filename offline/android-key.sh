#!/bin/bash
# The Android app's signing key. Android only installs an update over the app when both are signed with the same key,
# so the key must stay the same from build to build. It is kept in a draft Release named "Android signing key
# (private)": GitHub shows draft Releases only to people who can push to the repository, never to visitors. The first
# build makes the key and that draft; later builds fetch it. Deleting the draft makes a new key, and the next app would
# then only install after the old one is uninstalled (which erases its saved progress).
# Run by .github/workflows/android.yml; needs GH_TOKEN, GITHUB_REPOSITORY, RUNNER_TEMP, GITHUB_ENV.
set -euo pipefail
R="$GITHUB_REPOSITORY"; K="$RUNNER_TEMP/hrkey"; TITLE="Android signing key (private)"
mkdir -p "$K"; cd "$K"
id=$(gh api "repos/$R/releases?per_page=100" --jq ".[] | select(.draft and .name == \"$TITLE\") | .id" | head -n 1)
if [ -n "$id" ]; then
  aid=$(gh api "repos/$R/releases/$id/assets" --jq '.[] | select(.name == "key.zip") | .id' | head -n 1)
  gh api -H "Accept: application/octet-stream" "repos/$R/releases/assets/$aid" > key.zip
  unzip -oq key.zip
  echo "Using the saved signing key"
else
  pass=$(openssl rand -hex 24)
  keytool -genkeypair -keystore ks.jks -alias highline -keyalg RSA -keysize 2048 -validity 36500 \
    -storepass "$pass" -keypass "$pass" -dname "CN=Highline Run" -noprompt
  printf '%s' "$pass" > pass.txt
  zip -q key.zip ks.jks pass.txt
  gh release create android-signing-key -R "$R" --draft --title "$TITLE" \
    --notes "Keeps the Android app's signing key so updates install over the app. Only people who can push to this repository can see a draft. Please do not delete or publish it." key.zip
  echo "Made a new signing key"
fi
pass=$(cat pass.txt)
echo "::add-mask::$pass"
echo "HR_KS=$K/ks.jks" >> "$GITHUB_ENV"
echo "HR_KS_PASS=$pass" >> "$GITHUB_ENV"
