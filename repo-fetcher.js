/**
 * Repository Fetcher - Fetch Solidity files from GitHub/GitLab/Etherscan
 * 
 * Supports:
 * - GitHub repository URLs
 * - GitLab repository URLs (including self-hosted/internal)
 * - Etherscan contract URLs (and compatible explorers)
 * - Specific directory paths
 * - Single file URLs
 */

const RepoFetcher = (function() {
    'use strict';

    // =========================================================================
    // Etherscan Configuration
    // =========================================================================

    // Etherscan API keys for rotation (to avoid rate limiting)
    const ETHERSCAN_API_KEYS = [
        'B74HQUR15VESEHDE1HWQSFF6HGDDJ8C9RH',
        '69TECUX4UTVCG19HPW6SRTUW5YHT1J8JZX',
        '6JEUZGXV6NCGQEMKSWEGI46MJRK1QDWJ8C'
    ];
    let apiKeyIndex = 0;

    function getNextApiKey() {
        const key = ETHERSCAN_API_KEYS[apiKeyIndex];
        apiKeyIndex = (apiKeyIndex + 1) % ETHERSCAN_API_KEYS.length;
        return key;
    }

    // Explorer domain to chain ID mapping
    const EXPLORER_CHAIN_MAP = {
        // Etherscan V2 API supported chains
        'etherscan.io': '1',
        'optimistic.etherscan.io': '10',
        'bscscan.com': '56',
        'gnosisscan.io': '100',
        'polygonscan.com': '137',
        'sonicscan.org': '146',
        'ftmscan.com': '250',
        'fraxscan.com': '252',
        'zkevm.polygonscan.com': '1101',
        'moonscan.io': '1284',
        'mantlescan.xyz': '5000',
        'basescan.org': '8453',
        'arbiscan.io': '42161',
        'celoscan.io': '42220',
        'snowtrace.io': '43114',
        'lineascan.build': '59144',
        'blastscan.io': '81457',
        'scrollscan.com': '534352',
        // Routescan chains (different API endpoint)
        'avascan.info': '43114',
        'wemixscan.com': '1111',
    };

    // Chains that use Routescan API instead of Etherscan V2
    const ROUTESCAN_CHAINS = new Set(['43114', '1111']);

    function isRoutescanChain(chainId) {
        return ROUTESCAN_CHAINS.has(String(chainId));
    }

    function getEtherscanApiUrl(chainId) {
        const normalizedChainId = String(chainId);
        if (isRoutescanChain(normalizedChainId)) {
            return `https://api.routescan.io/v2/network/mainnet/evm/${normalizedChainId}/etherscan/api`;
        }
        return 'https://api.etherscan.io/v2/api';
    }

    /**
     * Check if URL is an Etherscan-compatible explorer link
     */
    function isEtherscanLink(url) {
        try {
            const urlObj = new URL(url);
            const hostname = urlObj.hostname.replace('www.', '');
            return Object.keys(EXPLORER_CHAIN_MAP).some(domain => 
                hostname === domain || hostname.endsWith('.' + domain)
            );
        } catch {
            return false;
        }
    }

    /**
     * Extract chain ID from Etherscan URL
     */
    function getChainIdFromUrl(url) {
        try {
            const urlObj = new URL(url);
            const hostname = urlObj.hostname.replace('www.', '');
            for (const [domain, chainId] of Object.entries(EXPLORER_CHAIN_MAP)) {
                if (hostname === domain || hostname.endsWith('.' + domain)) {
                    return chainId;
                }
            }
        } catch {}
        return null;
    }

    /**
     * Extract contract address from Etherscan URL
     */
    function extractContractAddress(url) {
        // Pattern: /address/0x... or /token/0x...
        const match = url.match(/\/(address|token)\/(0x[a-fA-F0-9]{40})/i);
        return match ? match[2] : null;
    }

    /**
     * Fetch contract source code from Etherscan API
     */
    async function fetchEtherscanSource(chainId, address, onProgress = null) {
        const apiUrl = getEtherscanApiUrl(chainId);
        const isRoutescan = isRoutescanChain(chainId);
        const apiKey = getNextApiKey();

        const params = new URLSearchParams({
            module: 'contract',
            action: 'getsourcecode',
            address: address,
            apikey: apiKey
        });

        // Etherscan V2 requires chainid, Routescan doesn't
        if (!isRoutescan) {
            params.set('chainid', chainId);
        }

        const fetchUrl = `${apiUrl}?${params}`;
        console.log('[Etherscan] Fetching source:', fetchUrl);

        if (onProgress) onProgress('Fetching contract source from Etherscan...');

        const response = await fetch(fetchUrl);
        if (!response.ok) {
            throw new Error(`Etherscan API error: ${response.status}`);
        }

        const data = await response.json();
        
        if (data.status === '0') {
            throw new Error(data.result || 'Contract source not found');
        }

        const result = data.result[0];
        
        if (!result.SourceCode && !result.ABI) {
            throw new Error('Contract is not verified on Etherscan');
        }

        return result;
    }

    /**
     * Parse Etherscan source code response to extract files
     */
    function parseEtherscanSourceCode(sourceResult) {
        const files = [];
        const contractName = sourceResult.ContractName || 'Contract';
        let sourceCode = sourceResult.SourceCode;

        // Check if source code is JSON (multi-file format)
        if (sourceCode.startsWith('{{')) {
            // Remove extra braces (Etherscan returns {{...}})
            sourceCode = sourceCode.slice(1, -1);
        }

        try {
            // Try to parse as JSON (multi-file or standard input)
            const parsed = JSON.parse(sourceCode);
            
            if (parsed.sources) {
                // Standard Solidity JSON input format
                for (const [filePath, fileData] of Object.entries(parsed.sources)) {
                    if (filePath.endsWith('.sol') && !filePath.endsWith('.t.sol')) {
                        files.push({
                            path: filePath,
                            content: fileData.content
                        });
                    }
                }
            } else {
                // Simple object with file paths as keys
                for (const [filePath, content] of Object.entries(parsed)) {
                    if (filePath.endsWith('.sol') && !filePath.endsWith('.t.sol')) {
                        files.push({
                            path: filePath,
                            content: typeof content === 'string' ? content : content.content
                        });
                    }
                }
            }
        } catch (e) {
            // Single file, plain source code
            files.push({
                path: `${contractName}.sol`,
                content: sourceCode
            });
        }

        return files;
    }

    /**
     * Fetch contract ABI from Etherscan
     */
    async function fetchEtherscanABI(chainId, address) {
        const apiUrl = getEtherscanApiUrl(chainId);
        const isRoutescan = isRoutescanChain(chainId);
        const apiKey = getNextApiKey();

        const params = new URLSearchParams({
            module: 'contract',
            action: 'getabi',
            address: address,
            apikey: apiKey
        });

        if (!isRoutescan) {
            params.set('chainid', chainId);
        }

        const fetchUrl = `${apiUrl}?${params}`;
        console.log('[Etherscan] Fetching ABI:', fetchUrl);

        const response = await fetch(fetchUrl);
        if (!response.ok) {
            throw new Error(`Etherscan API error: ${response.status}`);
        }

        const data = await response.json();
        
        if (data.status === '0') {
            throw new Error(data.result || 'ABI not found');
        }

        return JSON.parse(data.result);
    }

    /**
     * Check if a contract is a proxy and get the implementation address
     * Supports: EIP-1967, EIP-1822 (UUPS), OpenZeppelin Transparent Proxy, etc.
     */
    async function getProxyImplementation(chainId, address, onProgress = null) {
        const apiUrl = getEtherscanApiUrl(chainId);
        const isRoutescan = isRoutescanChain(chainId);
        const apiKey = getNextApiKey();

        // First, try Etherscan's native proxy detection API
        const params = new URLSearchParams({
            module: 'contract',
            action: 'getsourcecode',
            address: address,
            apikey: apiKey
        });

        if (!isRoutescan) {
            params.set('chainid', chainId);
        }

        try {
            const fetchUrl = `${apiUrl}?${params}`;
            const response = await fetch(fetchUrl);
            if (!response.ok) return null;

            const data = await response.json();
            if (data.status === '0' || !data.result[0]) return null;

            const result = data.result[0];
            
            // Check if Etherscan detected this as a proxy
            // Etherscan returns Implementation field for verified proxies
            if (result.Implementation && result.Implementation !== '') {
                console.log(`[Etherscan] Detected proxy, implementation: ${result.Implementation}`);
                return result.Implementation;
            }

            // Check if the contract name contains common proxy patterns
            const contractName = (result.ContractName || '').toLowerCase();
            const isLikelyProxy = contractName.includes('proxy') || 
                                  contractName.includes('upgradeable') ||
                                  contractName.includes('beacon');

            if (!isLikelyProxy) {
                return null;
            }

            // Try to read implementation from storage slots
            // EIP-1967 implementation slot: 0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc
            // EIP-1967 beacon slot: 0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50
            // OpenZeppelin implementation slot: 0x7050c9e0f4ca769c69bd3a8ef740bc37934f8e2c036e5a723fd8ee048ed3f8c3

            const implementationSlots = [
                '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc', // EIP-1967
                '0x7050c9e0f4ca769c69bd3a8ef740bc37934f8e2c036e5a723fd8ee048ed3f8c3', // OpenZeppelin
            ];

            for (const slot of implementationSlots) {
                try {
                    const storageParams = new URLSearchParams({
                        module: 'proxy',
                        action: 'eth_getStorageAt',
                        address: address,
                        position: slot,
                        tag: 'latest',
                        apikey: apiKey
                    });

                    if (!isRoutescan) {
                        storageParams.set('chainid', chainId);
                    }

                    const storageUrl = `${apiUrl}?${storageParams}`;
                    const storageResponse = await fetch(storageUrl);
                    if (!storageResponse.ok) continue;

                    const storageData = await storageResponse.json();
                    if (storageData.result && storageData.result !== '0x0000000000000000000000000000000000000000000000000000000000000000') {
                        // Extract address from storage value (last 40 hex chars)
                        const implAddress = '0x' + storageData.result.slice(-40);
                        if (implAddress !== '0x0000000000000000000000000000000000000000') {
                            console.log(`[Etherscan] Found implementation in storage slot: ${implAddress}`);
                            return implAddress;
                        }
                    }
                } catch (e) {
                    console.warn(`Failed to read storage slot ${slot}:`, e);
                }
            }

        } catch (e) {
            console.warn('Error checking proxy:', e);
        }

        return null;
    }

    // =========================================================================
    // GitHub/GitLab URL Parser
    // =========================================================================

    /**
     * Parse repository URL and extract components
     * NOTE: Always returns the repository root (path: '') to search all .sol files
     * Ignores specific file paths, line numbers (#L123), etc.
     */
    function parseUrl(url) {
        url = url.trim();
        
        // Remove line number anchors (e.g., #L123, #L123-L456)
        url = url.replace(/#L\d+(-L\d+)?$/, '');
        
        // GitHub patterns
        const githubPatterns = [
            // https://github.com/user/repo/tree/branch/path
            /^https?:\/\/github\.com\/([^\/]+)\/([^\/]+)\/tree\/([^\/]+)(?:\/(.+))?$/,
            // https://github.com/user/repo/blob/branch/file
            /^https?:\/\/github\.com\/([^\/]+)\/([^\/]+)\/blob\/([^\/]+)(?:\/(.+))?$/,
            // https://github.com/user/repo
            /^https?:\/\/github\.com\/([^\/]+)\/([^\/]+)\/?$/,
        ];

        // GitLab patterns (gitlab.com)
        const gitlabComPatterns = [
            // https://gitlab.com/user/repo/-/tree/branch/path
            /^https?:\/\/gitlab\.com\/([^\/]+)\/([^\/]+)\/-\/tree\/([^\/]+)(?:\/(.+))?$/,
            // https://gitlab.com/user/repo/-/blob/branch/file
            /^https?:\/\/gitlab\.com\/([^\/]+)\/([^\/]+)\/-\/blob\/([^\/]+)(?:\/(.+))?$/,
            // https://gitlab.com/user/repo
            /^https?:\/\/gitlab\.com\/([^\/]+)\/([^\/]+)\/?$/,
        ];

        // Try GitHub patterns - always use repository root (path: '')
        for (let i = 0; i < githubPatterns.length; i++) {
            const match = url.match(githubPatterns[i]);
            if (match) {
                const result = {
                    platform: 'github',
                    baseUrl: 'https://github.com',
                    apiUrl: 'https://api.github.com',
                    owner: match[1],
                    repo: match[2].replace(/\.git$/, ''),
                    branch: match[3] || 'main',
                    path: '',  // Always search from repository root
                    type: 'directory'
                };
                return result;
            }
        }

        // Try GitLab.com patterns - always use repository root (path: '')
        for (let i = 0; i < gitlabComPatterns.length; i++) {
            const match = url.match(gitlabComPatterns[i]);
            if (match) {
                return {
                    platform: 'gitlab',
                    baseUrl: 'https://gitlab.com',
                    apiUrl: 'https://gitlab.com/api/v4',
                    owner: match[1],
                    repo: match[2].replace(/\.git$/, ''),
                    branch: match[3] || 'main',
                    path: '',  // Always search from repository root
                    type: 'directory'
                };
            }
        }

        // Try self-hosted GitLab (internal network) - Generic pattern
        // Patterns for: http://host/group/repo, http://host/group/subgroup/repo, etc.
        // Support multi-level groups like: /contract/eth-mainnet/strategy-pool-yield-layer-rseth
        const selfHostedPatterns = [
            // http://host/group/repo/-/tree/branch/path
            /^(https?:\/\/[^\/]+)\/(.+)\/-\/tree\/([^\/]+)(?:\/(.+))?$/,
            // http://host/group/repo/-/blob/branch/file
            /^(https?:\/\/[^\/]+)\/(.+)\/-\/blob\/([^\/]+)(?:\/(.+))?$/,
            // http://host/path (simple form - catch all remaining path as group/repo)
            /^(https?:\/\/[^\/]+)\/(.+?)\/?$/,
        ];

        for (let i = 0; i < selfHostedPatterns.length; i++) {
            const match = url.match(selfHostedPatterns[i]);
            if (match) {
                const baseUrl = match[1];
                const fullPath = match[2];
                
                // For the simple form (last pattern), we need to handle the path differently
                // The path could be: group/repo, group/subgroup/repo, etc.
                let branch = match[3] || 'main';
                
                return {
                    platform: 'gitlab',  // Assume GitLab API for self-hosted
                    baseUrl: baseUrl,
                    apiUrl: `${baseUrl}/api/v4`,
                    owner: fullPath,  // Use full path as owner (GitLab supports this)
                    repo: '',  // Will be combined with owner
                    fullPath: fullPath,  // Store the full path for API calls
                    branch: branch,
                    path: '',  // Always search from repository root
                    type: 'directory'
                };
            }
        }

        throw new Error('Unrecognized URL format. Supports GitHub, GitLab, and self-hosted GitLab repository URLs.');
    }

    /**
     * Fetch JSON with error handling
     */
    async function fetchJSON(url, headers = {}) {
        console.log(`[fetchJSON] URL: ${url}`);
        console.log(`[fetchJSON] Headers:`, headers);
        
        const response = await fetch(url, { headers });
        
        console.log(`[fetchJSON] Response status: ${response.status}`);
        
        if (!response.ok) {
            if (response.status === 404) {
                throw new Error(`Repository or path not found (404). URL: ${url}`);
            } else if (response.status === 403) {
                const rateLimitRemaining = response.headers.get('X-RateLimit-Remaining');
                if (rateLimitRemaining === '0') {
                    throw new Error('GitHub API rate limit reached. Please try again later or use an Access Token.');
                }
                throw new Error('Access denied. For private repositories, please provide an Access Token.');
            } else if (response.status === 401) {
                throw new Error('Authentication failed. Please check if your Access Token is valid.');
            }
            throw new Error(`HTTP Error: ${response.status} ${response.statusText}`);
        }
        
        return response.json();
    }

    /**
     * Fetch file content as text
     */
    async function fetchText(url, headers = {}) {
        const response = await fetch(url, { headers });
        
        if (!response.ok) {
            throw new Error(`Failed to fetch file: ${response.status}`);
        }
        
        return response.text();
    }

    /**
     * GitHub API - Get repository default branch
     */
    async function getGitHubDefaultBranch(owner, repo, token = null) {
        const headers = {
            'Accept': 'application/vnd.github.v3+json'
        };
        if (token) {
            headers['Authorization'] = `token ${token}`;
        }
        
        const data = await fetchJSON(
            `https://api.github.com/repos/${owner}/${repo}`,
            headers
        );
        
        return data.default_branch;
    }

    /**
     * GitHub API - Get directory tree recursively
     */
    async function getGitHubTree(owner, repo, branch, path, token = null, onProgress = null) {
        const headers = {
            'Accept': 'application/vnd.github.v3+json'
        };
        if (token) {
            headers['Authorization'] = `token ${token}`;
        }

        if (onProgress) onProgress('Fetching repository file tree...');

        // Get the tree SHA for the branch
        const refData = await fetchJSON(
            `https://api.github.com/repos/${owner}/${repo}/git/ref/heads/${branch}`,
            headers
        );
        const commitSha = refData.object.sha;

        // Get the full tree
        const treeData = await fetchJSON(
            `https://api.github.com/repos/${owner}/${repo}/git/trees/${commitSha}?recursive=1`,
            headers
        );

        // Filter for .sol files in the specified path
        const solFiles = treeData.tree.filter(item => {
            if (item.type !== 'blob') return false;
            if (!item.path.endsWith('.sol')) return false;
            if (item.path.endsWith('.t.sol')) return false; // Skip test files
            
            // Check if file is within the specified path
            if (path && !item.path.startsWith(path)) return false;
            
            return true;
        });

        return solFiles;
    }

    /**
     * GitHub API - Fetch file contents in parallel batches
     * Optimized for speed: fetches multiple files concurrently
     */
    async function fetchGitHubFiles(owner, repo, branch, files, token = null, onProgress = null) {
        const headers = {};
        if (token) {
            headers['Authorization'] = `token ${token}`;
        }

        const results = [];
        const BATCH_SIZE = 10;  // Fetch 10 files in parallel
        const totalFiles = files.length;
        let completed = 0;

        if (onProgress) {
            onProgress(`Fetching ${totalFiles} files in parallel...`);
        }

        // Process files in batches
        for (let i = 0; i < files.length; i += BATCH_SIZE) {
            const batch = files.slice(i, i + BATCH_SIZE);
            
            // Fetch all files in this batch in parallel
            const batchPromises = batch.map(async (file) => {
                try {
                    const content = await fetchText(
                        `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${file.path}`,
                        headers
                    );
                    return {
                        path: file.path,
                        content: content
                    };
                } catch (e) {
                    console.warn(`Failed to fetch ${file.path}:`, e);
                    return null;
                }
            });

            const batchResults = await Promise.all(batchPromises);
            
            // Add successful results
            for (const result of batchResults) {
                if (result) {
                    results.push(result);
                }
                completed++;
            }

            if (onProgress) {
                onProgress(`Fetched ${completed}/${totalFiles} files...`);
            }
        }

        return results;
    }

    /**
     * GitLab API - Get project ID
     * Supports full path like: group/subgroup/repo
     */
    async function getGitLabProjectId(apiUrl, owner, repo, fullPath = null, token = null) {
        const headers = {};
        if (token) {
            headers['PRIVATE-TOKEN'] = token;
            console.log(`[GitLab] Using token: ${token.substring(0, 8)}...`);
        } else {
            console.log(`[GitLab] No token provided!`);
        }
        
        // Use fullPath if provided, otherwise combine owner/repo
        const projectPath = encodeURIComponent(fullPath || (repo ? `${owner}/${repo}` : owner));
        
        console.log(`[GitLab] Fetching project: ${apiUrl}/projects/${projectPath}`);
        console.log(`[GitLab] fullPath: ${fullPath}, owner: ${owner}, repo: ${repo}`);
        
        const data = await fetchJSON(
            `${apiUrl}/projects/${projectPath}`,
            headers
        );
        
        console.log(`[GitLab] Project ID: ${data.id}, Name: ${data.name}, Default Branch: ${data.default_branch}`);
        return {
            id: data.id,
            defaultBranch: data.default_branch || 'main'
        };
    }

    /**
     * GitLab API - Get repository tree
     */
    async function getGitLabTree(apiUrl, projectId, branch, path, token = null, onProgress = null) {
        const headers = {};
        if (token) {
            headers['PRIVATE-TOKEN'] = token;
        }

        if (onProgress) onProgress('Fetching repository file tree...');

        const allFiles = [];
        let page = 1;
        let hasMore = true;

        while (hasMore) {
            const params = new URLSearchParams({
                ref: branch,
                recursive: 'true',
                per_page: '100',
                page: page.toString()
            });
            
            if (path) {
                params.set('path', path);
            }

            const data = await fetchJSON(
                `${apiUrl}/projects/${projectId}/repository/tree?${params}`,
                headers
            );

            if (data.length === 0) {
                hasMore = false;
            } else {
                allFiles.push(...data);
                page++;
            }
        }

        // Filter for .sol files
        return allFiles.filter(item => {
            if (item.type !== 'blob') return false;
            if (!item.path.endsWith('.sol')) return false;
            if (item.path.endsWith('.t.sol')) return false;
            return true;
        });
    }

    /**
     * GitLab API - Fetch file contents
     */
    /**
     * GitLab API - Fetch file contents in parallel batches
     * Optimized for speed: fetches multiple files concurrently
     */
    async function fetchGitLabFiles(apiUrl, projectId, branch, files, token = null, onProgress = null) {
        const headers = {};
        if (token) {
            headers['PRIVATE-TOKEN'] = token;
        }

        const results = [];
        const BATCH_SIZE = 10;  // Fetch 10 files in parallel
        const totalFiles = files.length;
        let completed = 0;

        if (onProgress) {
            onProgress(`Fetching ${totalFiles} files in parallel...`);
        }

        // Process files in batches
        for (let i = 0; i < files.length; i += BATCH_SIZE) {
            const batch = files.slice(i, i + BATCH_SIZE);
            
            // Fetch all files in this batch in parallel
            const batchPromises = batch.map(async (file) => {
                try {
                    const encodedPath = encodeURIComponent(file.path);
                    const content = await fetchText(
                        `${apiUrl}/projects/${projectId}/repository/files/${encodedPath}/raw?ref=${branch}`,
                        headers
                    );
                    return {
                        path: file.path,
                        content: content
                    };
                } catch (e) {
                    console.warn(`Failed to fetch ${file.path}:`, e);
                    return null;
                }
            });

            const batchResults = await Promise.all(batchPromises);
            
            // Add successful results
            for (const result of batchResults) {
                if (result) {
                    results.push(result);
                }
                completed++;
            }

            if (onProgress) {
                onProgress(`Fetched ${completed}/${totalFiles} files...`);
            }
        }

        return results;
    }

    /**
     * Fetch contract source from Etherscan-compatible explorer
     * Automatically detects proxy contracts and fetches implementation
     */
    async function fetchFromEtherscan(url, onProgress = null) {
        const chainId = getChainIdFromUrl(url);
        const address = extractContractAddress(url);

        if (!chainId) {
            throw new Error('Could not determine chain from URL');
        }

        if (!address) {
            throw new Error('Could not extract contract address from URL');
        }

        if (onProgress) {
            onProgress(`Fetching contract ${address.slice(0, 10)}... from Etherscan...`);
        }

        // Fetch source code
        let sourceResult = await fetchEtherscanSource(chainId, address, onProgress);
        
        // Check if this is a proxy contract
        let proxyInfo = null;
        let implementationAddress = null;
        
        // Etherscan returns Implementation field for verified proxies
        if (sourceResult.Implementation && sourceResult.Implementation !== '') {
            implementationAddress = sourceResult.Implementation;
        } else {
            // Try to detect proxy via other means
            implementationAddress = await getProxyImplementation(chainId, address, onProgress);
        }
        
        // If this is a proxy, fetch the implementation contract instead
        if (implementationAddress) {
            if (onProgress) {
                onProgress(`Detected proxy contract, fetching implementation ${implementationAddress.slice(0, 10)}...`);
            }
            
            proxyInfo = {
                isProxy: true,
                proxyAddress: address,
                proxyContractName: sourceResult.ContractName,
                implementationAddress: implementationAddress
            };
            
            try {
                // Fetch the implementation contract's source code
                sourceResult = await fetchEtherscanSource(chainId, implementationAddress, onProgress);
                console.log(`[Etherscan] Fetched implementation contract: ${sourceResult.ContractName}`);
            } catch (e) {
                console.warn('Failed to fetch implementation source, using proxy source:', e);
                proxyInfo.implementationFetchFailed = true;
            }
        }
        
        // Parse source code into files
        const files = parseEtherscanSourceCode(sourceResult);

        if (files.length === 0) {
            throw new Error('No Solidity source files found in contract');
        }

        // Also try to get the ABI for later use (from implementation if proxy)
        let abi = null;
        const abiAddress = implementationAddress || address;
        try {
            abi = await fetchEtherscanABI(chainId, abiAddress);
        } catch (e) {
            console.warn('Could not fetch ABI:', e);
        }

        if (onProgress) {
            const proxyNote = proxyInfo ? ' (implementation)' : '';
            onProgress(`Found ${files.length} source files${proxyNote}`);
        }

        return {
            files: files,
            metadata: {
                platform: 'etherscan',
                chainId: chainId,
                address: proxyInfo ? implementationAddress : address,
                contractName: sourceResult.ContractName,
                compiler: sourceResult.CompilerVersion,
                optimization: sourceResult.OptimizationUsed === '1',
                runs: parseInt(sourceResult.Runs) || 200,
                totalFiles: files.length,
                abi: abi,  // Include ABI if available
                proxy: proxyInfo  // Include proxy info if detected
            }
        };
    }

    /**
     * Main function - Fetch all Solidity files from a repository URL or Etherscan link
     * @param {string} url - Repository URL or Etherscan contract URL
     * @param {string|null} token - Access token for private repos (or Etherscan API key)
     * @param {Function|null} onProgress - Progress callback
     * @param {string|null} branch - Override branch (optional, for repos only)
     */
    async function fetchSolidityFiles(url, token = null, onProgress = null, branch = null) {
        // Check if this is an Etherscan link
        if (isEtherscanLink(url)) {
            return fetchFromEtherscan(url, onProgress);
        }

        const parsed = parseUrl(url);
        
        // Override branch if provided
        if (branch) {
            parsed.branch = branch;
            console.log(`[RepoFetcher] Using override branch: ${branch}`);
        }
        
        if (onProgress) {
            onProgress(`Connecting to ${parsed.platform === 'github' ? 'GitHub' : 'GitLab'}...`);
        }

        let files;
        let solFiles;

        if (parsed.platform === 'github') {
            // If no branch specified, get default branch
            if (!parsed.branch || parsed.branch === 'main') {
                try {
                    const defaultBranch = await getGitHubDefaultBranch(parsed.owner, parsed.repo, token);
                    parsed.branch = defaultBranch;
                } catch (e) {
                    // Try common branch names
                    parsed.branch = 'main';
                }
            }

            // Get file tree
            solFiles = await getGitHubTree(
                parsed.owner, 
                parsed.repo, 
                parsed.branch, 
                parsed.path, 
                token,
                onProgress
            );

            if (solFiles.length === 0) {
                throw new Error('No Solidity files found. Please verify the path is correct.');
            }

            if (onProgress) {
                onProgress(`Found ${solFiles.length} Solidity files, fetching contents...`);
            }

            // Fetch file contents
            files = await fetchGitHubFiles(
                parsed.owner,
                parsed.repo,
                parsed.branch,
                solFiles,
                token,
                onProgress
            );

        } else if (parsed.platform === 'gitlab') {
            // Get project info - use fullPath for multi-level groups
            const projectInfo = await getGitLabProjectId(
                parsed.apiUrl, 
                parsed.owner, 
                parsed.repo, 
                parsed.fullPath,  // Pass full path for self-hosted GitLab
                token
            );
            
            // Use parsed branch if specified, otherwise use project's default branch
            const branch = parsed.branch || projectInfo.defaultBranch;
            console.log(`[GitLab] Using branch: ${branch}`);

            // Get file tree
            solFiles = await getGitLabTree(
                parsed.apiUrl,
                projectInfo.id,
                branch,
                parsed.path,
                token,
                onProgress
            );

            if (solFiles.length === 0) {
                throw new Error('No Solidity files found. Please check if the path is correct.');
            }

            if (onProgress) {
                onProgress(`Found ${solFiles.length} Solidity files, fetching content...`);
            }

            // Fetch file contents
            files = await fetchGitLabFiles(
                parsed.apiUrl,
                projectInfo.id,
                branch,
                solFiles,
                token,
                onProgress
            );
        }

        return {
            files: files,
            metadata: {
                platform: parsed.platform,
                owner: parsed.owner,
                repo: parsed.repo,
                branch: parsed.branch,
                path: parsed.path,
                totalFiles: files.length
            }
        };
    }

    /**
     * Get list of branches for a repository
     */
    async function getBranches(url, token = null) {
        const parsed = parseUrl(url);
        const branches = [];

        if (parsed.platform === 'github') {
            const headers = {
                'Accept': 'application/vnd.github.v3+json'
            };
            if (token) {
                headers['Authorization'] = `token ${token}`;
            }
            
            const data = await fetchJSON(
                `https://api.github.com/repos/${parsed.owner}/${parsed.repo}/branches`,
                headers
            );
            
            for (const branch of data) {
                branches.push(branch.name);
            }
        } else if (parsed.platform === 'gitlab') {
            const headers = {};
            if (token) {
                headers['PRIVATE-TOKEN'] = token;
            }
            
            // Get project info first
            const projectInfo = await getGitLabProjectId(
                parsed.apiUrl, 
                parsed.owner, 
                parsed.repo, 
                parsed.fullPath,
                token
            );
            
            const data = await fetchJSON(
                `${parsed.apiUrl}/projects/${projectInfo.id}/repository/branches`,
                headers
            );
            
            for (const branch of data) {
                branches.push(branch.name);
            }
        }

        return {
            branches: branches,
            platform: parsed.platform
        };
    }

    // Public API
    return {
        // URL parsing
        parseUrl,
        isEtherscanLink,
        getChainIdFromUrl,
        extractContractAddress,
        
        // Main functions
        fetchSolidityFiles,
        getBranches,
        
        // GitHub functions
        getGitHubDefaultBranch,
        getGitHubTree,
        fetchGitHubFiles,
        
        // GitLab functions
        getGitLabProjectId,
        getGitLabTree,
        fetchGitLabFiles,
        
        // Etherscan functions
        fetchEtherscanSource,
        fetchEtherscanABI,
        parseEtherscanSourceCode,
        fetchFromEtherscan,
        
        // Constants
        EXPLORER_CHAIN_MAP
    };
})();

// Export for module systems
if (typeof module !== 'undefined' && module.exports) {
    module.exports = RepoFetcher;
}
