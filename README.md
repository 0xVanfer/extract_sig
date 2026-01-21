# Solidity Signature Extractor

A pure static web application for extracting function and error signatures from Solidity smart contracts in GitHub/GitLab repositories or verified Etherscan contracts.

## Features

- 🔍 **Multi-Source Support** - GitHub, GitLab, and Etherscan-compatible explorers
- ⚡ **Fast Parallel Fetching** - Batch downloads files in parallel for speed
- 📤 **Function Extraction** - Extracts only `public`/`external` functions
- ❌ **Error Extraction** - Extracts custom `error` definitions
- 📦 **Struct Flattening** - Flattens struct parameters to tuple types
- 🔄 **Type Normalization** - Handles type aliases (e.g., `uint` → `uint256`, `address payable` → `address`)
- 🔗 **Interface Type Conversion** - Auto-converts interface types (IERC20, ISwapRouter, etc.) to `address`
- #️⃣ **Selector Computation** - Calculates Keccak-256 4-byte selectors
- 🔐 **Private Repository Support** - Access private repos via Access Token
- 📊 **Search & Filter** - Quick search and filter results
- 💾 **Export** - Export to Markdown, JSON, or CSV format
- 📤 **4byte.directory Upload** - Submit signatures to the public database (batch upload)
- 📝 **ABI Generation** - Auto-generate contract ABI JSON
- 📋 **Etherscan ABI** - Fetch verified contract ABI directly

## Quick Start

### Option 1: Local HTTP Server

Due to browser security restrictions, you need to access via an HTTP server:

```bash
# Using Python
python3 -m http.server 8080

# Or using Node.js
npx serve .

# Then open http://localhost:8080
```

### Option 2: Static Hosting

Deploy directly to any static file hosting service:

- GitHub Pages
- Netlify
- Vercel
- Cloudflare Pages

## Supported URL Formats

### GitHub/GitLab Repositories

The extractor automatically detects the repository from any URL and scans **all `.sol` files** in the entire repository.

| Format             | Example                                                    |
| ------------------ | ---------------------------------------------------------- |
| Repository Root    | `https://github.com/user/repo`                             |
| Specific Directory | `https://github.com/user/repo/tree/main/contracts`         |
| Single File        | `https://github.com/user/repo/blob/main/Contract.sol`      |
| With Line Number   | `https://github.com/user/repo/blob/main/Contract.sol#L123` |
| GitLab Repository  | `https://gitlab.com/user/repo`                             |
| Self-hosted GitLab | `http://gitlab.internal/group/project`                     |

### Etherscan-Compatible Explorers

Supports verified contracts from multiple block explorers:

| Explorer    | Example URL                                     |
| ----------- | ----------------------------------------------- |
| Etherscan   | `https://etherscan.io/address/0x...`            |
| BSCScan     | `https://bscscan.com/address/0x...`             |
| Polygonscan | `https://polygonscan.com/address/0x...`         |
| Arbiscan    | `https://arbiscan.io/address/0x...`             |
| Basescan    | `https://basescan.org/address/0x...`            |
| Optimism    | `https://optimistic.etherscan.io/address/0x...` |
| Snowtrace   | `https://snowtrace.io/address/0x...`            |
| FTMScan     | `https://ftmscan.com/address/0x...`             |

> **Note:** Contracts must be verified on Etherscan to fetch source code and ABI.

## URL Parameters

You can specify a repository via URL parameters:

```
http://localhost:8080?repo=https://github.com/OpenZeppelin/openzeppelin-contracts
```

## Project Structure

```
├── index.html          # Main page
├── styles.css          # Stylesheet
├── sha3.js             # js-sha3 library (Keccak-256)
├── keccak256.js        # Keccak-256 wrapper
├── solidity-parser.js  # Solidity parser
├── repo-fetcher.js     # GitHub/GitLab API integration
└── app.js              # Main application logic
```

## Core Modules

1. **Keccak256** - Keccak-256 hash wrapper based on js-sha3 library for computing function selectors
2. **SolidityParser** - Parses Solidity source code, extracts struct, enum, function, and error definitions
3. **RepoFetcher** - Fetches repository files via GitHub/GitLab API with token authentication support
4. **App** - Main application logic, handles UI interactions

## Notes

### API Rate Limits

- **GitHub** (unauthenticated): 60 requests/hour
- **GitHub** (authenticated): 5000 requests/hour
- **GitLab**: Similar limits

For large repositories or frequent use, we recommend using an Access Token.

### Private Repositories

Supports private repository access. Enter in the "Access Token" input field:

- **GitHub**: Personal Access Token (requires `repo` scope)
- **GitLab**: Access Token (requires `read_api` and `read_repository` scopes)

Also supports self-hosted GitLab instances (e.g., `http://192.168.1.100/group/project`).

### File Filtering

- ✅ Scans all `.sol` files
- ❌ Excludes `.t.sol` test files
- ❌ Skips `internal`/`private` functions
- ❌ Skips functions with `mapping` parameters

### 4byte.directory Upload

Signatures are uploaded in batches of 30 to avoid rate limiting. Progress is shown for each batch.

## Development

### Local Development

```bash
# Start development server
python3 -m http.server 8080 --bind 127.0.0.1

# Open in browser
open http://localhost:8080
```

### Adding Features

- Modify `solidity-parser.js` to enhance parsing capabilities
- Modify `repo-fetcher.js` to support more platforms
- Modify `app.js` to add new UI features

## License

MIT
