#!/usr/bin/env bash
# Verify the token and argument contract without accessing any real credentials.
set -euo pipefail
root=$(git rev-parse --show-toplevel)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cd "$work"
git init -q
mkdir -p scripts/guards bin
cp "$root/scripts/guards/workflow-security.sh" scripts/guards/
echo 'fetch_tool() { command -v zizmor; }' > scripts/guards/lib.sh
cat > bin/gh <<'STUB'
#!/usr/bin/env bash
if [ -n "${TEST_LOGIN:-}" ]; then echo "$TEST_LOGIN"; else exit 1; fi
STUB
cat > bin/zizmor <<'STUB'
#!/usr/bin/env bash
set -eu
if [ "$EXPECTED" = offline ]; then
  test -z "${GH_TOKEN+x}"
  [[ " $* " == *' --no-online-audits '* ]]
else
  test "$GH_TOKEN" = "$EXPECTED"
  [[ " $* " != *' --no-online-audits '* ]]
fi
STUB
chmod +x bin/*
export PATH="$work/bin:$PATH"
GH_TOKEN='' TEST_LOGIN='' EXPECTED=offline scripts/guards/workflow-security.sh
GH_TOKEN='' TEST_LOGIN=local EXPECTED=local scripts/guards/workflow-security.sh
GH_TOKEN=ci TEST_LOGIN=local EXPECTED=ci scripts/guards/workflow-security.sh
echo "workflow-security-test: token handling passed"
