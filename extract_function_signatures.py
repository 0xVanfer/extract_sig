#!/usr/bin/env python3
"""
Solidity Function Signature Extractor

A tool to extract function and error signatures from Solidity smart contracts
and optionally submit them to 4byte.directory.

Usage:
    python extract_function_signatures.py [contracts_dir] [options]

Examples:
    python extract_function_signatures.py ./contracts
    python extract_function_signatures.py ./contracts --submit
    python extract_function_signatures.py -o output.md --no-debug
"""

import os
import re
import sys
import json
import hashlib
import argparse
import urllib.request
import urllib.error
from pathlib import Path
from typing import Dict, List, Optional, Tuple, Set
from dataclasses import dataclass, field

# ============================================================================
# Configuration
# ============================================================================

# 4byte API endpoints
SIGNATURE_IMPORT_URL = 'https://api.4byte.sourcify.dev/signature-database/v1/import'

# Solidity primitive types
PRIMITIVE_TYPES = {
    'address', 'bool', 'string', 'bytes',
    'uint', 'uint8', 'uint16', 'uint24', 'uint32', 'uint64', 'uint80', 'uint128', 'uint256',
    'int', 'int8', 'int16', 'int24', 'int32', 'int64', 'int80', 'int128', 'int256',
    'bytes1', 'bytes2', 'bytes3', 'bytes4', 'bytes5', 'bytes6', 'bytes7', 'bytes8',
    'bytes9', 'bytes10', 'bytes11', 'bytes12', 'bytes13', 'bytes14', 'bytes15', 'bytes16',
    'bytes17', 'bytes18', 'bytes19', 'bytes20', 'bytes21', 'bytes22', 'bytes23', 'bytes24',
    'bytes25', 'bytes26', 'bytes27', 'bytes28', 'bytes29', 'bytes30', 'bytes31', 'bytes32',
}

# Type aliases for canonical form
TYPE_ALIASES = {
    'uint': 'uint256',
    'int': 'int256',
    'byte': 'bytes1',
}

# ============================================================================
# Data Structures
# ============================================================================

@dataclass
class StructField:
    """Represents a field in a struct"""
    name: str
    type_name: str
    
@dataclass
class StructDef:
    """Represents a struct definition"""
    name: str
    qualified_name: str  # e.g., "DataTypes.SwapInput"
    fields: List[StructField]
    source_file: str
    
@dataclass
class FunctionDef:
    """Represents a function definition"""
    name: str
    parameters: List[Tuple[str, str]]  # [(type, name), ...]
    source_file: str
    original_line: str
    visibility: str = ""  # public, external, internal, private

@dataclass
class ErrorDef:
    """Represents an error definition"""
    name: str
    parameters: List[Tuple[str, str]]  # [(type, name), ...]
    source_file: str
    original_line: str

# ============================================================================
# Source Code Parser
# ============================================================================

