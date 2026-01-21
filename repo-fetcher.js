/**
 * Repository Fetcher - Fetch Solidity files from GitHub/GitLab
 * 
 * Supports:
 * - GitHub repository URLs
 * - GitLab repository URLs (including self-hosted/internal)
 * - Specific directory paths
 * - Single file URLs
 */

const RepoFetcher = (function() {
    'use strict';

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
     * GitHub API - Fetch file contents
     */
    async function fetchGitHubFiles(owner, repo, branch, files, token = null, onProgress = null) {
        const headers = {};
        if (token) {
            headers['Authorization'] = `token ${token}`;
        }

        const results = [];
        let completed = 0;

        for (const file of files) {
            if (onProgress) {
                onProgress(`Fetching file (${completed + 1}/${files.length}): ${file.path}`);
            }

            try {
                // Use raw.githubusercontent.com for file content
                const content = await fetchText(
                    `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${file.path}`,
                    headers
                );
                
                results.push({
                    path: file.path,
                    content: content
                });
            } catch (e) {
                console.warn(`Failed to fetch ${file.path}:`, e);
            }

            completed++;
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
    async function fetchGitLabFiles(apiUrl, projectId, branch, files, token = null, onProgress = null) {
        const headers = {};
        if (token) {
            headers['PRIVATE-TOKEN'] = token;
        }

        const results = [];
        let completed = 0;

        for (const file of files) {
            if (onProgress) {
                onProgress(`Fetching file (${completed + 1}/${files.length}): ${file.path}`);
            }

            try {
                const encodedPath = encodeURIComponent(file.path);
                
                // For raw endpoint, we need to fetch as text
                const content = await fetchText(
                    `${apiUrl}/projects/${projectId}/repository/files/${encodedPath}/raw?ref=${branch}`,
                    headers
                );
                
                results.push({
                    path: file.path,
                    content: content
                });
            } catch (e) {
                console.warn(`Failed to fetch ${file.path}:`, e);
            }

            completed++;
        }

        return results;
    }

    /**
     * Main function - Fetch all Solidity files from a repository URL
     * @param {string} url - Repository URL
     * @param {string|null} token - Access token for private repos
     * @param {Function|null} onProgress - Progress callback
     * @param {string|null} branch - Override branch (optional)
     */
    async function fetchSolidityFiles(url, token = null, onProgress = null, branch = null) {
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
        parseUrl,
        fetchSolidityFiles,
        getBranches,
        getGitHubDefaultBranch,
        getGitHubTree,
        fetchGitHubFiles,
        getGitLabProjectId,
        getGitLabTree,
        fetchGitLabFiles
    };
})();

// Export for module systems
if (typeof module !== 'undefined' && module.exports) {
    module.exports = RepoFetcher;
}
