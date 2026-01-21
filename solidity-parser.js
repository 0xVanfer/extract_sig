/**
 * Solidity Parser - JavaScript Port
 * 
 * Parses Solidity source files to extract:
 * - Struct definitions
 * - Enum definitions  
 * - Function signatures (public/external only)
 * - Error definitions
 */

const SolidityParser = (function() {
    'use strict';

    // Solidity primitive types
    const PRIMITIVE_TYPES = new Set([
        'address', 'bool', 'string', 'bytes',
        'uint', 'uint8', 'uint16', 'uint24', 'uint32', 'uint64', 'uint80', 'uint128', 'uint256',
        'int', 'int8', 'int16', 'int24', 'int32', 'int64', 'int80', 'int128', 'int256',
        'bytes1', 'bytes2', 'bytes3', 'bytes4', 'bytes5', 'bytes6', 'bytes7', 'bytes8',
        'bytes9', 'bytes10', 'bytes11', 'bytes12', 'bytes13', 'bytes14', 'bytes15', 'bytes16',
        'bytes17', 'bytes18', 'bytes19', 'bytes20', 'bytes21', 'bytes22', 'bytes23', 'bytes24',
        'bytes25', 'bytes26', 'bytes27', 'bytes28', 'bytes29', 'bytes30', 'bytes31', 'bytes32',
    ]);

    // Type aliases for canonical form
    const TYPE_ALIASES = {
        'uint': 'uint256',
        'int': 'int256',
        'byte': 'bytes1',
    };

    // Common interface patterns that should be treated as address
    // These are typically contract/interface types passed as parameters
    const INTERFACE_PATTERNS = [
        // Standard ERC interfaces
        /^I?ERC\d+$/i,        // IERC20, ERC20, IERC721, etc.
        // Common DeFi interfaces
        /^I[A-Z][a-zA-Z0-9]*$/,  // Any interface starting with I + uppercase (ISwapRouter, IUniswapV3Pool, etc.)
        // Specific well-known interfaces
        'IERC20', 'IERC721', 'IERC1155', 'IERC4626', 'IERC20Permit',
        'ISwapRouter', 'IUniswapV2Router', 'IUniswapV3Pool', 'IUniswapV2Pair',
        'IAToken', 'IPool', 'ILendingPool', 'IPriceOracle',
        'IWETH', 'IWETH9', 'WETH', 'WETH9',
    ];

    /**
     * Check if a type name is a known interface/contract type
     * that should be converted to address
     */
    function isInterfaceType(typeName) {
        // Remove array suffix for checking
        const baseType = typeName.replace(/\[\]$/, '').split('.').pop();
        
        // Check against string patterns
        if (INTERFACE_PATTERNS.includes(baseType)) {
            return true;
        }
        
        // Check against regex patterns
        for (const pattern of INTERFACE_PATTERNS) {
            if (pattern instanceof RegExp && pattern.test(baseType)) {
                return true;
            }
        }
        
        return false;
    }

    /**
     * StructField - Represents a field in a struct
     */
    class StructField {
        constructor(name, typeName) {
            this.name = name;
            this.typeName = typeName;
        }
    }

    /**
     * StructDef - Represents a struct definition
     */
    class StructDef {
        constructor(name, qualifiedName, fields, sourceFile) {
            this.name = name;
            this.qualifiedName = qualifiedName;
            this.fields = fields;
            this.sourceFile = sourceFile;
        }
    }

    /**
     * FunctionDef - Represents a function definition
     */
    class FunctionDef {
        constructor(name, parameters, sourceFile, originalLine, visibility = '') {
            this.name = name;
            this.parameters = parameters; // Array of [type, name]
            this.sourceFile = sourceFile;
            this.originalLine = originalLine;
            this.visibility = visibility;
        }
    }

    /**
     * ErrorDef - Represents an error definition
     */
    class ErrorDef {
        constructor(name, parameters, sourceFile, originalLine) {
            this.name = name;
            this.parameters = parameters;
            this.sourceFile = sourceFile;
            this.originalLine = originalLine;
        }
    }

    /**
     * Parser - Main parser class
     */
    class Parser {
        constructor() {
            this.structs = new Map(); // name -> StructDef
            this.qualifiedStructs = new Map(); // qualified_name -> StructDef
            this.enums = new Set(); // enum names
            this.functions = [];
            this.errors = [];
            this.debugLog = [];
        }

        log(msg) {
            this.debugLog.push(msg);
        }

        /**
         * Remove comments from Solidity source
         */
        removeComments(content) {
            // Remove multi-line comments
            content = content.replace(/\/\*[\s\S]*?\*\//g, '');
            // Remove single-line comments
            content = content.replace(/\/\/.*$/gm, '');
            return content;
        }

        /**
         * Extract library/contract/interface name
         */
        extractContainerName(content) {
            const match = content.match(/\b(library|contract|interface)\s+(\w+)/);
            return match ? match[2] : null;
        }

        /**
         * Parse struct body to extract fields
         */
        parseStructBody(body) {
            const fields = [];
            const lines = body.split(';');

            for (let line of lines) {
                line = line.trim();
                if (!line) continue;

                // Skip mappings
                if (line.startsWith('mapping')) continue;

                // Extract type and name
                const match = line.match(/^\s*([\w.\[\]]+)\s+(\w+)\s*$/);
                if (match) {
                    fields.push(new StructField(match[2], match[1]));
                } else {
                    this.log(`  [WARN] Could not parse struct field: ${line}`);
                }
            }

            return fields;
        }

        /**
         * Extract enum definitions
         */
        extractEnums(content, filePath) {
            const enumNames = [];
            const containerName = this.extractContainerName(content);
            const pattern = /\benum\s+(\w+)\s*\{/g;

            let match;
            while ((match = pattern.exec(content)) !== null) {
                const enumName = match[1];
                const qualifiedName = containerName ? `${containerName}.${enumName}` : enumName;
                enumNames.push(enumName);
                enumNames.push(qualifiedName);
                this.log(`  Found enum: ${qualifiedName}`);
            }

            return enumNames;
        }

        /**
         * Extract struct definitions
         */
        extractStructs(content, filePath) {
            const structs = [];
            const containerName = this.extractContainerName(content);
            const pattern = /\bstruct\s+(\w+)\s*\{/g;

            let match;
            while ((match = pattern.exec(content)) !== null) {
                const structName = match[1];
                const startPos = match.index + match[0].length;

                // Find matching closing brace
                let braceCount = 1;
                let endPos = startPos;

                while (endPos < content.length && braceCount > 0) {
                    if (content[endPos] === '{') braceCount++;
                    else if (content[endPos] === '}') braceCount--;
                    endPos++;
                }

                const structBody = content.substring(startPos, endPos - 1);
                const fields = this.parseStructBody(structBody);
                const qualifiedName = containerName ? `${containerName}.${structName}` : structName;

                const structDef = new StructDef(structName, qualifiedName, fields, filePath);
                structs.push(structDef);
                this.log(`  Found struct: ${qualifiedName} with ${fields.length} fields`);
            }

            return structs;
        }

        /**
         * Extract function parameters
         */
        extractFunctionParams(paramsStr) {
            const params = [];
            if (!paramsStr.trim()) return params;

            // Split by comma, respecting nested parentheses and brackets
            let depth = 0;
            let currentParam = '';

            for (const char of paramsStr) {
                if (char === '(' || char === '[') {
                    depth++;
                    currentParam += char;
                } else if (char === ')' || char === ']') {
                    depth--;
                    currentParam += char;
                } else if (char === ',' && depth === 0) {
                    if (currentParam.trim()) params.push(currentParam.trim());
                    currentParam = '';
                } else {
                    currentParam += char;
                }
            }
            if (currentParam.trim()) params.push(currentParam.trim());

            // Parse each parameter
            const result = [];
            for (let param of params) {
                // Normalize: address payable -> address
                param = param.replace(/\baddress\s+payable\b/g, 'address').trim();
                
                // Remove memory/storage/calldata modifiers
                param = param.replace(/\s+(memory|storage|calldata)\s+/g, ' ');
                param = param.replace(/\s+(memory|storage|calldata)$/g, '');
                
                // Try to parse: type name (name is optional)
                // Handle complex types with parentheses and brackets
                const parts = param.split(/\s+/);
                
                if (parts.length === 0) continue;
                
                if (parts.length === 1) {
                    // Only type, no name
                    result.push([parts[0], '']);
                } else {
                    // Last part might be the name, rest is the type
                    // But we need to check if the last part looks like a valid name
                    const lastPart = parts[parts.length - 1];
                    
                    // If last part is just a word (identifier), treat it as name
                    if (/^\w+$/.test(lastPart) && !['memory', 'storage', 'calldata'].includes(lastPart)) {
                        const typeParts = parts.slice(0, -1);
                        result.push([typeParts.join(' '), lastPart]);
                    } else {
                        // Entire thing is the type
                        result.push([param, '']);
                    }
                }
            }

            return result;
        }

        /**
         * Extract function definitions
         */
        extractFunctions(content, filePath) {
            const functions = [];
            const contentNormalized = content.replace(/\s+/g, ' ');
            const pattern = /\bfunction\s+(\w+)\s*\(/g;

            let match;
            while ((match = pattern.exec(contentNormalized)) !== null) {
                const funcName = match[1];

                // Skip special functions
                if (['constructor', 'receive', 'fallback'].includes(funcName)) continue;

                // Find matching closing parenthesis
                let startPos = match.index + match[0].length;
                let parenDepth = 1;
                let pos = startPos;

                while (pos < contentNormalized.length && parenDepth > 0) {
                    if (contentNormalized[pos] === '(') parenDepth++;
                    else if (contentNormalized[pos] === ')') parenDepth--;
                    pos++;
                }

                const paramsStr = parenDepth === 0 ? contentNormalized.substring(startPos, pos - 1) : '';

                // Extract visibility
                let restEnd = pos;
                while (restEnd < contentNormalized.length && !'{;'.includes(contentNormalized[restEnd])) {
                    restEnd++;
                }
                const modifiers = contentNormalized.substring(pos, restEnd).toLowerCase();

                let visibility = 'internal';
                if (modifiers.includes('external')) visibility = 'external';
                else if (modifiers.includes('public')) visibility = 'public';
                else if (modifiers.includes('private')) visibility = 'private';
                else if (modifiers.includes('internal')) visibility = 'internal';

                // Skip internal and private
                if (['internal', 'private'].includes(visibility)) {
                    this.log(`  Skipping ${visibility} function: ${funcName}`);
                    continue;
                }

                // Skip storage mapping
                if (paramsStr.includes('mapping(') && paramsStr.includes('storage')) {
                    this.log(`  Skipping library function with storage mapping: ${funcName}`);
                    continue;
                }

                const params = this.extractFunctionParams(paramsStr);

                // Skip if params contain mapping
                let skip = false;
                for (const [paramType] of params) {
                    if (paramType.toLowerCase().includes('mapping')) {
                        this.log(`  Skipping function with mapping param: ${funcName}`);
                        skip = true;
                        break;
                    }
                }
                if (skip) continue;

                functions.push(new FunctionDef(
                    funcName,
                    params,
                    filePath,
                    `function ${funcName}(${paramsStr})`,
                    visibility
                ));
                this.log(`  Found ${visibility} function: ${funcName}(${params.map(p => p[0]).join(', ')})`);
            }

            return functions;
        }

        /**
         * Extract error definitions
         */
        extractErrors(content, filePath) {
            const errors = [];
            const contentNormalized = content.replace(/\s+/g, ' ');
            const pattern = /\berror\s+(\w+)\s*\(/g;

            let match;
            while ((match = pattern.exec(contentNormalized)) !== null) {
                const errorName = match[1];

                // Find matching closing parenthesis
                let startPos = match.index + match[0].length;
                let parenDepth = 1;
                let pos = startPos;

                while (pos < contentNormalized.length && parenDepth > 0) {
                    if (contentNormalized[pos] === '(') parenDepth++;
                    else if (contentNormalized[pos] === ')') parenDepth--;
                    pos++;
                }

                const paramsStr = parenDepth === 0 ? contentNormalized.substring(startPos, pos - 1) : '';
                const params = this.extractFunctionParams(paramsStr);

                errors.push(new ErrorDef(
                    errorName,
                    params,
                    filePath,
                    `error ${errorName}(${paramsStr})`
                ));
                this.log(`  Found error: ${errorName}(${params.map(p => p[0]).join(', ')})`);
            }

            return errors;
        }

        /**
         * Parse a Solidity source file
         */
        parseFile(content, filePath) {
            this.log(`\nParsing file: ${filePath}`);

            // Remove comments
            content = this.removeComments(content);

            // Extract enums
            const enumNames = this.extractEnums(content, filePath);
            enumNames.forEach(e => this.enums.add(e));

            // Extract structs
            const structs = this.extractStructs(content, filePath);
            for (const struct of structs) {
                this.structs.set(struct.name, struct);
                this.qualifiedStructs.set(struct.qualifiedName, struct);
            }

            // Extract functions
            const functions = this.extractFunctions(content, filePath);
            this.functions.push(...functions);

            // Extract errors
            const errors = this.extractErrors(content, filePath);
            this.errors.push(...errors);
        }

        /**
         * Get parsing statistics
         */
        getStats() {
            return {
                structs: this.structs.size,
                enums: this.enums.size,
                functions: this.functions.length,
                errors: this.errors.length
            };
        }
    }

    /**
     * TypeFlattener - Flattens struct types to primitive tuples
     */
    class TypeFlattener {
        constructor(structs, qualifiedStructs, enums) {
            this.structs = structs;
            this.qualifiedStructs = qualifiedStructs;
            this.enums = enums;
            this.debugLog = [];
            this._recursionGuard = new Set();
        }

        log(msg) {
            this.debugLog.push(msg);
        }

        isEnum(typeName) {
            const baseType = typeName.replace(/\[\]$/, '');
            return this.enums.has(baseType) || this.enums.has(baseType.split('.').pop());
        }

        isPrimitive(typeName) {
            const baseType = typeName.replace(/\[\]$/, '');
            return PRIMITIVE_TYPES.has(baseType);
        }

        normalizeType(typeName) {
            let arraySuffix = '';
            if (typeName.endsWith('[]')) {
                arraySuffix = '[]';
                typeName = typeName.slice(0, -2);
            }

            if (TYPE_ALIASES[typeName]) {
                typeName = TYPE_ALIASES[typeName];
            }

            return typeName + arraySuffix;
        }

        findStruct(typeName) {
            if (this.qualifiedStructs.has(typeName)) {
                return this.qualifiedStructs.get(typeName);
            }
            if (this.structs.has(typeName)) {
                return this.structs.get(typeName);
            }
            const shortName = typeName.split('.').pop();
            if (this.structs.has(shortName)) {
                return this.structs.get(shortName);
            }
            return null;
        }

        flattenType(typeName, depth = 0) {
            if (depth > 20) {
                this.log(`  [WARN] Max recursion depth for type: ${typeName}`);
                return typeName;
            }

            // Clean up type name - remove any spaces
            typeName = typeName.trim().replace(/\s+/g, '');

            let arraySuffix = '';
            let baseType = typeName;
            if (typeName.endsWith('[]')) {
                arraySuffix = '[]';
                baseType = typeName.slice(0, -2);
            }

            if (this._recursionGuard.has(baseType)) {
                this.log(`  [WARN] Circular reference detected for: ${baseType}`);
                return `(${baseType})${arraySuffix}`;
            }

            if (this.isPrimitive(baseType)) {
                return this.normalizeType(typeName);
            }

            if (this.isEnum(baseType)) {
                return `uint8${arraySuffix}`;
            }

            // Check if it's an interface/contract type -> convert to address
            if (isInterfaceType(baseType)) {
                this.log(`  [INFO] Converting interface type to address: ${baseType}`);
                return `address${arraySuffix}`;
            }

            const struct = this.findStruct(baseType);
            if (struct) {
                this._recursionGuard.add(baseType);

                const flattenedFields = [];
                for (const field of struct.fields) {
                    const flatType = this.flattenType(field.typeName, depth + 1);
                    flattenedFields.push(flatType);
                }

                this._recursionGuard.delete(baseType);

                return flattenedFields.length > 0 
                    ? `(${flattenedFields.join(',')})${arraySuffix}`
                    : `()${arraySuffix}`;
            }

            // Unknown type - check if it looks like a contract/interface type
            // If it starts with uppercase and is not a primitive, treat as address
            const firstName = baseType.split('.').pop();
            if (firstName && /^[A-Z]/.test(firstName) && !this.isPrimitive(baseType)) {
                this.log(`  [INFO] Treating unknown type as address: ${typeName}`);
                return `address${arraySuffix}`;
            }
            
            this.log(`  [WARN] Unknown type: ${typeName}`);
            return this.normalizeType(typeName);
        }

        flattenFunctionSignature(func) {
            this._recursionGuard.clear();
            const flatParams = func.parameters.map(([typeName]) => {
                // Clean up type name (remove extra spaces)
                const cleanType = typeName.trim().replace(/\s+/g, ' ');
                return this.flattenType(cleanType);
            });
            return `${func.name}(${flatParams.join(',')})`;
        }

        flattenErrorSignature(error) {
            this._recursionGuard.clear();
            const flatParams = error.parameters.map(([typeName]) => {
                // Clean up type name (remove extra spaces)
                const cleanType = typeName.trim().replace(/\s+/g, ' ');
                return this.flattenType(cleanType);
            });
            return `${error.name}(${flatParams.join(',')})`;
        }
    }

    /**
     * Process multiple Solidity files and extract signatures
     */
    function processFiles(files) {
        const parser = new Parser();

        // Parse all files
        for (const file of files) {
            parser.parseFile(file.content, file.path);
        }

        // Flatten signatures
        const flattener = new TypeFlattener(parser.structs, parser.qualifiedStructs, parser.enums);

        const functionSignatures = new Map();
        const errorSignatures = new Map();
        const signatureDetails = [];

        for (const func of parser.functions) {
            try {
                const sig = flattener.flattenFunctionSignature(func);
                const selector = Keccak256.computeSelector(sig);
                
                if (!functionSignatures.has(sig)) {
                    functionSignatures.set(sig, {
                        name: func.name,
                        signature: sig,
                        selector: selector,
                        source: func.sourceFile,
                        original: func.originalLine,
                        visibility: func.visibility,
                        type: 'function'
                    });
                }
            } catch (e) {
                parser.log(`[ERROR] Failed to flatten function ${func.name}: ${e.message}`);
            }
        }

        for (const error of parser.errors) {
            try {
                const sig = flattener.flattenErrorSignature(error);
                const selector = Keccak256.computeSelector(sig);
                
                if (!errorSignatures.has(sig)) {
                    errorSignatures.set(sig, {
                        name: error.name,
                        signature: sig,
                        selector: selector,
                        source: error.sourceFile,
                        original: error.originalLine,
                        type: 'error'
                    });
                }
            } catch (e) {
                parser.log(`[ERROR] Failed to flatten error ${error.name}: ${e.message}`);
            }
        }

        return {
            functions: Array.from(functionSignatures.values()),
            errors: Array.from(errorSignatures.values()),
            stats: {
                ...parser.getStats(),
                uniqueFunctions: functionSignatures.size,
                uniqueErrors: errorSignatures.size
            },
            debugLog: [...parser.debugLog, ...flattener.debugLog]
        };
    }

    // Public API
    return {
        Parser,
        TypeFlattener,
        StructField,
        StructDef,
        FunctionDef,
        ErrorDef,
        processFiles,
        PRIMITIVE_TYPES,
        TYPE_ALIASES
    };
})();

// Export for module systems
if (typeof module !== 'undefined' && module.exports) {
    module.exports = SolidityParser;
}
