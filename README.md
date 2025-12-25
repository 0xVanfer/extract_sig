# Solidity Function Signature Extractor

A lightweight tool to extract function and error signatures from Solidity smart contracts and compute their 4-byte selectors. Optionally submit signatures to [4byte.directory](https://www.4byte.directory/).

## Features

-   🔍 Scans all `.sol` files (excludes `.t.sol` test files)
-   📤 Extracts only `public`/`external` functions (skips `internal`/`private`)
-   ❌ Extracts custom error definitions
-   📦 Flattens struct parameters to tuple types for canonical signatures
-   🔄 Normalizes types (`address payable` → `address`, `enum` → `uint8`)
-   ⏭️ Skips functions with mapping parameters
-   #️⃣ Computes Keccak-256 function selectors (4-byte)
-   🌐 Optional submission to 4byte.directory API

## Installation

```bash
pip install pycryptodome
```

Or install from requirements:

```bash
pip install -r requirements.txt
```

## Usage

### Basic Usage

```bash
# Extract from a contracts directory
python extract_function_signatures.py /path/to/contracts

# Use environment variable
export CONTRACTS_DIR=/path/to/contracts
python extract_function_signatures.py
```

### Command Line Options

```
python extract_function_signatures.py [contracts_dir] [options]

Arguments:
  contracts_dir              Path to Solidity contracts directory
                             (default: ../contracts or $CONTRACTS_DIR)

Options:
  -h, --help                 Show help message
  -o, --output FILE          Output file path (default: ./function_signatures.md)
  -d, --debug FILE           Debug log path (default: ./function_signatures_debug.txt)
  --submit                   Submit signatures to 4byte.directory API
  --no-debug                 Skip debug file generation
```

### Examples

```bash
# Extract signatures and save to custom file
python extract_function_signatures.py ./contracts -o signatures.md

# Extract and submit to 4byte.directory
python extract_function_signatures.py ./contracts --submit

# Quick extraction without debug output
python extract_function_signatures.py ./contracts --no-debug

# Use the shell script wrapper
./run.sh ./contracts
./run.sh --no-submit
```

## Output

### Markdown Table (`function_signatures.md`)

```markdown
# Solidity Function Signatures

## Functions

| Function Name | Sighash  | Function Signature        |
| ------------- | -------- | ------------------------- |
| transfer      | a9059cbb | transfer(address,uint256) |
| approve       | 095ea7b3 | approve(address,uint256)  |

## Errors

| Error Name          | Sighash  | Error Signature                      |
| ------------------- | -------- | ------------------------------------ |
| InsufficientBalance | f4d678b8 | InsufficientBalance(uint256,uint256) |
```

### Debug File (`function_signatures_debug.txt`)

Contains detailed parsing logs, struct definitions, and signature sources for troubleshooting.

## Environment Variables

| Variable        | Description                 | Default        |
| --------------- | --------------------------- | -------------- |
| `CONTRACTS_DIR` | Path to contracts directory | `../contracts` |

## Requirements

-   Python 3.7+
-   pycryptodome (for Keccak-256 hash computation)

## How It Works

1. **Parse**: Scans all `.sol` files for struct, enum, function, and error definitions
2. **Flatten**: Converts struct types to canonical tuple representations
3. **Normalize**: Applies type aliases (`uint` → `uint256`, `address payable` → `address`)
4. **Hash**: Computes Keccak-256 hash and extracts 4-byte selector
5. **Output**: Generates markdown table with signatures and selectors

## License

MIT
