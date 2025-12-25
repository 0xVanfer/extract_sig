#!/bin/bash
#
# Solidity Function Signature Extractor - Shell Wrapper
#
# Usage:
#   ./run.sh                      # Extract and submit to 4byte API (default)
#   ./run.sh /path/to/contracts   # Specify contracts directory
#   ./run.sh --no-submit          # Extract only, do not submit
#
# Environment:
#   CONTRACTS_DIR=/path/to/contracts  # Override default contracts path
#

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"

# Check if pycryptodome is installed
python3 -c "from Crypto.Hash import keccak" 2>/dev/null
if [ $? -ne 0 ]; then
    echo "[INFO] Installing required dependencies..."
    pip3 install -r "$SCRIPT_DIR/requirements.txt" --user
fi

# Check for --no-submit flag
NO_SUBMIT=false
ARGS=()
for arg in "$@"; do
    if [ "$arg" = "--no-submit" ]; then
        NO_SUBMIT=true
    else
        ARGS+=("$arg")
    fi
done

# Run the extraction script (default: with --submit)
if [ "$NO_SUBMIT" = true ]; then
    python3 "$SCRIPT_DIR/extract_function_signatures.py" "${ARGS[@]}"
else
    python3 "$SCRIPT_DIR/extract_function_signatures.py" "${ARGS[@]}" --submit
fi
