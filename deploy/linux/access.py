#!/usr/bin/env python3
"""Issue or revoke an installation key without putting secrets in argv or logs."""
import argparse
import grp
import json
import os
import secrets
import tempfile
import uuid
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument("scope", help="admin or a business UUID")
parser.add_argument("--revoke", action="store_true")
args = parser.parse_args()
scope = "*" if args.scope == "admin" else str(uuid.UUID(args.scope))
root = Path("/etc/crona")
config = root / "keys.json"
secret = root / (args.scope + ".key")
keys = json.loads(config.read_text()) if config.exists() else {}
if args.revoke and scope == "*":
    parser.error("Rotate the administrator key instead of removing the last administrator")
keys = {k: v for k, v in keys.items() if v != scope}
if not args.revoke:
    token = secrets.token_hex(32)
    keys[token] = scope
    with tempfile.NamedTemporaryFile(mode="w", dir=root, delete=False) as out:
        out.write(token + "\n")
    os.replace(out.name, secret)
else:
    secret.unlink(missing_ok=True)
with tempfile.NamedTemporaryFile(mode="w", dir=root, delete=False) as out:
    json.dump(keys, out)
    os.fchown(out.fileno(), 0, grp.getgrnam("crona").gr_gid)
    os.fchmod(out.fileno(), 0o640)
os.replace(out.name, config)
print("Restart crona.service to apply changes")
