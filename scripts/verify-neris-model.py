"""Compare the pilot to the pinned FSRI incident models without importing client code."""

import ast
import hashlib
import json
import sys
from pathlib import Path

root = Path(__file__).resolve().parents[1]
snapshot = json.loads((root / "app/neris/schema.json").read_text())
schemas = snapshot["components"]["schemas"]
if len(sys.argv) != 2:
    sys.exit("Pass a local copy of models.py from " + snapshot["source"])
source = Path(sys.argv[1]).read_bytes()
if hashlib.sha256(source).hexdigest() != snapshot["sha256"]:
    sys.exit("Unexpected FSRI models.py revision. Check " + snapshot["source"])
classes = {c.name: c for c in ast.parse(source).body if isinstance(c, ast.ClassDef)}


def compare(path, actual, expected):
    if actual != expected:
        sys.exit(f"{path}: found {actual!r}, expected {expected!r}")


def references(node):
    if isinstance(node, dict):
        if "$ref" in node:
            yield node["$ref"].split("/")[-1]
        for value in node.values():
            yield from references(value)
    if isinstance(node, list):
        for value in node:
            yield from references(value)


def model_enums(cls):
    return {ast.literal_eval(x.value) for x in cls.body if isinstance(x, ast.Assign)}


pending = [snapshot["root"]]
seen = set()
field_count = enum_count = value_count = 0
while pending:
    name = pending.pop()
    if name in seen:
        continue
    seen.add(name)
    schema, model = schemas[name], classes[name]
    pending.extend(references(schema))
    if "enum" in schema:
        values = model_enums(model)
        compare(name, set(schema["enum"]), values)
        compare(name + " count", len(schema["enum"]), len(values))
        enum_count += 1
        value_count += len(values)
        continue

    fields = {x.target.id: x for x in model.body if isinstance(x, ast.AnnAssign)}
    compare(name + " fields", set(schema["properties"]), set(fields))
    required = set()
    for key, field in fields.items():
        field_count += 1
        default = field.value
        if isinstance(default, ast.Call):
            default = default.args[0] if default.args else None
        if default is None or isinstance(default, ast.Constant) and default.value is Ellipsis:
            required.add(key)
        prop = schema["properties"][key]
        path = name + "." + key
        names = {n.id for n in ast.walk(field.annotation) if isinstance(n, ast.Name)}
        # The generator sometimes names an inline enum after the field.
        refs = names.intersection(classes)
        if "Coordinate" in refs:
            # The client names the innermost list[float] in a GeoJSON polygon.
            point = prop["items"]["items"]["items"]
            compare(path + " point", point["items"]["type"], "number")
            compare(path + " dimensions", (point["minItems"], point["maxItems"]), (2, 2))
            refs.remove("Coordinate")
        if "enum" in prop and len(refs) == 1:
            compare(path, set(prop["enum"]), model_enums(classes[refs.pop()]))
        compare(path + " references", set(references(prop)), refs)
        options = prop.get("anyOf", [prop])
        if "AwareDatetime" in names:
            compare(path, any(x.get("format") == "date-time" for x in options), True)
        if "bool" in names:
            compare(path, any(x.get("type") == "boolean" for x in options), True)
        if "list" in names:
            compare(path, any(x.get("type") == "array" for x in options), True)
    compare(name + " required", set(schema.get("required", [])), required)

compare("reachable schemas", seen, set(schemas))
print(f"{len(seen)} incident definitions, {field_count} fields, "
      f"{enum_count} named enumerations, {value_count} values match the FSRI models.")
