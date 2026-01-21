/**
 * Solidity Signature Extractor - Main Application
 */

(function() {
    'use strict';

    // =========================================================================
    // State Management
    // =========================================================================
    
    const state = {
        results: {
            functions: [],
            errors: [],
            stats: null
        },
        files: [],  // Store original files for ABI generation
        filteredResults: [],
        abiData: [],  // Store generated ABIs per contract
        currentTab: 'functions',
        currentPage: 1,
        pageSize: 10,
        sortField: null,
        sortDirection: 'asc',
        searchQuery: '',
        filesCount: 0
    };

    // =========================================================================
    // DOM Elements
    // =========================================================================

    const elements = {
        // Input
        repoUrl: document.getElementById('repoUrl'),
        accessToken: document.getElementById('accessToken'),
        extractBtn: document.getElementById('extractBtn'),
        
        // Branch selection
        branchSection: document.getElementById('branchSection'),
        branchSelect: document.getElementById('branchSelect'),
        loadBranchesBtn: document.getElementById('loadBranchesBtn'),
        
        // Examples
        exampleBtns: document.querySelectorAll('.example-btn'),
        
        // Help Modal
        helpBtn: document.getElementById('helpBtn'),
        helpModal: document.getElementById('helpModal'),
        closeHelp: document.getElementById('closeHelp'),
        
        // Progress
        progressSection: document.getElementById('progressSection'),
        progressBar: document.getElementById('progressBar'),
        progressText: document.getElementById('progressText'),
        progressDetails: document.getElementById('progressDetails'),
        
        // Error
        errorSection: document.getElementById('errorSection'),
        errorMessage: document.getElementById('errorMessage'),
        retryBtn: document.getElementById('retryBtn'),
        
        // Results
        resultsSection: document.getElementById('resultsSection'),
        proxyInfoBanner: document.getElementById('proxyInfoBanner'),
        proxyInfoText: document.getElementById('proxyInfoText'),
        filesCount: document.getElementById('filesCount'),
        functionsCount: document.getElementById('functionsCount'),
        errorsCount: document.getElementById('errorsCount'),
        structsCount: document.getElementById('structsCount'),
        
        // Search & Filter
        searchInput: document.getElementById('searchInput'),
        tabBtns: document.querySelectorAll('.tab-btn'),
        
        // Table
        resultsTable: document.getElementById('resultsTable'),
        resultsBody: document.getElementById('resultsBody'),
        
        // Pagination
        pagination: document.getElementById('pagination'),
        prevPage: document.getElementById('prevPage'),
        nextPage: document.getElementById('nextPage'),
        currentPage: document.getElementById('currentPage'),
        totalPages: document.getElementById('totalPages'),
        pageSize: document.getElementById('pageSize'),
        
        // Export
        copyBtn: document.getElementById('copyBtn'),
        exportBtn: document.getElementById('exportBtn'),
        dropdownItems: document.querySelectorAll('.dropdown-item'),
        
        // 4byte Upload
        upload4byteBtn: document.getElementById('upload4byteBtn'),
        
        // ABI
        abiSection: document.getElementById('abiSection'),
        abiList: document.getElementById('abiList'),
        
        // Debug
        debugSection: document.getElementById('debugSection'),
        debugOutput: document.getElementById('debugOutput'),
        
        // Toast
        toastContainer: document.getElementById('toastContainer')
    };

    // =========================================================================
    // UI Helpers
    // =========================================================================

    function showSection(section) {
        elements.progressSection.classList.add('hidden');
        elements.errorSection.classList.add('hidden');
        elements.resultsSection.classList.add('hidden');
        elements.debugSection.classList.add('hidden');
        
        if (section) {
            section.classList.remove('hidden');
        }
    }

    function setLoading(loading) {
        elements.extractBtn.disabled = loading;
        elements.extractBtn.classList.toggle('loading', loading);
        elements.repoUrl.disabled = loading;
    }

    function updateProgress(text, percent = null, details = '') {
        elements.progressText.textContent = text;
        elements.progressDetails.textContent = details;
        
        if (percent !== null) {
            elements.progressBar.style.width = `${percent}%`;
        }
    }

    function showError(message) {
        elements.errorMessage.textContent = message;
        showSection(elements.errorSection);
    }

    function showToast(message, type = 'success') {
        const toast = document.createElement('div');
        toast.className = `toast toast-${type}`;
        toast.innerHTML = `
            <span class="toast-icon">${type === 'success' ? '✓' : type === 'error' ? '✗' : 'ℹ'}</span>
            <span class="toast-message">${message}</span>
        `;
        
        elements.toastContainer.appendChild(toast);
        
        // Trigger animation
        setTimeout(() => toast.classList.add('show'), 10);
        
        // Remove after delay
        setTimeout(() => {
            toast.classList.remove('show');
            setTimeout(() => toast.remove(), 300);
        }, 3000);
    }

    // =========================================================================
    // Data Processing
    // =========================================================================

    function filterResults() {
        let results = [];
        
        // Get results based on tab
        if (state.currentTab === 'functions') {
            results = state.results.functions;
        } else if (state.currentTab === 'errors') {
            results = state.results.errors;
        } else if (state.currentTab === 'abi') {
            // ABI tab - handled separately
            return;
        } else {
            results = [...state.results.functions, ...state.results.errors];
        }
        
        // Apply search filter
        if (state.searchQuery) {
            const query = state.searchQuery.toLowerCase();
            results = results.filter(item => 
                item.name.toLowerCase().includes(query) ||
                item.signature.toLowerCase().includes(query) ||
                item.selector.toLowerCase().includes(query) ||
                item.source.toLowerCase().includes(query)
            );
        }
        
        // Apply sorting
        if (state.sortField) {
            results = [...results].sort((a, b) => {
                const aVal = a[state.sortField] || '';
                const bVal = b[state.sortField] || '';
                const cmp = aVal.localeCompare(bVal);
                return state.sortDirection === 'asc' ? cmp : -cmp;
            });
        }
        
        state.filteredResults = results;
    }

    function getPagedResults() {
        if (state.pageSize === 'all') {
            return state.filteredResults;
        }
        
        const start = (state.currentPage - 1) * state.pageSize;
        const end = start + state.pageSize;
        return state.filteredResults.slice(start, end);
    }

    function getTotalPages() {
        if (state.pageSize === 'all') return 1;
        return Math.max(1, Math.ceil(state.filteredResults.length / state.pageSize));
    }

    // =========================================================================
    // Rendering
    // =========================================================================

    function renderStats() {
        elements.filesCount.textContent = state.filesCount;
        elements.functionsCount.textContent = state.results.functions.length;
        elements.errorsCount.textContent = state.results.errors.length;
        elements.structsCount.textContent = state.results.stats?.structs || 0;
        
        // Show proxy info banner if applicable
        if (state.metadata && state.metadata.proxy && state.metadata.proxy.isProxy) {
            const proxy = state.metadata.proxy;
            const proxyAddr = `<span class="proxy-address">${proxy.proxyAddress}</span>`;
            const implAddr = `<span class="proxy-address">${proxy.implementationAddress}</span>`;
            
            if (proxy.implementationFetchFailed) {
                elements.proxyInfoText.innerHTML = `Proxy contract detected at ${proxyAddr}. Implementation source unavailable.`;
            } else {
                elements.proxyInfoText.innerHTML = `Proxy contract detected at ${proxyAddr}. Showing implementation contract at ${implAddr} (${state.metadata.contractName || 'Contract'}).`;
            }
            elements.proxyInfoBanner.classList.remove('hidden');
        } else {
            elements.proxyInfoBanner.classList.add('hidden');
        }
    }

    function renderTable() {
        const pagedResults = getPagedResults();
        
        if (pagedResults.length === 0) {
            elements.resultsBody.innerHTML = `
                <tr class="empty-row">
                    <td colspan="6">
                        <div class="empty-state">
                            <span class="empty-icon">🔍</span>
                            <p>No matching results found</p>
                        </div>
                    </td>
                </tr>
            `;
            return;
        }
        
        elements.resultsBody.innerHTML = pagedResults.map(item => `
            <tr>
                <td class="col-type">
                    <span class="type-badge type-${item.type}">${item.type === 'function' ? 'Function' : 'Error'}</span>
                </td>
                <td class="col-name">
                    <code>${escapeHtml(item.name)}</code>
                </td>
                <td class="col-selector">
                    <code class="selector" title="Click to copy">${item.selector}</code>
                </td>
                <td class="col-signature">
                    <code class="signature" title="${escapeHtml(item.signature)}">${escapeHtml(truncate(item.signature, 60))}</code>
                </td>
                <td class="col-source">
                    <span class="source-file" title="${escapeHtml(item.source)}">${escapeHtml(getFileName(item.source))}</span>
                </td>
                <td class="col-actions">
                    <button class="btn-icon-sm copy-sig-btn" data-signature="${escapeHtml(item.signature)}" title="Copy signature">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                            <rect x="9" y="9" width="13" height="13" rx="2" ry="2"/>
                            <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
                        </svg>
                    </button>
                </td>
            </tr>
        `).join('');
        
        // Add click handlers for copy buttons
        elements.resultsBody.querySelectorAll('.copy-sig-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                copyToClipboard(btn.dataset.signature);
                showToast('Signature copied');
            });
        });
        
        // Add click handlers for selectors
        elements.resultsBody.querySelectorAll('.selector').forEach(el => {
            el.addEventListener('click', () => {
                copyToClipboard(el.textContent);
                showToast('Selector copied');
            });
        });
    }

    function renderPagination() {
        const totalPages = getTotalPages();
        
        elements.currentPage.textContent = state.currentPage;
        elements.totalPages.textContent = totalPages;
        
        elements.prevPage.disabled = state.currentPage <= 1;
        elements.nextPage.disabled = state.currentPage >= totalPages;
    }

    function renderABI() {
        if (state.abiData.length === 0) {
            elements.abiList.innerHTML = `
                <div class="empty-state" style="padding: 2rem;">
                    <span class="empty-icon">📄</span>
                    <p>No contract ABI found</p>
                </div>
            `;
            return;
        }
        
        elements.abiList.innerHTML = state.abiData.map((item, index) => `
            <div class="abi-item">
                <div class="abi-header" data-index="${index}">
                    <span class="abi-file-name">
                        <span class="icon">📄</span>
                        ${escapeHtml(item.contractName)} 
                        <span style="color: var(--text-muted); font-weight: normal; font-size: 0.75rem;">(${(item.functions || []).length} functions, ${(item.errors || []).length} errors)</span>
                    </span>
                    <div class="abi-actions">
                        <button class="btn-icon-sm copy-abi-btn" data-index="${index}" title="Copy ABI">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                <rect x="9" y="9" width="13" height="13" rx="2" ry="2"/>
                                <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
                            </svg>
                        </button>
                    </div>
                </div>
                <div class="abi-content" id="abi-content-${index}">
                    <pre>${escapeHtml(JSON.stringify(item.abi, null, 2))}</pre>
                </div>
            </div>
        `).join('');
        
        // Add click handlers
        elements.abiList.querySelectorAll('.abi-header').forEach(header => {
            header.addEventListener('click', (e) => {
                if (e.target.closest('.copy-abi-btn')) return;
                const index = header.dataset.index;
                const content = document.getElementById(`abi-content-${index}`);
                content.classList.toggle('show');
            });
        });
        
        elements.abiList.querySelectorAll('.copy-abi-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const index = btn.dataset.index;
                const abi = state.abiData[index].abi;
                copyToClipboard(JSON.stringify(abi, null, 2));
                showToast(`Copied ABI for ${state.abiData[index].contractName}`);
            });
        });
    }

    function render() {
        if (state.currentTab === 'abi') {
            // Show ABI section, hide table
            elements.resultsTable.parentElement.classList.add('hidden');
            elements.pagination.classList.add('hidden');
            elements.abiSection.classList.remove('hidden');
            renderABI();
        } else {
            // Show table, hide ABI section
            elements.resultsTable.parentElement.classList.remove('hidden');
            elements.pagination.classList.remove('hidden');
            elements.abiSection.classList.add('hidden');
            filterResults();
            renderTable();
            renderPagination();
        }
    }

    // =========================================================================
    // ABI Generation
    // =========================================================================

    function generateABIData(results) {
        // Group results by source file
        const fileMap = new Map();
        
        for (const func of results.functions) {
            if (!fileMap.has(func.source)) {
                fileMap.set(func.source, { functions: [], errors: [] });
            }
            fileMap.get(func.source).functions.push(func);
        }
        
        for (const error of results.errors) {
            if (!fileMap.has(error.source)) {
                fileMap.set(error.source, { functions: [], errors: [] });
            }
            fileMap.get(error.source).errors.push(error);
        }
        
        // Generate ABI for each file
        const abiData = [];
        
        for (const [source, data] of fileMap) {
            const abi = [];
            
            // Add functions to ABI
            for (const func of data.functions) {
                const abiItem = {
                    type: 'function',
                    name: func.name,
                    inputs: parseInputsFromSignature(func.signature, func.name),
                    outputs: [],
                    stateMutability: 'nonpayable'
                };
                abi.push(abiItem);
            }
            
            // Add errors to ABI
            for (const error of data.errors) {
                const abiItem = {
                    type: 'error',
                    name: error.name,
                    inputs: parseInputsFromSignature(error.signature, error.name)
                };
                abi.push(abiItem);
            }
            
            abiData.push({
                contractName: source,
                functions: data.functions,
                errors: data.errors,
                abi: abi
            });
        }
        
        return abiData;
    }

    function parseInputsFromSignature(signature, name) {
        // Extract params from signature: funcName(type1,type2,...) -> [type1, type2, ...]
        const match = signature.match(/\((.*)$/);
        if (!match) return [];
        
        const paramsStr = match[1].slice(0, -1); // Remove trailing )
        if (!paramsStr) return [];
        
        const inputs = [];
        let depth = 0;
        let current = '';
        let paramIndex = 0;
        
        for (const char of paramsStr) {
            if (char === '(' || char === '[') {
                depth++;
                current += char;
            } else if (char === ')' || char === ']') {
                depth--;
                current += char;
            } else if (char === ',' && depth === 0) {
                if (current.trim()) {
                    inputs.push({
                        name: `param${paramIndex}`,
                        type: current.trim(),
                        internalType: current.trim()
                    });
                    paramIndex++;
                }
                current = '';
            } else {
                current += char;
            }
        }
        
        if (current.trim()) {
            inputs.push({
                name: `param${paramIndex}`,
                type: current.trim(),
                internalType: current.trim()
            });
        }
        
        return inputs;
    }

    // =========================================================================
    // 4byte Upload
    // =========================================================================

    async function uploadTo4byte() {
        const functions = state.results.functions;
        const errors = state.results.errors;
        
        if (functions.length === 0 && errors.length === 0) {
            showToast('No signatures to upload', 'error');
            return;
        }
        
        // Set loading state on button
        if (elements.upload4byteBtn) {
            elements.upload4byteBtn.classList.add('loading');
            elements.upload4byteBtn.disabled = true;
        }
        
        // Collect all signatures
        const functionSignatures = functions.map(f => f.signature);
        const errorSignatures = errors.map(e => e.signature);
        
        const allSignatures = [...functionSignatures, ...errorSignatures];
        
        // Batch upload - 30 signatures per batch
        const BATCH_SIZE = 30;
        const totalBatches = Math.ceil(allSignatures.length / BATCH_SIZE);
        let successCount = 0;
        let failedCount = 0;
        
        showToast(`Uploading ${allSignatures.length} signatures in ${totalBatches} batches...`, 'info');
        
        try {
            for (let i = 0; i < allSignatures.length; i += BATCH_SIZE) {
                const batch = allSignatures.slice(i, i + BATCH_SIZE);
                const batchNum = Math.floor(i / BATCH_SIZE) + 1;
                
                try {
                    const response = await fetch('https://www.4byte.directory/api/v1/import-solidity/', {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/json'
                        },
                        body: JSON.stringify({
                            source_code: batch.map(sig => `function ${sig};`).join('\n')
                        })
                    });
                    
                    if (!response.ok) {
                        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
                    }
                    
                    const data = await response.json();
                    successCount += data.num_processed || batch.length;
                    
                    // Add small delay between batches to avoid rate limiting
                    if (i + BATCH_SIZE < allSignatures.length) {
                        await new Promise(resolve => setTimeout(resolve, 500));
                    }
                    
                } catch (error) {
                    console.error(`Batch ${batchNum} upload error:`, error);
                    failedCount += batch.length;
                }
            }
            
            // Final summary
            if (failedCount === 0) {
                showToast(`Upload complete! ${successCount} signatures uploaded`);
            } else {
                showToast(`Upload complete: ${successCount} succeeded, ${failedCount} failed`, 'warning');
            }
        } finally {
            // Remove loading state
            if (elements.upload4byteBtn) {
                elements.upload4byteBtn.classList.remove('loading');
                elements.upload4byteBtn.disabled = false;
            }
        }
    }

    // =========================================================================
    // Export Functions
    // =========================================================================

    function exportMarkdown() {
        let md = '# Solidity Function Signatures\n\n';
        
        if (state.results.functions.length > 0) {
            md += '## Functions\n\n';
            md += '| Function Name | Sighash | Function Signature |\n';
            md += '| ------------- | ------- | ------------------ |\n';
            
            for (const func of state.results.functions) {
                md += `| ${func.name} | ${func.selector} | ${func.signature} |\n`;
            }
        }
        
        if (state.results.errors.length > 0) {
            md += '\n## Errors\n\n';
            md += '| Error Name | Sighash | Error Signature |\n';
            md += '| ---------- | ------- | --------------- |\n';
            
            for (const error of state.results.errors) {
                md += `| ${error.name} | ${error.selector} | ${error.signature} |\n`;
            }
        }
        
        return md;
    }

    function exportJSON() {
        return JSON.stringify({
            functions: state.results.functions,
            errors: state.results.errors,
            stats: state.results.stats
        }, null, 2);
    }

    function exportCSV() {
        const allResults = [...state.results.functions, ...state.results.errors];
        
        let csv = 'Type,Name,Selector,Signature,Source\n';
        
        for (const item of allResults) {
            csv += `"${item.type}","${item.name}","${item.selector}","${item.signature.replace(/"/g, '""')}","${item.source}"\n`;
        }
        
        return csv;
    }

    function downloadFile(content, filename, mimeType) {
        const blob = new Blob([content], { type: mimeType });
        const url = URL.createObjectURL(blob);
        
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        
        URL.revokeObjectURL(url);
    }

    // =========================================================================
    // Utility Functions
    // =========================================================================

    function escapeHtml(str) {
        const div = document.createElement('div');
        div.textContent = str;
        return div.innerHTML;
    }

    function truncate(str, maxLen) {
        if (str.length <= maxLen) return str;
        return str.substring(0, maxLen - 3) + '...';
    }

    function getFileName(path) {
        return path.split('/').pop();
    }

    async function copyToClipboard(text) {
        try {
            await navigator.clipboard.writeText(text);
            return true;
        } catch (e) {
            // Fallback
            const textarea = document.createElement('textarea');
            textarea.value = text;
            document.body.appendChild(textarea);
            textarea.select();
            document.execCommand('copy');
            document.body.removeChild(textarea);
            return true;
        }
    }

    // =========================================================================
    // Main Extract Function
    // =========================================================================

    async function extractSignatures() {
        const url = elements.repoUrl.value.trim();
        const tokenValue = elements.accessToken ? elements.accessToken.value.trim() : '';
        const token = tokenValue || null;  // Convert empty string to null
        const selectedBranch = elements.branchSelect ? elements.branchSelect.value : '';
        
        console.log(`[App] URL: ${url}`);
        console.log(`[App] Token (final): ${token ? token.substring(0, 8) + '...' : 'null'}`);
        console.log(`[App] Selected branch: ${selectedBranch || '(default)'}`);
        
        if (!url) {
            showToast('Please enter a repository URL', 'error');
            elements.repoUrl.focus();
            return;
        }
        
        setLoading(true);
        showSection(elements.progressSection);
        updateProgress('Parsing URL...', 0);
        
        try {
            // Fetch files from repository or Etherscan
            const { files, metadata } = await RepoFetcher.fetchSolidityFiles(
                url,
                token || null, // Use token if provided
                (msg) => updateProgress(msg, null, ''),
                selectedBranch || null  // Use selected branch if provided
            );
            
            state.filesCount = files.length;
            state.files = files;
            
            // Show proxy detection message if applicable
            if (metadata.proxy && metadata.proxy.isProxy) {
                const proxyNote = metadata.proxy.implementationFetchFailed 
                    ? `(Proxy detected: ${metadata.proxy.proxyAddress.slice(0, 10)}..., but implementation source unavailable)`
                    : `(Proxy detected: using implementation ${metadata.proxy.implementationAddress.slice(0, 10)}...)`;
                updateProgress(`Parsing ${files.length} Solidity files... ${proxyNote}`, 50);
            } else {
                updateProgress(`Parsing ${files.length} Solidity files...`, 50);
            }
            
            // Parse files
            const results = SolidityParser.processFiles(files);
            
            updateProgress('Processing complete!', 100, `Functions: ${results.functions.length}, Errors: ${results.errors.length}`);
            
            // Generate ABI data per contract
            // If Etherscan returned an ABI directly, use it as a fallback
            state.abiData = generateABIData(results);
            
            // If this is from Etherscan and we got an ABI, add it
            if (metadata.platform === 'etherscan' && metadata.abi) {
                // Add the verified contract ABI as the first entry
                const contractLabel = metadata.proxy && metadata.proxy.isProxy
                    ? `${metadata.contractName || 'Implementation'} (via Proxy ${metadata.proxy.proxyAddress.slice(0, 10)}...)`
                    : metadata.contractName || 'Verified Contract';
                
                // Count functions and errors in the Etherscan ABI
                const etherscanFunctions = metadata.abi.filter(item => item.type === 'function');
                const etherscanErrors = metadata.abi.filter(item => item.type === 'error');
                    
                state.abiData.unshift({
                    contractName: contractLabel,
                    abi: metadata.abi,
                    functions: etherscanFunctions,
                    errors: etherscanErrors,
                    source: `Etherscan (Chain ${metadata.chainId})`,
                    address: metadata.address,
                    proxyAddress: metadata.proxy ? metadata.proxy.proxyAddress : null
                });
            }
            
            // Update state
            state.results = results;
            state.metadata = metadata;  // Store metadata for later use
            state.currentPage = 1;
            state.searchQuery = '';
            state.sortField = null;
            
            // Render results
            renderStats();
            render();
            
            // Show debug info
            if (results.debugLog.length > 0) {
                elements.debugOutput.textContent = results.debugLog.join('\n');
                elements.debugSection.classList.remove('hidden');
            }
            
            // Show results
            showSection(elements.resultsSection);
            elements.debugSection.classList.remove('hidden');
            
            showToast(`Successfully extracted ${results.functions.length} functions and ${results.errors.length} error signatures`);
            
        } catch (error) {
            console.error('Extraction error:', error);
            showError(error.message);
        } finally {
            setLoading(false);
        }
    }

    // =========================================================================
    // Load Branches
    // =========================================================================

    async function loadBranches() {
        const url = elements.repoUrl.value.trim();
        const token = elements.accessToken ? elements.accessToken.value.trim() : null;
        
        if (!url) {
            showToast('Please enter a repository URL first', 'error');
            return;
        }
        
        // Update select to show loading state
        elements.branchSelect.innerHTML = '<option value="">-- Loading branches... --</option>';
        elements.branchSelect.disabled = true;
        if (elements.loadBranchesBtn) {
            elements.loadBranchesBtn.disabled = true;
            elements.loadBranchesBtn.textContent = 'Loading...';
        }
        
        // Remove any previous token highlight
        if (elements.accessToken) {
            elements.accessToken.classList.remove('token-required');
        }
        
        try {
            const { branches } = await RepoFetcher.getBranches(url, token || null);
            
            elements.branchSelect.innerHTML = '<option value="">-- Select branch --</option>';
            for (const branch of branches) {
                const option = document.createElement('option');
                option.value = branch;
                option.textContent = branch;
                elements.branchSelect.appendChild(option);
            }
            
            showToast(`Found ${branches.length} branches`);
            
        } catch (error) {
            console.error('Load branches error:', error);
            elements.branchSelect.innerHTML = '<option value="">-- Failed to load branches --</option>';
            
            // Check if error is authentication related and token is empty
            const isAuthError = error.message.includes('401') || 
                               error.message.includes('403') || 
                               error.message.includes('Authentication') ||
                               error.message.includes('Access denied') ||
                               error.message.includes('private');
            
            if (isAuthError && !token && elements.accessToken) {
                // Highlight token input to prompt user
                elements.accessToken.classList.add('token-required');
                elements.accessToken.focus();
                showToast('Access Token may be required for this repository', 'warning');
            } else {
                showToast(`Failed to load branches: ${error.message}`, 'error');
            }
        } finally {
            elements.branchSelect.disabled = false;
            if (elements.loadBranchesBtn) {
                elements.loadBranchesBtn.disabled = false;
                elements.loadBranchesBtn.textContent = 'Load Branches';
            }
        }
    }

    // =========================================================================
    // Event Listeners
    // =========================================================================

    function initEventListeners() {
        // Extract button
        elements.extractBtn.addEventListener('click', extractSignatures);
        
        // 4byte upload button
        if (elements.upload4byteBtn) {
            elements.upload4byteBtn.addEventListener('click', uploadTo4byte);
        }
        
        // Load branches button
        if (elements.loadBranchesBtn) {
            elements.loadBranchesBtn.addEventListener('click', loadBranches);
        }
        
        // Remove token highlight when user starts typing
        if (elements.accessToken) {
            elements.accessToken.addEventListener('input', () => {
                elements.accessToken.classList.remove('token-required');
            });
        }
        
        // Auto-load branches when URL changes (with debounce)
        let urlDebounceTimer = null;
        elements.repoUrl.addEventListener('input', () => {
            // Reset branch selection immediately
            if (elements.branchSelect) {
                elements.branchSelect.innerHTML = '<option value="">-- Loading branches... --</option>';
            }
            
            // Debounce the branch loading
            clearTimeout(urlDebounceTimer);
            urlDebounceTimer = setTimeout(() => {
                const url = elements.repoUrl.value.trim();
                if (url && (url.includes('github.com') || url.includes('gitlab'))) {
                    loadBranches();
                } else {
                    if (elements.branchSelect) {
                        elements.branchSelect.innerHTML = '<option value="">-- Enter URL to load branches --</option>';
                    }
                }
            }, 800);  // Wait 800ms after user stops typing
        });
        
        // Also reload branches when token changes
        if (elements.accessToken) {
            elements.accessToken.addEventListener('change', () => {
                const url = elements.repoUrl.value.trim();
                if (url && (url.includes('github.com') || url.includes('gitlab'))) {
                    loadBranches();
                }
            });
        }
        
        // Enter key on input
        elements.repoUrl.addEventListener('keypress', (e) => {
            if (e.key === 'Enter') extractSignatures();
        });
        
        // Example buttons
        elements.exampleBtns.forEach(btn => {
            btn.addEventListener('click', () => {
                elements.repoUrl.value = btn.dataset.url;
                elements.repoUrl.focus();
            });
        });
        
        // Help modal
        elements.helpBtn.addEventListener('click', () => {
            elements.helpModal.classList.add('show');
        });
        
        elements.closeHelp.addEventListener('click', () => {
            elements.helpModal.classList.remove('show');
        });
        
        elements.helpModal.addEventListener('click', (e) => {
            if (e.target === elements.helpModal) {
                elements.helpModal.classList.remove('show');
            }
        });
        
        // Retry button
        elements.retryBtn.addEventListener('click', extractSignatures);
        
        // Search input
        elements.searchInput.addEventListener('input', (e) => {
            state.searchQuery = e.target.value;
            state.currentPage = 1;
            render();
        });
        
        // Tab buttons
        elements.tabBtns.forEach(btn => {
            btn.addEventListener('click', () => {
                elements.tabBtns.forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                state.currentTab = btn.dataset.tab;
                state.currentPage = 1;
                render();
            });
        });
        
        // Sortable columns
        elements.resultsTable.querySelectorAll('.sortable').forEach(th => {
            th.addEventListener('click', () => {
                const field = th.dataset.sort;
                if (state.sortField === field) {
                    state.sortDirection = state.sortDirection === 'asc' ? 'desc' : 'asc';
                } else {
                    state.sortField = field;
                    state.sortDirection = 'asc';
                }
                render();
                
                // Update sort icons
                elements.resultsTable.querySelectorAll('.sortable').forEach(t => {
                    t.classList.remove('sort-asc', 'sort-desc');
                });
                th.classList.add(state.sortDirection === 'asc' ? 'sort-asc' : 'sort-desc');
            });
        });
        
        // Pagination
        elements.prevPage.addEventListener('click', () => {
            if (state.currentPage > 1) {
                state.currentPage--;
                render();
            }
        });
        
        elements.nextPage.addEventListener('click', () => {
            if (state.currentPage < getTotalPages()) {
                state.currentPage++;
                render();
            }
        });
        
        elements.pageSize.addEventListener('change', (e) => {
            state.pageSize = e.target.value === 'all' ? 'all' : parseInt(e.target.value);
            state.currentPage = 1;
            render();
        });
        
        // Copy all
        elements.copyBtn.addEventListener('click', () => {
            const md = exportMarkdown();
            copyToClipboard(md);
            showToast('Copied to clipboard');
        });
        
        // Export dropdown
        elements.exportBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            elements.exportBtn.parentElement.classList.toggle('open');
        });
        
        document.addEventListener('click', () => {
            elements.exportBtn.parentElement.classList.remove('open');
        });
        
        elements.dropdownItems.forEach(item => {
            item.addEventListener('click', (e) => {
                e.stopPropagation();
                const format = item.dataset.format;
                
                let content, filename, mimeType;
                
                if (format === 'markdown') {
                    content = exportMarkdown();
                    filename = 'function_signatures.md';
                    mimeType = 'text/markdown';
                } else if (format === 'json') {
                    content = exportJSON();
                    filename = 'function_signatures.json';
                    mimeType = 'application/json';
                } else if (format === 'csv') {
                    content = exportCSV();
                    filename = 'function_signatures.csv';
                    mimeType = 'text/csv';
                }
                
                downloadFile(content, filename, mimeType);
                showToast(`Exported ${format.toUpperCase()} file`);
                elements.exportBtn.parentElement.classList.remove('open');
            });
        });
        
        // Keyboard shortcuts
        document.addEventListener('keydown', (e) => {
            // Escape to close modal
            if (e.key === 'Escape') {
                elements.helpModal.classList.remove('show');
            }
            
            // Ctrl/Cmd + K to focus search
            if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
                e.preventDefault();
                elements.searchInput.focus();
            }
        });
    }

    // =========================================================================
    // Initialization
    // =========================================================================

    function init() {
        initEventListeners();
        
        // Check for URL in query string
        const urlParams = new URLSearchParams(window.location.search);
        const repoUrl = urlParams.get('repo') || urlParams.get('url');
        
        if (repoUrl) {
            elements.repoUrl.value = repoUrl;
            extractSignatures();
        }
    }

    // Start app when DOM is ready
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
