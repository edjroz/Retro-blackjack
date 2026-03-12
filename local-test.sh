#!/usr/bin/env bash
set -e

# Colors
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
NC='\033[0m'

step() { echo -e "\n${GREEN}▸ $1${NC}"; }
warn() { echo -e "${YELLOW}  $1${NC}"; }
fail() { echo -e "${RED}✗ $1${NC}"; exit 1; }

# 1. Build with local-testing feature
step "Building program with local-testing feature..."
anchor build -- --features local-testing

# 2. Start local validator (kill existing if running)
if solana cluster-version &>/dev/null; then
  warn "Validator already running — restarting with --reset"
  pkill -f solana-test-validator || true
  sleep 2
fi

step "Starting solana-test-validator..."
solana-test-validator --reset &>/dev/null &
VALIDATOR_PID=$!

# Wait for validator to be ready
for i in $(seq 1 20); do
  if solana cluster-version &>/dev/null; then
    break
  fi
  if [ "$i" -eq 20 ]; then
    fail "Validator failed to start after 20s"
  fi
  sleep 1
done
warn "Validator PID: $VALIDATOR_PID"

# 3. Deploy program
step "Deploying program..."
anchor deploy --provider.cluster localnet

# 4. Run tests
step "Running tests..."
anchor test --skip-local-validator --skip-build

# 5. Start frontend (optional)
echo ""
read -p "Start frontend dev server? (y/N) " -n 1 -r
echo ""
if [[ $REPLY =~ ^[Yy]$ ]]; then
  step "Installing frontend deps & starting dev server..."
  cd app
  npm install --silent
  npx vite dev
fi
