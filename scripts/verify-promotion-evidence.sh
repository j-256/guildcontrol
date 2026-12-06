#!/bin/bash
set -euo pipefail

# Bind every retained file to the tagged workflow before handing it to publication jobs
repo_root=$PWD
cd "$RUNNER_TEMP/release"
version=${RELEASE_TAG#v}
archive=guildctl-$version.tgz
bundle=guildcontrol-$version.mcpb
expected_files=("$archive" "$bundle" catalog-evidence.json sbom.spdx.json)
shopt -s dotglob nullglob
entries=(*)
if [ "${#entries[@]}" -ne "${#expected_files[@]}" ]; then
  echo "Unexpected files in retained release evidence" >&2
  exit 1
fi
for file in "${expected_files[@]}"; do
  test -f "$file" && test ! -L "$file" || { echo "Missing or invalid release file: $file" >&2; exit 1; }
done

source_run=$(jq -er '.runId' "$RUNNER_TEMP/source.json")
invocation_prefix="https://github.com/$GITHUB_REPOSITORY/actions/runs/$source_run/attempts/"
verify=(gh attestation verify --repo "$GITHUB_REPOSITORY"
  --signer-workflow "$GITHUB_REPOSITORY/.github/workflows/release.yml"
  --source-ref "refs/tags/$RELEASE_TAG" --source-digest "$GITHUB_SHA"
  --deny-self-hosted-runners --format json)

for file in "$archive" "$bundle" catalog-evidence.json; do
  "${verify[@]}" "$file" | jq -e --arg prefix "$invocation_prefix" \
    'any(.[]; .verificationResult.statement.predicate.runDetails.metadata.invocationId | startswith($prefix))' >/dev/null || {
    echo "No matching provenance from source run $source_run for $file" >&2
    exit 1
  }
done
for file in "$archive" "$bundle"; do
  "${verify[@]}" --predicate-type https://spdx.dev/Document/v2.3 "$file" | \
    jq -e --slurpfile sbom sbom.spdx.json '($sbom | length) == 1 and any(.[]; .verificationResult.statement.predicate == $sbom[0])' >/dev/null || {
    echo "Retained SBOM differs from the signed SBOM for $file" >&2
    exit 1
  }
done

digest=$(jq -er '[.packages[] | select(.registryType == "mcpb") | .fileSha256] | select(length == 1) | .[0]' "$repo_root/server.json")
printf '%s  %s\n' "$digest" "$bundle" | sha256sum -c -