class SolidityParser:
    """Parser for Solidity source files"""
    
    def __init__(self):
        self.structs: Dict[str, StructDef] = {}  # name -> StructDef
        self.enums: Set[str] = set()  # enum names (enums are uint8 in ABI)
        self.qualified_structs: Dict[str, StructDef] = {}  # qualified_name -> StructDef
        self.functions: List[FunctionDef] = []
        self.errors: List[ErrorDef] = []  # Custom error definitions
        self.imports: Dict[str, str] = {}  # symbol -> file_path
        self.debug_log: List[str] = []
        
    def log(self, msg: str):
        """Add debug log entry"""
        self.debug_log.append(msg)
        
    def remove_comments(self, content: str) -> str:
        """Remove single-line and multi-line comments"""
        # Remove multi-line comments
        content = re.sub(r'/\*.*?\*/', '', content, flags=re.DOTALL)
        # Remove single-line comments
        content = re.sub(r'//.*$', '', content, flags=re.MULTILINE)
        return content
    
    def extract_library_or_contract_name(self, content: str) -> Optional[str]:
        """Extract library or contract name from content"""
        # Try library first
        match = re.search(r'\b(library|contract|interface)\s+(\w+)', content)
        if match:
            return match.group(2)
        return None
    
    def parse_struct_body(self, body: str) -> List[StructField]:
        """Parse struct body to extract fields"""
        fields = []
        
        # Match field declarations: type name;
        # Handle complex types like: EnumerableSet.UintSet, mapping(...), etc.
        lines = body.split(';')
        
        for line in lines:
            line = line.strip()
            if not line:
                continue
                
            # Skip mappings - they can't be in function parameters
            if line.startswith('mapping'):
                continue
                
            # Extract type and name
            # Pattern: type [memory|storage|calldata] name
            # Or: Type.SubType name
            # Or: type[] name
            match = re.match(r'^\s*([\w\.\[\]]+)\s+(\w+)\s*$', line)
            if match:
                type_name = match.group(1)
                field_name = match.group(2)
                fields.append(StructField(name=field_name, type_name=type_name))
            else:
                # Try without name (might be malformed)
                self.log(f"  [WARN] Could not parse struct field: {line}")
                
        return fields
    
    def extract_enums(self, content: str, file_path: str) -> List[str]:
        """Extract all enum names from content"""
        enum_names = []
        
        # Get the library/contract name for qualified names
        container_name = self.extract_library_or_contract_name(content)
        
        # Find enum definitions: enum Name { ... }
        pattern = r'\benum\s+(\w+)\s*\{'
        
        for match in re.finditer(pattern, content):
            enum_name = match.group(1)
            qualified_name = f"{container_name}.{enum_name}" if container_name else enum_name
            enum_names.append(enum_name)
            enum_names.append(qualified_name)
            self.log(f"  Found enum: {qualified_name}")
            
        return enum_names
    
    def extract_structs(self, content: str, file_path: str) -> List[StructDef]:
        """Extract all struct definitions from content"""
        structs = []
        
        # Get the library/contract name for qualified names
        container_name = self.extract_library_or_contract_name(content)
        
        # Find struct definitions
        # Pattern: struct Name { ... }
        pattern = r'\bstruct\s+(\w+)\s*\{'
        
        pos = 0
        while True:
            match = re.search(pattern, content[pos:])
            if not match:
                break
                
            struct_name = match.group(1)
            start_pos = pos + match.end()
            
            # Find matching closing brace
            brace_count = 1
            end_pos = start_pos
            
            while end_pos < len(content) and brace_count > 0:
                if content[end_pos] == '{':
                    brace_count += 1
                elif content[end_pos] == '}':
                    brace_count -= 1
                end_pos += 1
            
            # Extract struct body
            struct_body = content[start_pos:end_pos-1]
            fields = self.parse_struct_body(struct_body)
            
            # Create qualified name
            qualified_name = f"{container_name}.{struct_name}" if container_name else struct_name
            
            struct_def = StructDef(
                name=struct_name,
                qualified_name=qualified_name,
                fields=fields,
                source_file=file_path
            )
            structs.append(struct_def)
            self.log(f"  Found struct: {qualified_name} with {len(fields)} fields")
            
            pos = end_pos
            
        return structs
    
    def extract_function_params(self, params_str: str) -> List[Tuple[str, str]]:
        """Extract parameter types and names from parameter string"""
        params = []
        
        if not params_str.strip():
            return params
            
        # Split by comma, but respect nested parentheses
        depth = 0
        current_param = ""
        
        for char in params_str:
            if char == '(':
                depth += 1
                current_param += char
            elif char == ')':
                depth -= 1
                current_param += char
            elif char == ',' and depth == 0:
                if current_param.strip():
                    params.append(current_param.strip())
                current_param = ""
            else:
                current_param += char
                
        if current_param.strip():
            params.append(current_param.strip())
            
        # Parse each parameter
        result = []
        for param in params:
            # Normalize: address payable -> address
            param = re.sub(r'\baddress\s+payable\b', 'address', param.strip())
            
            # Pattern: type [memory|storage|calldata] name
            # Or: type[] [memory|storage|calldata] name
            match = re.match(
                r'^([\w\.\[\]]+)\s*(?:memory|storage|calldata)?\s*(\w+)?$',
                param.strip()
            )
            if match:
                type_name = match.group(1)
                param_name = match.group(2) or ""
                result.append((type_name, param_name))
            else:
                self.log(f"  [WARN] Could not parse parameter: {param}")
                # Try to extract just the type
                type_match = re.match(r'^([\w\.\[\]]+)', param.strip())
                if type_match:
                    result.append((type_match.group(1), ""))
                    
        return result
    
    def extract_functions(self, content: str, file_path: str) -> List[FunctionDef]:
        """Extract all function definitions from content"""
        functions = []
        
        # Normalize whitespace for easier parsing
        content_normalized = ' '.join(content.split())
        
        # Find function definitions with proper parenthesis matching
        # Pattern: function name( ... )
        pattern = r'\bfunction\s+(\w+)\s*\('
        
        for match in re.finditer(pattern, content_normalized):
            func_name = match.group(1)
            func_start = match.start()
            
            # Skip special functions
            if func_name in ('constructor', 'receive', 'fallback'):
                continue
            
            # Find matching closing parenthesis
            start_pos = match.end()
            paren_depth = 1
            pos = start_pos
            
            while pos < len(content_normalized) and paren_depth > 0:
                char = content_normalized[pos]
                if char == '(':
                    paren_depth += 1
                elif char == ')':
                    paren_depth -= 1
                pos += 1
            
            # Extract parameters string
            params_str = content_normalized[start_pos:pos-1] if paren_depth == 0 else ""
            
            # Extract visibility and modifiers (look ahead after params)
            # Find the part after closing paren up to { or ;
            rest_start = pos
            rest_end = rest_start
            while rest_end < len(content_normalized) and content_normalized[rest_end] not in '{;':
                rest_end += 1
            func_modifiers = content_normalized[rest_start:rest_end].lower()
            
            # Determine visibility
            visibility = 'internal'  # default in Solidity
            if 'external' in func_modifiers:
                visibility = 'external'
            elif 'public' in func_modifiers:
                visibility = 'public'
            elif 'private' in func_modifiers:
                visibility = 'private'
            elif 'internal' in func_modifiers:
                visibility = 'internal'
            
            # Skip internal and private functions
            if visibility in ('internal', 'private'):
                self.log(f"  Skipping {visibility} function: {func_name}")
                continue
            
            # Skip functions with storage/memory mapping parameters (library internal functions)
            if 'mapping(' in params_str and 'storage' in params_str:
                self.log(f"  Skipping library function with storage mapping: {func_name}")
                continue
                
            params = self.extract_function_params(params_str)
            
            # Skip if params contain unresolved types
            skip = False
            for param_type, _ in params:
                if 'mapping' in param_type.lower():
                    self.log(f"  Skipping function with mapping param: {func_name}")
                    skip = True
                    break
            if skip:
                continue
            
            func_def = FunctionDef(
                name=func_name,
                parameters=params,
                source_file=file_path,
                original_line=f"function {func_name}({params_str})",
                visibility=visibility
            )
            functions.append(func_def)
            self.log(f"  Found {visibility} function: {func_name}({', '.join(t for t, _ in params)})")
            
        return functions
    
    def extract_errors(self, content: str, file_path: str) -> List[ErrorDef]:
        """Extract all custom error definitions from content"""
        errors = []
        
        # Normalize whitespace for easier parsing
        content_normalized = ' '.join(content.split())
        
        # Find error definitions
        # Pattern: error Name(params);
        pattern = r'\berror\s+(\w+)\s*\('
        
        for match in re.finditer(pattern, content_normalized):
            error_name = match.group(1)
            
            # Find matching closing parenthesis
            start_pos = match.end()
            paren_depth = 1
            pos = start_pos
            
            while pos < len(content_normalized) and paren_depth > 0:
                char = content_normalized[pos]
                if char == '(':
                    paren_depth += 1
                elif char == ')':
                    paren_depth -= 1
                pos += 1
            
            # Extract parameters string
            params_str = content_normalized[start_pos:pos-1] if paren_depth == 0 else ""
            params = self.extract_function_params(params_str)
            
            error_def = ErrorDef(
                name=error_name,
                parameters=params,
                source_file=file_path,
                original_line=f"error {error_name}({params_str})"
            )
            errors.append(error_def)
            self.log(f"  Found error: {error_name}({', '.join(t for t, _ in params)})")
            
        return errors
    
    def parse_file(self, file_path: str):
        """Parse a Solidity file and extract structs and functions"""
        self.log(f"\nParsing file: {file_path}")
        
        try:
            with open(file_path, 'r', encoding='utf-8') as f:
                content = f.read()
        except Exception as e:
            self.log(f"  [ERROR] Could not read file: {e}")
            return
            
        # Remove comments
        content = self.remove_comments(content)
        
        # Extract enums first (they need to be known before functions)
        enum_names = self.extract_enums(content, file_path)
        self.enums.update(enum_names)
        
        # Extract structs
        structs = self.extract_structs(content, file_path)
        for struct in structs:
            self.structs[struct.name] = struct
            self.qualified_structs[struct.qualified_name] = struct
            
        # Extract functions
        functions = self.extract_functions(content, file_path)
        self.functions.extend(functions)
        
        # Extract errors
        errors = self.extract_errors(content, file_path)
        self.errors.extend(errors)

