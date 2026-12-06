#!/usr/bin/env python3
"""Assemble an isolated, not production-enabled, REG PHP storefront bundle."""
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys

if len(sys.argv) != 3:
    raise SystemExit("usage: stage_buyer_pilot.py SITE_CHECKOUT NEW_BUNDLE_DIR")
runtime = Path(__file__).resolve().parent.parent
site = Path(sys.argv[1]).resolve()
dest = Path(sys.argv[2]).absolute()
builder = site / "scripts/build-public-preview.py"
if not builder.is_file() or not (site / "js/buyer.js").is_file():
    raise SystemExit("expected a checkout of Hlebno Site PR #3")
if "policyVersion:config.privacyVersion" not in (site / "js/buyer.js").read_text():
    raise SystemExit("need storefront with policy-version support")
dest.mkdir(parents=False, exist_ok=False)
public = dest / "public"
env = {**os.environ, "HLEBNO_BUYER_REG_BUILD": "1"}
subprocess.run([sys.executable, str(builder), str(public)], cwd=site, env=env, check=True)
rules = public / ".htaccess"
old = rules.read_text()
updated, count = re.subn(
    r"api/storefront-gateway\.php\?action=\$1", "buyer-api.php?action=$1", old
)
if count != 1:
    raise SystemExit("unexpected old gateway rule")
(public / "api/storefront-gateway.php").unlink()
rules.write_text(updated)
shutil.copyfile(runtime / "public/buyer-api.php", public / "buyer-api.php")
source_dir = dest / "src"
source_dir.mkdir()
for name in ("BuyerHttp.php", "EmailAuth.php", "PickupOrder.php"):
    shutil.copyfile(runtime / "src" / name, source_dir / name)
# Secrets, DB migrations, mail credentials, test fixtures and admin routes are not bundled.
assert (public / "buyer.html").is_file()
print(f"Staging only: {public}; new API is disabled without synthetic configuration")
