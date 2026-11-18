"""Python 소스를 실행하지 않고 심볼의 완전한 줄 범위만 반환한다."""
import ast
import json
import sys

tree = ast.parse(sys.stdin.read())
declarations = []
imports = []

def walk(node, scope):
    if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
        start = min([node.lineno] + [item.lineno for item in node.decorator_list])
        declarations.append({"name": ".".join(scope + [node.name]), "localName": node.name,
                             "range": [start, node.end_lineno], "kind": type(node).__name__, "topLevel": not scope,
                             "references": list({item.id for item in ast.walk(node) if isinstance(item, ast.Name)})})
        scope = scope + [node.name]
    if isinstance(node, (ast.Assign, ast.AnnAssign)):
        targets = node.targets if isinstance(node, ast.Assign) else [node.target]
        for target in targets:
            if isinstance(target, ast.Name):
                declarations.append({"name": ".".join(scope + [target.id]), "localName": target.id,
                                     "range": [node.lineno, node.end_lineno], "kind": type(node).__name__, "topLevel": not scope})
    if isinstance(node, (ast.Import, ast.ImportFrom)):
        imports.append({"names": [item.asname or item.name.split('.')[0] for item in node.names], "range": [node.lineno, node.end_lineno]})
    for child in ast.iter_child_nodes(node):
        walk(child, scope)

walk(tree, [])
print(json.dumps({"supported": True, "declarations": declarations, "imports": imports}))