# ============================================================================
# Type Flattener
# ============================================================================

class TypeFlattener:
    """Flattens struct types to their primitive components"""
    
    def __init__(self, structs: Dict[str, StructDef], qualified_structs: Dict[str, StructDef], enums: Set[str]):
        self.structs = structs
        self.qualified_structs = qualified_structs
        self.enums = enums  # enum names - enums are uint8 in ABI
        self.debug_log: List[str] = []
        self._recursion_guard: Set[str] = set()
        
    def log(self, msg: str):
        """Add debug log entry"""
        self.debug_log.append(msg)
    
    def is_enum(self, type_name: str) -> bool:
        """Check if a type is an enum"""
        base_type = type_name.rstrip('[]')
        return base_type in self.enums or base_type.split('.')[-1] in self.enums
        
    def is_primitive(self, type_name: str) -> bool:
        """Check if a type is primitive"""
        # Remove array suffix
        base_type = type_name.rstrip('[]')
        return base_type in PRIMITIVE_TYPES
    
    def normalize_type(self, type_name: str) -> str:
        """Normalize type to canonical form"""
        # Handle array suffix
        array_suffix = ""
        if type_name.endswith('[]'):
            array_suffix = '[]'
            type_name = type_name[:-2]
            
        # Apply aliases
        if type_name in TYPE_ALIASES:
            type_name = TYPE_ALIASES[type_name]
            
        return type_name + array_suffix
    
    def find_struct(self, type_name: str) -> Optional[StructDef]:
        """Find struct definition by name (qualified or unqualified)"""
        # Try qualified name first
        if type_name in self.qualified_structs:
            return self.qualified_structs[type_name]
            
        # Try unqualified name
        if type_name in self.structs:
            return self.structs[type_name]
            
        # Try to extract unqualified name from qualified
        short_name = type_name.split('.')[-1]
        if short_name in self.structs:
            return self.structs[short_name]
            
        return None
    
    def flatten_type(self, type_name: str, depth: int = 0) -> str:
        """
        Flatten a type to its canonical form.
        Struct types become tuples: (type1,type2,...)
        Enum types become uint8
        """
        if depth > 20:
            self.log(f"  [WARN] Max recursion depth for type: {type_name}")
            return type_name
            
        # Handle array suffix
        array_suffix = ""
        base_type = type_name
        if type_name.endswith('[]'):
            array_suffix = '[]'
            base_type = type_name[:-2]
        
        # Check recursion guard
        if base_type in self._recursion_guard:
            self.log(f"  [WARN] Circular reference detected for: {base_type}")
            return f"({base_type})" + array_suffix
            
        # If primitive, just normalize
        if self.is_primitive(base_type):
            return self.normalize_type(type_name)
        
        # If enum, convert to uint8
        if self.is_enum(base_type):
            return "uint8" + array_suffix
            
        # Try to find struct
        struct = self.find_struct(base_type)
        if struct:
            # Guard against recursion
            self._recursion_guard.add(base_type)
            
            # Flatten each field
            flattened_fields = []
            for field in struct.fields:
                flat_type = self.flatten_type(field.type_name, depth + 1)
                flattened_fields.append(flat_type)
                
            self._recursion_guard.discard(base_type)
            
            # Create tuple
            if flattened_fields:
                return f"({','.join(flattened_fields)})" + array_suffix
            else:
                return "()" + array_suffix
        
        # Unknown type - return as-is but normalized
        self.log(f"  [WARN] Unknown type: {type_name}")
        return self.normalize_type(type_name)
    
    def flatten_function_signature(self, func: FunctionDef) -> str:
        """Generate flattened canonical function signature"""
        self._recursion_guard.clear()
        
        flat_params = []
        for type_name, _ in func.parameters:
            flat_type = self.flatten_type(type_name)
            flat_params.append(flat_type)
            
        signature = f"{func.name}({','.join(flat_params)})"
        return signature
    
    def flatten_error_signature(self, error: 'ErrorDef') -> str:
        """Generate flattened canonical error signature"""
        self._recursion_guard.clear()
        
        flat_params = []
        for type_name, _ in error.parameters:
            flat_type = self.flatten_type(type_name)
            flat_params.append(flat_type)
            
        signature = f"{error.name}({','.join(flat_params)})"
        return signature

