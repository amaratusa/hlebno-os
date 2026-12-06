#!/usr/bin/env python3
"""Build the disabled-by-default Reg.ru storefront, without publication or data changes."""
from pathlib import Path
import shutil
import subprocess
import sys

if len(sys.argv) != 3:
    raise SystemExit("usage: stage_buyer_release.py SITE_CHECKOUT NEW_BUNDLE_DIR")
runtime = Path(__file__).resolve().parent.parent
dest = Path(sys.argv[2]).absolute()
subprocess.run([sys.executable, str(runtime / "scripts/stage_buyer_pilot.py"),
                sys.argv[1], str(dest)], check=True)
shutil.copyfile(runtime / "reg-live/buyer-api.php", dest / "public/buyer-api.php")
shutil.copyfile(runtime / "reg-live/BuyerRegRelease.php", dest / "BuyerRegRelease.php")
shutil.copyfile(runtime / "src/RegRuCurlEmailTransport.php", dest / "src/RegRuCurlEmailTransport.php")
shutil.copyfile(runtime / "reg-live/buyer-auth-retention.php", dest / "buyer-auth-retention.php")
shutil.copyfile(runtime / "src/BuyerAuthRetention.php", dest / "src/BuyerAuthRetention.php")
shutil.copyfile(runtime / "src/BuyerDbPrivileges.php", dest / "src/BuyerDbPrivileges.php")
print("Copy only public/ into the storefront document root. Keep runtime and src outside www.")
