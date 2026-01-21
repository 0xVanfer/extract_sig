/**
 * Keccak-256 Wrapper
 * Uses js-sha3 library for actual computation
 * This wrapper provides a consistent API for our application
 */

const Keccak256 = (function() {
    'use strict';

    // Check if we're in Node.js
    const isNode = typeof module !== 'undefined' && module.exports;
    
    // Get keccak256 function from js-sha3
    let keccak256Fn;
    
    if (isNode) {
        // Node.js environment
        const jsSha3 = require('js-sha3');
        keccak256Fn = jsSha3.keccak256;
    } else if (typeof keccak256 !== 'undefined') {
        // Browser environment - js-sha3 loaded globally
        keccak256Fn = keccak256;
    } else {
        throw new Error('js-sha3 library not loaded');
    }

    /**
     * Compute Keccak-256 hash and return hex string
     * @param {string} input - Input string
     * @returns {string} Hex string hash
     */
    function keccak256Hex(input) {
        return keccak256Fn(input);
    }

    /**
     * Compute 4-byte function selector
     * @param {string} signature - Function signature (e.g., "transfer(address,uint256)")
     * @returns {string} 4-byte selector as hex string (8 characters)
     */
    function computeSelector(signature) {
        return keccak256Hex(signature).substring(0, 8);
    }

    /**
     * Convert bytes to hex string
     * @param {Uint8Array} bytes
     * @returns {string}
     */
    function bytesToHex(bytes) {
        return Array.from(bytes)
            .map(b => b.toString(16).padStart(2, '0'))
            .join('');
    }

    return {
        keccak256Hex,
        computeSelector,
        bytesToHex
    };
})();

// Export for Node.js
if (typeof module !== 'undefined' && module.exports) {
    module.exports = Keccak256;
}