# ============================================================================
# Main Script
# ============================================================================

def get_script_dir() -> Path:
    """Get the directory containing this script"""
    return Path(__file__).parent.resolve()

def get_default_contracts_dir() -> Path:
    """
    Get the default contracts directory.
    Priority:
    1. CONTRACTS_DIR environment variable
    2. ../contracts relative to this script
    """
    # Check environment variable first
    env_dir = os.environ.get('CONTRACTS_DIR')
    if env_dir:
        env_path = Path(env_dir)
        if env_path.exists():
            return env_path
        # Try appending /contracts if the path doesn't contain it
        contracts_path = env_path / 'contracts'
        if contracts_path.exists():
            return contracts_path
        # Return the env path even if it doesn't exist (will error later)
        return env_path
    
    # Default: ../contracts relative to this script
    script_dir = get_script_dir()
    return script_dir.parent / 'contracts'

def find_sol_files(directory: str) -> List[str]:
    """Find all .sol files excluding .t.sol test files"""
    sol_files = []
    
    for root, _, files in os.walk(directory):
        for file in files:
            if file.endswith('.sol') and not file.endswith('.t.sol'):
                sol_files.append(os.path.join(root, file))
                
    return sorted(sol_files)

# Global flag to track if keccak warning has been shown
_keccak_warned = False
_keccak_func = None

