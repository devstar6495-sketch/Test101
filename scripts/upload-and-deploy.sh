#!/usr/bin/env bash
# ==============================================================================
# Antigravity -> GitHub Upload & Google Cloud Run Deployment Script
# ==============================================================================
# Usage:
#   ./scripts/upload-and-deploy.sh [options]
#
# Options:
#   -m, --message <msg>   Custom git commit message
#   -r, --repo <url/name> GitHub repository URL or owner/repo (for gh CLI)
#   -s, --service <name>  Cloud Run service name (default: caat-assurance-portal)
#   --project <id>        GCP Project ID (default: active gcloud project)
#   --region <region>     GCP Region (default: active gcloud compute/region or europe-west2)
#   --skip-checks         Skip lint, unit tests, and local build check
#   --skip-github         Skip Git commit & GitHub push
#   --skip-deploy         Skip Cloud Run deployment
#   -h, --help            Show this help message
# ==============================================================================

set -euo pipefail

# --- Default Configuration ---
COMMIT_MSG="chore: automated sync and deploy from Antigravity ($(date -u +'%Y-%m-%dT%H:%M:%SZ'))"
GITHUB_REPO=""
SERVICE_NAME="${CLOUD_RUN_SERVICE:-caat-assurance-portal}"
GCP_PROJECT="${GCP_PROJECT_ID:-$(gcloud config get-value project 2>/dev/null || echo 'naddaichack26lon-649')}"
GCP_REGION="${GCP_REGION:-$(gcloud config get-value compute/region 2>/dev/null || echo 'europe-west2')}"
BRANCH_NAME="main"

SKIP_CHECKS=false
SKIP_GITHUB=false
SKIP_DEPLOY=false

# --- Parse Arguments ---
while [[ $# -gt 0 ]]; do
  case "$1" in
    -m|--message)
      COMMIT_MSG="$2"
      shift 2
      ;;
    -r|--repo)
      GITHUB_REPO="$2"
      shift 2
      ;;
    -s|--service)
      SERVICE_NAME="$2"
      shift 2
      ;;
    --project)
      GCP_PROJECT="$2"
      shift 2
      ;;
    --region)
      GCP_REGION="$2"
      shift 2
      ;;
    --skip-checks)
      SKIP_CHECKS=true
      shift
      ;;
    --skip-github)
      SKIP_GITHUB=true
      shift
      ;;
    --skip-deploy)
      SKIP_DEPLOY=true
      shift
      ;;
    -h|--help)
      sed -n '2,20p' "$0"
      exit 0
      ;;
    *)
      echo "Unknown option: $1"
      exit 1
      ;;
  esac
done

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$PROJECT_ROOT"

echo "============================================================"
echo " Antigravity Automated GitHub Sync & Cloud Run Deploy"
echo "============================================================"
echo " Workspace : $PROJECT_ROOT"
echo " Service   : $SERVICE_NAME"
echo " Project   : $GCP_PROJECT"
echo " Region    : $GCP_REGION"
echo "============================================================"

# --- Step 1: Secret & Credential Safety Guardrail ---
echo ""
echo "[1/4] Verifying repository secret guardrails..."
for pattern in ".env*" "*service-account*.json" "*credentials*.json" "node_modules/"; do
  if ! grep -qxF "$pattern" .gitignore 2>/dev/null; then
    echo "$pattern" >> .gitignore
    echo "  + Added '$pattern' to .gitignore"
  fi
done

# Ensure no sensitive files are staged
if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  STAGED_SECRETS=$(git status --porcelain | awk '{print $2}' | grep -E '(^|/)\.env($|\.)|service-account.*\.json|credentials.*\.json' | grep -v '\.env\.example' || true)
  if [[ -n "$STAGED_SECRETS" ]]; then
    echo "ERROR: Refusing to proceed. Potential secret files detected:"
    echo "$STAGED_SECRETS"
    exit 1
  fi
fi
echo "  ✓ Secret guardrails verified."

# --- Step 2: Quality Checks & Build ---
if [[ "$SKIP_CHECKS" == "false" ]]; then
  echo ""
  echo "[2/4] Running lint, tests, and production build..."
  npm run lint
  npm test
  npm run build
  echo "  ✓ All checks and build succeeded."
else
  echo ""
  echo "[2/4] Skipping quality checks (--skip-checks)."
fi

# --- Step 3: Commit & Upload to GitHub ---
if [[ "$SKIP_GITHUB" == "false" ]]; then
  echo ""
  echo "[3/4] Uploading project to GitHub..."

  if ! git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    git init -b "$BRANCH_NAME"
  fi

  # Configure remote if --repo was passed or if origin doesn't exist
  if [[ -n "$GITHUB_REPO" ]]; then
    if git remote get-url origin >/dev/null 2>&1; then
      git remote set-url origin "$GITHUB_REPO"
    else
      git remote add origin "$GITHUB_REPO"
    fi
  elif ! git remote get-url origin >/dev/null 2>&1; then
    if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
      REPO_NAME="$(basename "$PROJECT_ROOT")"
      echo "  No git remote found. Creating private GitHub repo '$REPO_NAME' via gh CLI..."
      gh repo create "$REPO_NAME" --private --source=. --remote=origin
    else
      echo "ERROR: No 'origin' remote configured. Pass --repo <github-url> or authenticate with 'gh auth login'."
      exit 1
    fi
  fi

  REMOTE_URL="$(git remote get-url origin)"
  echo "  Remote: $REMOTE_URL"

  git add -A
  if ! git diff --cached --quiet; then
    git commit -m "$COMMIT_MSG"
    echo "  ✓ Committed changes: $COMMIT_MSG"
  else
    echo "  i Working tree clean; no new commit needed."
  fi

  CURRENT_BRANCH="$(git rev-parse --abbrev-ref HEAD)"
  echo "  Pushing branch '$CURRENT_BRANCH' to origin..."
  git push -u origin "$CURRENT_BRANCH"
  echo "  ✓ Successfully pushed to GitHub ($REMOTE_URL)."
else
  echo ""
  echo "[3/4] Skipping GitHub upload (--skip-github)."
fi

# --- Step 4: Deploy to Google Cloud Run ---
if [[ "$SKIP_DEPLOY" == "false" ]]; then
  echo ""
  echo "[4/4] Deploying '$SERVICE_NAME' to Google Cloud Run..."
  echo "  Active GCP Project : $GCP_PROJECT"
  echo "  Target GCP Region  : $GCP_REGION"

  gcloud run deploy "$SERVICE_NAME" \
    --source . \
    --project "$GCP_PROJECT" \
    --region "$GCP_REGION" \
    --platform managed \
    --port 8080 \
    --set-env-vars "NODE_ENV=production,GOOGLE_CLOUD_PROJECT=${GCP_PROJECT},GOOGLE_CLOUD_LOCATION=${GCP_REGION}" \
    --allow-unauthenticated \
    --quiet

  SERVICE_URL="$(gcloud run services describe "$SERVICE_NAME" --project "$GCP_PROJECT" --region "$GCP_REGION" --format='value(status.url)' 2>/dev/null || true)"
  echo ""
  echo "============================================================"
  echo " Deployment Complete!"
  if [[ -n "$SERVICE_URL" ]]; then
    echo " Live Cloud Run URL: $SERVICE_URL"
  fi
  echo "============================================================"
else
  echo ""
  echo "[4/4] Skipping Cloud Run deployment (--skip-deploy)."
fi