def compute_selector(signature: str) -> str:
    """
    Compute 4-byte selector from function/error signature using Keccak-256.
    Only uses pycryptodome for correct results. Returns "-" if unavailable.
    """
    global _keccak_warned, _keccak_func
    
    # Use cached function if available
    if _keccak_func is not None:
        return _keccak_func(signature)
    
    # Only use pycryptodome for correct keccak-256
    try:
        from Crypto.Hash import keccak
        def keccak_pycryptodome(sig):
            k = keccak.new(digest_bits=256)
            k.update(sig.encode('utf-8'))
            return k.hexdigest()[:8]
        _keccak_func = keccak_pycryptodome
        return _keccak_func(signature)
    except ImportError:
        pass
    
    # If pycryptodome not available, warn once and return "-"
    if not _keccak_warned:
        print("[WARN] pycryptodome not installed. Sighash will be shown as '-'.")
        print("[WARN] Install: pip install pycryptodome")
        _keccak_warned = True
    
    def keccak_unavailable(sig):
        return "-"
    _keccak_func = keccak_unavailable
    return _keccak_func(signature)

def submit_signatures_to_4byte(signatures: List[str], sig_type: str = 'function') -> dict:
    """
    Submit signatures to 4byte.directory API
    
    Args:
        signatures: List of canonical signatures
        sig_type: 'function' or 'error'
    
    Returns:
        dict with success status and any error message
    """
    if not signatures:
        return {'success': False, 'error': 'No signatures provided'}
    
    print(f"[INFO] Submitting {len(signatures)} {sig_type} signatures to 4byte.directory...")
    
    try:
        body = {
            'function': signatures if sig_type == 'function' else [],
            'event': signatures if sig_type == 'error' else []  # errors use event endpoint
        }
        
        data = json.dumps(body).encode('utf-8')
        
        req = urllib.request.Request(
            SIGNATURE_IMPORT_URL,
            data=data,
            headers={'Content-Type': 'application/json'},
            method='POST'
        )
        
        with urllib.request.urlopen(req, timeout=30) as response:
            if response.status == 200:
                result = json.loads(response.read().decode('utf-8'))
                print(f"[INFO] Successfully submitted {sig_type} signatures")
                return {'success': True, 'result': result}
            else:
                error_text = response.read().decode('utf-8')
                print(f"[ERROR] API error: {response.status} - {error_text}")
                return {'success': False, 'error': f'API error: {response.status}'}
                
    except urllib.error.HTTPError as e:
        error_body = e.read().decode('utf-8') if e.fp else str(e)
        print(f"[ERROR] HTTP error: {e.code} - {error_body}")
        return {'success': False, 'error': f'HTTP error: {e.code}'}
    except urllib.error.URLError as e:
        print(f"[ERROR] Network error: {e.reason}")
        return {'success': False, 'error': f'Network error: {e.reason}'}
    except Exception as e:
        print(f"[ERROR] Unexpected error: {e}")
        return {'success': False, 'error': str(e)}

def main():
    # Get default contracts directory
    default_contracts = str(get_default_contracts_dir())
    script_dir = get_script_dir()
    
    # Parse arguments
    arg_parser = argparse.ArgumentParser(
        description='Extract Solidity function signatures for 4byte.directory',
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog="""
Examples:
  %(prog)s                          # Use default contracts directory
  %(prog)s /path/to/contracts       # Specify contracts directory
  %(prog)s --submit                 # Extract and submit to 4byte API
  %(prog)s -o signatures.md         # Custom output file

Environment Variables:
  CONTRACTS_DIR    Path to contracts directory (default: ../contracts)
        """
    )
    arg_parser.add_argument(
        'contracts_dir',
        nargs='?',
        default=default_contracts,
        help=f'Directory containing Solidity contracts (default: {default_contracts})'
    )
    arg_parser.add_argument(
        '-o', '--output',
        default=str(script_dir / 'function_signatures.md'),
        help='Output file path (default: ./function_signatures.md)'
    )
    arg_parser.add_argument(
        '-d', '--debug',
        default=str(script_dir / 'function_signatures_debug.txt'),
        help='Debug log file path (default: ./function_signatures_debug.txt)'
    )
    arg_parser.add_argument(
        '--submit',
        action='store_true',
        help='Submit signatures to 4byte.directory API'
    )
    arg_parser.add_argument(
        '--no-debug',
        action='store_true',
        help='Do not generate debug file'
    )
    
    args = arg_parser.parse_args()
    
    contracts_dir = args.contracts_dir
    output_file = args.output
    debug_file = args.debug
    
    # Verify contracts directory exists
    if not os.path.isdir(contracts_dir):
        print(f"[ERROR] Contracts directory not found: {contracts_dir}")
        print(f"[INFO] Set CONTRACTS_DIR environment variable or pass directory as argument")
        return 1
    
    print(f"[INFO] Starting function signature extraction...")
    print(f"[INFO] Searching in: {contracts_dir}")
    print(f"[INFO] Output file: {output_file}")
    if not args.no_debug:
        print(f"[INFO] Debug file: {debug_file}")
    
    # Find all Solidity files
    sol_files = find_sol_files(contracts_dir)
    print(f"[INFO] Found {len(sol_files)} Solidity files")
    
    if not sol_files:
        print(f"[WARN] No .sol files found in {contracts_dir}")
        return 1
    
    # Parse all files
    parser = SolidityParser()
    
    print("[INFO] Phase 1: Parsing files for structs, functions, and errors...")
    for file_path in sol_files:
        parser.parse_file(file_path)
        
    print(f"[INFO] Found {len(parser.structs)} struct definitions")
    print(f"[INFO] Found {len(parser.enums)} enum definitions")
    print(f"[INFO] Found {len(parser.functions)} function definitions")
    print(f"[INFO] Found {len(parser.errors)} error definitions")
    
    # Flatten function signatures
    print("[INFO] Phase 2: Flattening struct types in signatures...")
    flattener = TypeFlattener(parser.structs, parser.qualified_structs, parser.enums)
    
    function_signatures = {}  # sig -> name
    error_signatures = {}  # sig -> name
    signature_details = []
    
    for func in parser.functions:
        try:
            sig = flattener.flatten_function_signature(func)
            function_signatures[sig] = func.name
            signature_details.append({
                'type': 'function',
                'signature': sig,
                'name': func.name,
                'source': func.source_file,
                'original': func.original_line
            })
        except Exception as e:
            flattener.log(f"[ERROR] Failed to flatten function {func.name}: {e}")
    
    for error in parser.errors:
        try:
            sig = flattener.flatten_error_signature(error)
            error_signatures[sig] = error.name
            signature_details.append({
                'type': 'error',
                'signature': sig,
                'name': error.name,
                'source': error.source_file,
                'original': error.original_line
            })
        except Exception as e:
            flattener.log(f"[ERROR] Failed to flatten error {error.name}: {e}")
    
    # Write output in markdown table format
    print(f"[INFO] Phase 3: Writing signatures...")
    print(f"[INFO]   Functions: {len(function_signatures)} unique")
    print(f"[INFO]   Errors: {len(error_signatures)} unique")
    
    # Ensure output directory exists
    os.makedirs(os.path.dirname(output_file) or '.', exist_ok=True)
    
    with open(output_file, 'w', encoding='utf-8') as f:
        f.write("# Solidity Function Signatures\n\n")
        f.write("## Functions\n\n")
        f.write("| Function Name | Sighash | Function Signature |\n")
        f.write("| ------------- | ------- | ------------------ |\n")
        for sig in sorted(function_signatures.keys()):
            name = function_signatures[sig]
            sighash = compute_selector(sig)
            f.write(f"| {name} | {sighash} | {sig} |\n")
        
        f.write("\n## Errors\n\n")
        f.write("| Error Name | Sighash | Error Signature |\n")
        f.write("| ---------- | ------- | --------------- |\n")
        for sig in sorted(error_signatures.keys()):
            name = error_signatures[sig]
            sighash = compute_selector(sig)
            f.write(f"| {name} | {sighash} | {sig} |\n")
            
    # Write debug log
    if not args.no_debug:
        with open(debug_file, 'w', encoding='utf-8') as f:
            f.write("=== Parser Log ===\n")
            for line in parser.debug_log:
                f.write(line + '\n')
            f.write("\n=== Flattener Log ===\n")
            for line in flattener.debug_log:
                f.write(line + '\n')
            f.write("\n=== Struct Definitions ===\n")
            for name, struct in sorted(parser.structs.items()):
                f.write(f"{struct.qualified_name}:\n")
                for field in struct.fields:
                    f.write(f"  {field.type_name} {field.name}\n")
            f.write("\n=== Signature Details ===\n")
            for detail in sorted(signature_details, key=lambda x: (x['type'], x['signature'])):
                f.write(f"[{detail['type']}] {detail['signature']}\n")
                f.write(f"  Source: {detail['source']}\n")
                f.write(f"  Original: {detail['original']}\n")
                f.write("\n")
    
    print(f"[INFO] Extraction complete!")
    print(f"[INFO] Total unique function signatures: {len(function_signatures)}")
    print(f"[INFO] Total unique error signatures: {len(error_signatures)}")
    print(f"[INFO] Results saved to: {output_file}")
    if not args.no_debug:
        print(f"[INFO] Debug log saved to: {debug_file}")
    
    # Submit to 4byte API if requested
    if args.submit:
        print("\n[INFO] Phase 4: Submitting to 4byte.directory API...")
        
        # Submit functions
        func_result = submit_signatures_to_4byte(list(function_signatures.keys()), 'function')
        
        # Submit errors (as events for 4byte compatibility)
        error_result = submit_signatures_to_4byte(list(error_signatures.keys()), 'error')
        
        if func_result['success'] and error_result['success']:
            print("[INFO] All signatures submitted successfully!")
        else:
            if not func_result['success']:
                print(f"[WARN] Function submission issue: {func_result.get('error', 'unknown')}")
            if not error_result['success']:
                print(f"[WARN] Error submission issue: {error_result.get('error', 'unknown')}")
    
    # Show sample output
    print("\n[INFO] Sample function signatures (first 10):")
    for sig in sorted(function_signatures.keys())[:10]:
        name = function_signatures[sig]
        sighash = compute_selector(sig)
        print(f"  {name} | {sighash} | {sig}")
    
    print("\n[INFO] Sample error signatures (first 10):")
    for sig in sorted(error_signatures.keys())[:10]:
        name = error_signatures[sig]
        sighash = compute_selector(sig)
        print(f"  {name} | {sighash} | {sig}")
        
    return 0

if __name__ == '__main__':
    sys.exit(main())
